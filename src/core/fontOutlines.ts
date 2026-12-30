import opentype from 'opentype.js'
import { SHENLUN, type ShenlunLayoutResult } from './shenlunLayout'
import { deleteFontRecord, listFontRecords, saveFontRecord } from './fontStore'

export type BuiltInFontId = 'maoken'

export type FontId = BuiltInFontId | `custom-${string}`

export type FontLoadStage = 'downloading' | 'parsing' | 'done'

export interface FontOption {
  id: FontId
  name: string
  tag: string
  desc: string
  isCustom?: boolean
}

export const FONTS: FontOption[] = [
  { id: 'maoken', name: '猫啃硬笔楷书', tag: '硬笔楷书', desc: '规范工整，贴合申论手写' },
]

// 内置字体未压缩精确字节数（用于 CDN 开启压缩或未返回 Content-Length 时兜底计算进度）
const BUILTIN_FONT_SIZES: Record<BuiltInFontId, number> = {
  maoken: 6394236,
}

const FONT_CACHE_NAME = 'changfengtie-fonts-v2'

const fontInstances = new Map<FontId, opentype.Font>()
const loadingPromises = new Map<FontId, Promise<opentype.Font>>()
const progressListeners = new Map<FontId, Set<(pct: number, stage: FontLoadStage) => void>>()
const charPathCache = new Map<string, string>()

export function isFontLoaded(fontId: FontId): boolean {
  return fontInstances.has(fontId)
}

async function registerFontInMemory(
  id: FontId,
  displayName: string,
  buf: ArrayBuffer,
): Promise<FontOption> {
  let parsed: opentype.Font
  try {
    parsed = opentype.parse(buf)
  } catch {
    throw new Error('无法解析该字体文件，请确认文件完整')
  }

  if (parsed.tables?.fvar || !parsed.numGlyphs || !parsed.unitsPerEm) {
    throw new Error('暂不支持可变字体或无矢量轮廓的字体')
  }

  fontInstances.set(id, parsed)

  // 注册浏览器 FontFace，使字体列表中的名称直接以该字体本身显示
  if (typeof FontFace !== 'undefined' && typeof document !== 'undefined') {
    try {
      const face = new FontFace(`font-${id}`, buf.slice(0))
      await face.load()
      document.fonts.add(face)
    } catch {
      // 若浏览器渲染层跳过注册，不影响 opentype 矢量轮廓与 PDF 导出
    }
  }

  return {
    id,
    name: displayName,
    tag: '本地字体',
    desc: '已保存在本机 · 矢量导出',
    isCustom: true,
  }
}

export async function registerCustomFont(file: File): Promise<FontOption> {
  if (!/\.(ttf|otf)$/i.test(file.name)) {
    throw new Error('请选择 TTF 或 OTF 格式的字体文件')
  }
  if (file.size > 50 * 1024 * 1024) {
    throw new Error('单个字体文件请控制在 50 MB 以内')
  }

  const buf = await file.arrayBuffer()
  const id: FontId = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const rawName = file.name.replace(/\.(ttf|otf)$/i, '').trim()
  const displayName = rawName.length > 12 ? `${rawName.slice(0, 12)}…` : rawName || '自定义字体'

  const option = await registerFontInMemory(id, displayName, buf)

  try {
    await saveFontRecord({
      id,
      name: displayName,
      buffer: buf,
      createdAt: Date.now(),
    })
  } catch {
    // 若浏览器隐私模式禁用 IndexedDB，本次会话依然可正常使用
  }

  return option
}

export async function restoreCustomFonts(): Promise<FontOption[]> {
  try {
    const records = await listFontRecords()
    const restored: FontOption[] = []
    for (const rec of records) {
      try {
        const opt = await registerFontInMemory(rec.id as FontId, rec.name, rec.buffer)
        restored.push(opt)
      } catch {
        // 忽略损坏的记录
      }
    }
    return restored
  } catch {
    return []
  }
}

export function removeCustomFont(id: FontId) {
  fontInstances.delete(id)
  const prefix = `${id}:`
  for (const key of Array.from(charPathCache.keys())) {
    if (key.startsWith(prefix)) charPathCache.delete(key)
  }
  void deleteFontRecord(id).catch(() => {})
}

function notifyProgress(fontId: FontId, pct: number, stage: FontLoadStage) {
  const listeners = progressListeners.get(fontId)
  if (!listeners) return
  for (const cb of listeners) cb(pct, stage)
}

async function readCachedFontBuffer(url: string): Promise<ArrayBuffer | null> {
  if (typeof caches === 'undefined') return null
  try {
    const cache = await caches.open(FONT_CACHE_NAME)
    const matched = await cache.match(url)
    if (!matched) return null
    return await matched.arrayBuffer()
  } catch {
    return null
  }
}

async function writeCachedFontBuffer(url: string, buf: ArrayBuffer): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    const cache = await caches.open(FONT_CACHE_NAME)
    await cache.put(
      url,
      new Response(buf.slice(0), {
        headers: {
          'Content-Type': 'font/ttf',
          'Content-Length': String(buf.byteLength),
        },
      }),
    )
  } catch {
    // 隐私模式或存储配额不足时静默跳过，不影响正常使用
  }
}

export async function loadFont(
  fontId: FontId = 'maoken',
  onProgress?: (pct: number, stage: FontLoadStage) => void,
): Promise<opentype.Font> {
  const existing = fontInstances.get(fontId)
  if (existing) {
    onProgress?.(100, 'done')
    return existing
  }

  if (fontId.startsWith('custom-')) {
    throw new Error('本地字体已失效，请重新上传')
  }

  if (onProgress) {
    let set = progressListeners.get(fontId)
    if (!set) {
      set = new Set()
      progressListeners.set(fontId, set)
    }
    set.add(onProgress)
  }

  let pending = loadingPromises.get(fontId)
  if (!pending) {
    pending = (async () => {
      const fontUrl = `${import.meta.env.BASE_URL}fonts/${fontId}.ttf`
      let buf = await readCachedFontBuffer(fontUrl)

      if (!buf) {
        notifyProgress(fontId, 1, 'downloading')
        const res = await fetch(fontUrl)
        if (!res.ok) throw new Error('字体文件加载失败，请刷新重试')

        const hasEncoding = Boolean(res.headers.get('content-encoding'))
        const headerTotal = Number(res.headers.get('content-length') || 0)
        const fallbackTotal = BUILTIN_FONT_SIZES[fontId as BuiltInFontId] || 0
        const total = !hasEncoding && headerTotal > 0 ? headerTotal : fallbackTotal || headerTotal

        if (res.body && total > 0) {
          const reader = res.body.getReader()
          const chunks: Uint8Array[] = []
          let loaded = 0
          let lastReported = 0
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value) {
              chunks.push(value)
              loaded += value.byteLength
              const pct = Math.min(99, Math.max(1, Math.round((loaded / total) * 100)))
              if (pct !== lastReported) {
                lastReported = pct
                notifyProgress(fontId, pct, 'downloading')
              }
            }
          }
          const merged = new Uint8Array(loaded)
          let offset = 0
          for (const chunk of chunks) {
            merged.set(chunk, offset)
            offset += chunk.byteLength
          }
          buf = merged.buffer
        } else {
          buf = await res.arrayBuffer()
        }

        // 写入浏览器 Cache API，下次打开或切换直接本地秒开
        void writeCachedFontBuffer(fontUrl, buf)
      }

      // 切换为「解析字形」阶段，并让出一帧确保界面先渲染出状态提示
      notifyProgress(fontId, 100, 'parsing')
      await new Promise((resolve) => setTimeout(resolve, 16))

      const parsed = opentype.parse(buf)
      fontInstances.set(fontId, parsed)
      notifyProgress(fontId, 100, 'done')
      return parsed
    })().finally(() => {
      loadingPromises.delete(fontId)
      progressListeners.delete(fontId)
    })
    loadingPromises.set(fontId, pending)
  }

  return pending
}

function toCubicPathData(path: opentype.Path): string {
  const cubic = new opentype.Path()
  let x = 0
  let y = 0
  for (const cmd of path.commands) {
    if (cmd.type === 'Q') {
      cubic.curveTo(
        (x + 2 * cmd.x1) / 3,
        (y + 2 * cmd.y1) / 3,
        (cmd.x + 2 * cmd.x1) / 3,
        (cmd.y + 2 * cmd.y1) / 3,
        cmd.x,
        cmd.y,
      )
    } else {
      cubic.commands.push(cmd)
    }
    if (cmd.type !== 'Z') {
      x = cmd.x
      y = cmd.y
    }
  }
  return cubic.toPathData(3)
}

function scalePathToBox(path: opentype.Path, maxHalf: number) {
  const box = path.getBoundingBox()
  const maxExtent = Math.max(
    Math.abs(box.x1),
    Math.abs(box.x2),
    Math.abs(box.y1),
    Math.abs(box.y2),
  )
  const scale = maxExtent > 0 ? Math.min(1, maxHalf / maxExtent) : 1
  if (scale < 1) {
    for (const cmd of path.commands) {
      const p = cmd as unknown as Record<string, number>
      for (const suffix of ['', '1', '2']) {
        const xk = `x${suffix}`
        const yk = `y${suffix}`
        if (xk in p) {
          p[xk] *= scale
          p[yk] *= scale
        }
      }
    }
  }
}

const BOTTOM_DOT_PUNCT = /^[，。、]/u
const TOP_QUOTE_PUNCT = /^[“”‘’「」『』]/u
const PUNCT_PAIR_RE = /^[^0-9a-zA-Z\u4e00-\u9fff]{2}$/u

function shiftPath(path: opentype.Path, dx: number, dy: number) {
  for (const cmd of path.commands) {
    const p = cmd as unknown as Record<string, number>
    for (const suffix of ['', '1', '2']) {
      const xk = `x${suffix}`
      const yk = `y${suffix}`
      if (xk in p) {
        p[xk] += dx
        p[yk] += dy
      }
    }
  }
}

function buildPunctPairPath(font: opentype.Font, c1: string, c2: string, em: number): opentype.Path {
  const g1 = font.charToGlyph(c1)
  const g2 = font.charToGlyph(c2)
  const adv1 = ((g1.advanceWidth || font.unitsPerEm) * em) / font.unitsPerEm
  const adv2 = ((g2.advanceWidth || font.unitsPerEm) * em) / font.unitsPerEm
  const p1 = g1.getPath(-adv1 / 2, em * 0.36, em)
  const p2 = g2.getPath(-adv2 / 2, em * 0.36, em)

  const b1 = p1.getBoundingBox()
  const b2 = p2.getBoundingBox()
  const bottomY = 2.65 // 靠近 7.6mm 方格下边线（+3.8mm 为底线）
  const topY = -2.4 // 靠近 7.6mm 方格上边线（-3.8mm 为顶线）
  const leftX = -2.5
  const rightX = 2.5

  // 第一个标点放左半区：若是逗号/句号/顿号则贴近下边线，若是引号则贴近上边线
  if (p1.commands.length) {
    const dx1 = leftX - b1.x1
    let dy1 = 0
    if (BOTTOM_DOT_PUNCT.test(c1) || c1 === '：' || c1 === '；') {
      dy1 = bottomY - b1.y2
    } else if (TOP_QUOTE_PUNCT.test(c1)) {
      dy1 = topY - b1.y1
    }
    shiftPath(p1, dx1, dy1)
  }

  // 第二个标点放右半区：若是逗号/句号/顿号则贴近下边线，若是引号则贴近上边线
  if (p2.commands.length) {
    const dx2 = rightX - b2.x2
    let dy2 = 0
    if (BOTTOM_DOT_PUNCT.test(c2) || c2 === '：' || c2 === '；') {
      dy2 = bottomY - b2.y2
    } else if (TOP_QUOTE_PUNCT.test(c2)) {
      dy2 = topY - b2.y1
    }
    shiftPath(p2, dx2, dy2)
  }

  const combined = new opentype.Path()
  combined.commands.push(...p1.commands, ...p2.commands)
  return combined
}

const notdefPathCache = new WeakMap<opentype.Font, string>()

function getNotdefSignature(font: opentype.Font): string {
  const cached = notdefPathCache.get(font)
  if (cached !== undefined) return cached
  let sig = ''
  try {
    const g0 = font.glyphs.get(0)
    if (g0) {
      const p0 = g0.getPath(0, 0, 1000)
      if (p0.commands.length > 0) sig = p0.toPathData(1)
    }
  } catch {
    sig = ''
  }
  notdefPathCache.set(font, sig)
  return sig
}

// 识别部分字库用“实心黑方块 ■”或“空心矩形 □”占位缺字的情况
function isTofuPlaceholderGlyph(font: opentype.Font, glyph: opentype.Glyph, ch: string): boolean {
  if (!glyph || glyph.index === 0 || glyph.name === '.notdef') return true

  // 几何图形块字符本身（如 ■ □）不误判
  if (/^[\u2580-\u25FF]$/.test(ch)) return false

  const rawPath = glyph.getPath(0, 0, 1000)
  const cmds = rawPath.commands
  if (cmds.length === 0) return true

  // 1) 与该字体的 .notdef (glyph 0) 轮廓完全一致
  const notdefSig = getNotdefSignature(font)
  if (notdefSig && rawPath.toPathData(1) === notdefSig) return true

  // 2) 检查是否仅为纯直线轴对齐矩形（无任何曲线 Q/C）：
  //    - 1 个闭合矩形 = 实心黑方块（绝不会是任何正常汉字或标点）
  //    - 2 个闭合矩形 = 空心豆腐块（排除极少数纯几何体“口/囗”）
  let contourCount = 0
  let lineCount = 0
  let curX = 0
  let curY = 0
  for (const cmd of cmds) {
    if (cmd.type === 'Q' || cmd.type === 'C') return false
    if (cmd.type === 'M') {
      contourCount++
      curX = cmd.x
      curY = cmd.y
    } else if (cmd.type === 'L') {
      lineCount++
      const dx = Math.abs(cmd.x - curX)
      const dy = Math.abs(cmd.y - curY)
      // 非水平也非垂直的斜线 => 不是占位方块
      if (dx > 2 && dy > 2) return false
      curX = cmd.x
      curY = cmd.y
    }
  }

  const box = rawPath.getBoundingBox()
  const w = Math.abs(box.x2 - box.x1)
  const h = Math.abs(box.y2 - box.y1)
  if (w < 10 || h < 10) return false
  const ratio = w / h

  // 单个轴对齐实心方块（例如 1 个 M + 3~4 条直线 L）
  if (contourCount === 1 && lineCount >= 3 && lineCount <= 5 && ratio >= 0.35 && ratio <= 2.8) {
    return true
  }
  // 双层轴对齐空心方块（排除汉字“口/囗”）
  if (
    contourCount === 2 &&
    lineCount >= 6 &&
    lineCount <= 10 &&
    ratio >= 0.35 &&
    ratio <= 2.8 &&
    ch !== '口' &&
    ch !== '囗'
  ) {
    return true
  }

  return false
}

function extractSingleTokenOutline(
  font: opentype.Font,
  ch: string,
  em: number,
): string | null {
  const chars = Array.from(ch)
  if (
    chars.length > 2 ||
    chars.some((c) => {
      const idx = font.charToGlyphIndex(c)
      if (!idx) return true
      return isTofuPlaceholderGlyph(font, font.charToGlyph(c), c)
    })
  ) {
    return null
  }

  let path: opentype.Path
  if (chars.length === 1) {
    const glyph = font.charToGlyph(ch)
    const advance = ((glyph.advanceWidth || font.unitsPerEm) * em) / font.unitsPerEm
    path = glyph.getPath(-advance / 2, em * 0.36, em)
    if (path.commands.length) {
      scalePathToBox(path, SHENLUN.cell * 0.44)
      // 单独的逗号、句号、顿号贴近格子下边线，符合手写稿纸习惯
      if (BOTTOM_DOT_PUNCT.test(ch)) {
        const box = path.getBoundingBox()
        shiftPath(path, 0, 2.65 - box.y2)
      }
    }
  } else if (PUNCT_PAIR_RE.test(ch)) {
    // 双标点合占一格：保持原字号 100% 大小，按上下左右精准落位
    path = buildPunctPairPath(font, chars[0], chars[1], em)
  } else {
    // 两位数字（如 20、26、50）或序号（如 1.）合占一格，紧凑居中
    const compactSize = em * 0.84
    const totalW = font.getAdvanceWidth(ch, compactSize)
    path = font.getPath(ch, -totalW / 2, compactSize * 0.36, compactSize)
    if (path.commands.length) {
      scalePathToBox(path, SHENLUN.cell * 0.44)
    }
  }

  if (!path.commands.length) {
    return null
  }

  return toCubicPathData(path)
}

let silentFallbackInstance: opentype.Font | null = null
let silentFallbackPromise: Promise<opentype.Font> | null = null

async function loadSilentFallbackFont(): Promise<opentype.Font> {
  if (silentFallbackInstance) return silentFallbackInstance
  if (!silentFallbackPromise) {
    silentFallbackPromise = (async () => {
      const fontUrl = `${import.meta.env.BASE_URL}fonts/fallback-kai.ttf`
      let buf = await readCachedFontBuffer(fontUrl)
      if (!buf) {
        const res = await fetch(fontUrl)
        if (!res.ok) throw new Error('兜底字体加载失败')
        buf = await res.arrayBuffer()
        await writeCachedFontBuffer(fontUrl, buf)
      }
      const parsed = opentype.parse(buf)
      silentFallbackInstance = parsed
      return parsed
    })().finally(() => {
      silentFallbackPromise = null
    })
  }
  return silentFallbackPromise
}

export async function extractCharOutlines(
  docs: ShenlunLayoutResult | ShenlunLayoutResult[],
  fontId: FontId = 'maoken',
  onProgress?: (pct: number, stage: FontLoadStage) => void,
): Promise<{
  shapes: Map<string, string>
  missing: string[]
}> {
  const list = Array.isArray(docs) ? docs : [docs]
  const shapes = new Map<string, string>()
  const missingSet = new Set<string>()
  const maokenFallbackCandidates = new Set<string>()
  const silentFallbackCandidates = new Set<string>()
  const hasAny = list.some((d) => d.slots.length > 0)
  if (!hasAny) return { shapes, missing: [] }

  const font = await loadFont(fontId, onProgress)
  const em = SHENLUN.em

  for (const doc of list) {
    for (const { ch } of doc.slots) {
      if (
        !ch.trim() ||
        shapes.has(ch) ||
        missingSet.has(ch) ||
        maokenFallbackCandidates.has(ch) ||
        silentFallbackCandidates.has(ch)
      ) {
        continue
      }

      const cacheKey = `${fontId}:${ch}`
      const cached = charPathCache.get(cacheKey)
      if (cached) {
        shapes.set(ch, cached)
        continue
      }

      const data = extractSingleTokenOutline(font, ch, em)
      if (data) {
        charPathCache.set(cacheKey, data)
        shapes.set(ch, data)
      } else if (fontId !== 'maoken') {
        // 用户上传字体缺字时，先由默认硬笔楷书补全
        maokenFallbackCandidates.add(ch)
      } else {
        // 猫啃硬笔楷书缺字时，按需静默调用隐藏硬笔楷书兜底补全
        silentFallbackCandidates.add(ch)
      }
    }
  }

  if (maokenFallbackCandidates.size > 0) {
    try {
      const maokenFont = await loadFont('maoken')
      for (const ch of maokenFallbackCandidates) {
        const fallbackKey = `maoken:${ch}`
        let data: string | null = charPathCache.get(fallbackKey) ?? null
        if (!data) {
          data = extractSingleTokenOutline(maokenFont, ch, em)
          if (data) charPathCache.set(fallbackKey, data)
        }
        if (data) {
          charPathCache.set(`${fontId}:${ch}`, data)
          shapes.set(ch, data)
        } else {
          silentFallbackCandidates.add(ch)
        }
      }
    } catch {
      for (const ch of maokenFallbackCandidates) {
        silentFallbackCandidates.add(ch)
      }
    }
  }

  if (silentFallbackCandidates.size > 0) {
    try {
      const silentFont = await loadSilentFallbackFont()
      for (const ch of silentFallbackCandidates) {
        const silentKey = `fallback-kai:${ch}`
        let data: string | null = charPathCache.get(silentKey) ?? null
        if (!data) {
          data = extractSingleTokenOutline(silentFont, ch, em)
          if (data) charPathCache.set(silentKey, data)
        }
        if (data) {
          charPathCache.set(`${fontId}:${ch}`, data)
          shapes.set(ch, data)
        } else {
          missingSet.add(ch)
        }
      }
    } catch {
      for (const ch of silentFallbackCandidates) {
        missingSet.add(ch)
      }
    }
  }

  return { shapes, missing: Array.from(missingSet) }
}

export async function buildLeftAlignedLabelPath(text: string, fontSize: number): Promise<string> {
  const font = await loadFont('maoken')
  const path = font.getPath(text, 0, 0, fontSize)
  return toCubicPathData(path)
}

export async function buildRightAlignedLabelPath(text: string, fontSize: number): Promise<string> {
  const font = await loadFont('maoken')
  const width = font.getAdvanceWidth(text, fontSize)
  const path = font.getPath(text, -width, 0, fontSize)
  return toCubicPathData(path)
}

export async function buildCenteredLabelPath(text: string, fontSize: number): Promise<string> {
  const font = await loadFont('maoken')
  const width = font.getAdvanceWidth(text, fontSize)
  const path = font.getPath(text, -width / 2, 0, fontSize)
  return toCubicPathData(path)
}
