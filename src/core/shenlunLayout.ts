export const SHENLUN = {
  pageW: 210,
  pageH: 297,
  cols: 25,
  rows: 24,
  capacity: 600,
  cell: 7.6,
  rowGap: 2.4,
  pitchY: 10.0,
  x0: 10.0,
  y0: 30.0,
  em: 6.8,
  gridColor: '#c44536',
} as const

export const GRID_STROKES = {
  inner: 0.2,
  outer: 0.28,
  frame: 0.78,
} as const

export type PageMode = 'independent' | 'essay'

export interface CellSlot {
  ch: string
  col: number
  row: number
  x: number
  y: number
  scale?: number
}

export interface CountMarker {
  label: string
  x: number
  y: number
}

export interface ShenlunLayoutResult {
  slots: CellSlot[]
  usedCells: number
  charCount: number
  overflowCount: number
  overflowText: string
  totalRows: number
  startOffset: number
  srcStart?: number
  srcEnd?: number
  framePath: string
  outerPath: string
  innerPath: string
  markers: CountMarker[]
}

export type GridTheme = 'red' | 'mono'

export const GRID_THEMES: Record<
  GridTheme,
  {
    name: string
    color: string
    frameOpacity: number
    outerOpacity: number
    innerOpacity: number
    markerOpacity: number
  }
> = {
  red: {
    name: '朱红',
    color: '#c44536',
    frameOpacity: 0.96,
    outerOpacity: 0.88,
    innerOpacity: 0.68,
    markerOpacity: 0.92,
  },
  mono: {
    name: '黑白',
    color: '#27272a',
    frameOpacity: 0.95,
    outerOpacity: 0.9,
    innerOpacity: 0.7,
    markerOpacity: 0.92,
  },
}

// 清理粘贴内容中不属于申论文章的装饰性符号（如 ▲、⬛️、■、●、★、箭头、Emoji、零宽字符等）
const NON_SHENLUN_SYMBOL_RE =
  /[\u200B-\u200D\uFE0E\uFE0F\uFEFF\u2190-\u21FF\u2500-\u257F\u2580-\u25FF\u2600-\u27BF\u2B00-\u2BFF]|\p{Extended_Pictographic}/gu

export function sanitizeShenlunText(raw: string): string {
  return raw
    .replace(NON_SHENLUN_SYMBOL_RE, '')
    .replace(/\.{4,6}/g, '……')
    .replace(/\.{3}/g, '…')
}

const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const closePunct = /^[，。！？；：、）》】」』”’…,.!?;:)]/u
const openPunct = /^[（《【「『“‘(]/u

interface SubSlotSpec {
  ch: string
  relX: number
  dy?: number
  scale: number
}

interface TextUnit {
  ch: string
  subSlots?: SubSlotSpec[]
  start: number
  end: number
}

const closeBracket = /^[”’）》】」』]/u
const openBracket = /^[“‘（《【「『]/u
const dotPunct = /^[，。、；：！？]/u
const topQuoteChar = /^[”’“‘]/u
const halfGridChar = /^[0-9A-Za-z]$/

function pushSqueezedPunctSlots(
  target: CellSlot[],
  punctText: string,
  lastCol: number,
  row: number,
) {
  const { cell, pitchY, x0, y0 } = SHENLUN
  const cx = x0 + (lastCol + 0.5) * cell
  const cy = y0 + row * pitchY + cell * 0.5
  const chars = Array.from(punctText)

  if (chars.length === 2) {
    // 行末双标点合占（如 化”， 或 化。”）：拆为上下叠放于末格右侧，杜绝逗号溢出右红框且引号保持高位
    for (let i = 0; i < 2; i++) {
      const ch = chars[i]
      const isTop = topQuoteChar.test(ch)
      const isBottom = dotPunct.test(ch)
      const offsetY = isTop ? -cell * 0.08 : isBottom ? cell * 0.06 : i === 0 ? -cell * 0.14 : cell * 0.14
      target.push({
        ch,
        col: lastCol,
        row,
        x: +(cx + cell * 0.31).toFixed(3),
        y: +(cy + offsetY).toFixed(3),
        scale: 0.62,
      })
    }
    return
  }

  // 行末单标点（如 化。 / 化， / 化”）：稳稳落在末格右内侧，不压右框线、不压低引号
  const isTop = topQuoteChar.test(punctText)
  target.push({
    ch: punctText,
    col: lastCol,
    row,
    x: +(cx + cell * 0.32).toFixed(3),
    y: +(cy + (isTop ? -cell * 0.06 : 0)).toFixed(3),
    scale: 0.68,
  })
}

// 将一行文本按申论考场占格规范切分：
// 1) 序号如 "1."、"2." 合占一格
// 2) 小数（如 2.3、12.5、0.85）小数点不单独占格，数字仍按每 2 位占 1 格；
//    百分数（如 8%、100%、12.5%）末位余单数字与 % 合占一格，偶数位数字后 % 占 1 格且不拆行
// 3) 连续 2 位及以上半角数字/字母按 1/4 + 3/4 半格等距排布（如 12345 占 3 格且间距严格 0.5 格）
//    孤立的 1 位数字/字母（如“第5届”）仍居中落在 0.5 处
// 4) 申论双标点合占一格（如 ”，、”。、），、：“、。”、！”、？”）
function tokenizeShenlunLine(line: string, basePos = 0): TextUnit[] {
  const segs = Array.from(segmenter.segment(line))
  const units: TextUnit[] = []

  let i = 0
  while (i < segs.length) {
    const cur = segs[i]
    const ch = cur.segment
    const sPos = basePos + cur.index
    const ePos = sPos + ch.length

    if (ch === '\t') {
      units.push({ ch: '　', start: sPos, end: ePos }, { ch: '　', start: sPos, end: ePos })
      i++
      continue
    }

    // 0) 连续英文句点（如 ...... 或 ...）自动按标准中文省略号占格：4~6 个点占 2 格（……），3 个点占 1 格（…）
    if (ch === '.') {
      let dotEnd = i + 1
      while (dotEnd < segs.length && segs[dotEnd].segment === '.') {
        dotEnd++
      }
      const dotLen = dotEnd - i
      if (dotLen >= 3) {
        let pos = i
        while (pos < dotEnd) {
          const remaining = dotEnd - pos
          if (remaining >= 4) {
            const take = Math.min(6, remaining)
            const half = Math.ceil(take / 2)
            const s1 = basePos + segs[pos].index
            const e1 = basePos + segs[pos + half - 1].index + 1
            const s2 = basePos + segs[pos + half].index
            const e2 = basePos + segs[pos + take - 1].index + 1
            units.push({ ch: '…', start: s1, end: e1 }, { ch: '…', start: s2, end: e2 })
            pos += take
          } else if (remaining === 3) {
            const s1 = basePos + segs[pos].index
            const e1 = basePos + segs[pos + 2].index + 1
            units.push({ ch: '…', start: s1, end: e1 })
            pos += 3
          } else {
            const s1 = basePos + segs[pos].index
            units.push({ ch: '.', start: s1, end: s1 + 1 })
            pos++
          }
        }
        i = dotEnd
        continue
      }
    }

    // 1) 序号如 "1."、"2." 合占一格（仅在行首或空白/标点之后，避免误伤小数如 3.5）
    if (/^[0-9]$/.test(ch) && i + 1 < segs.length && segs[i + 1].segment === '.') {
      const prevCh = i > 0 ? segs[i - 1].segment : ''
      const nextAfterDot = i + 2 < segs.length ? segs[i + 2].segment : ''
      const isDecimal = /^[0-9]$/.test(nextAfterDot)
      const isAfterBoundary = i === 0 || /[\s　，。！？；：、（）《》【】「」]/.test(prevCh)
      if (!isDecimal && isAfterBoundary) {
        const dotSeg = segs[i + 1]
        units.push({
          ch: ch + '.',
          start: sPos,
          end: basePos + dotSeg.index + dotSeg.segment.length,
        })
        i += 2
        continue
      }
    }

    // 2) 小数与百分数（如 2.3、12.5、8%、100%、12.5%）：小数点不单独占格，末位单数字与 % 合占一格
    if (/^[0-9]$/.test(ch)) {
      let j = i
      let hasDecimal = false
      while (j < segs.length) {
        const s = segs[j].segment
        if (/^[0-9]$/.test(s)) {
          j++
        } else if (s === '.' && j + 1 < segs.length && /^[0-9]$/.test(segs[j + 1].segment)) {
          hasDecimal = true
          j++
        } else {
          break
        }
      }
      const hasPercent = j < segs.length && segs[j].segment === '%'
      if (hasDecimal || hasPercent) {
        const items: { ch: string; dotAfter: boolean; start: number; end: number }[] = []
        let k = i
        while (k < j) {
          const dSeg = segs[k]
          const dStart = basePos + dSeg.index
          let dEnd = dStart + dSeg.segment.length
          let dotAfter = false
          if (k + 1 < j && segs[k + 1].segment === '.') {
            dotAfter = true
            dEnd = basePos + segs[k + 1].index + segs[k + 1].segment.length
            k += 2
          } else {
            k++
          }
          items.push({ ch: dSeg.segment, dotAfter, start: dStart, end: dEnd })
        }

        const pctStart = hasPercent ? basePos + segs[j].index : 0
        const pctEnd = hasPercent ? pctStart + segs[j].segment.length : 0
        let pctConsumed = false

        for (let r = 0; r < items.length; r += 2) {
          const left = items[r]
          const right = r + 1 < items.length ? items[r + 1] : null

          if (right) {
            const text =
              left.ch + (left.dotAfter ? '.' : '') + right.ch + (right.dotAfter ? '.' : '')
            let subSlots: SubSlotSpec[]
            if (left.dotAfter && right.dotAfter) {
              subSlots = [
                { ch: left.ch, relX: 0.2, scale: 0.72 },
                { ch: '.', relX: 0.44, dy: 0.22, scale: 0.72 },
                { ch: right.ch, relX: 0.68, scale: 0.72 },
                { ch: '.', relX: 0.9, dy: 0.22, scale: 0.72 },
              ]
            } else if (left.dotAfter) {
              subSlots = [
                { ch: left.ch, relX: 0.22, scale: 0.82 },
                { ch: '.', relX: 0.51, dy: 0.22, scale: 0.82 },
                { ch: right.ch, relX: 0.78, scale: 0.82 },
              ]
            } else if (right.dotAfter) {
              subSlots = [
                { ch: left.ch, relX: 0.22, scale: 0.8 },
                { ch: right.ch, relX: 0.6, scale: 0.8 },
                { ch: '.', relX: 0.86, dy: 0.22, scale: 0.8 },
              ]
            } else {
              subSlots = [
                { ch: left.ch, relX: 0.25, scale: 0.86 },
                { ch: right.ch, relX: 0.75, scale: 0.86 },
              ]
            }
            units.push({
              ch: text,
              subSlots,
              start: left.start,
              end: right.end,
            })
          } else if (hasPercent) {
            pctConsumed = true
            units.push({
              ch: left.ch + '%',
              subSlots: [
                { ch: left.ch, relX: 0.24, scale: 0.78 },
                { ch: '%', relX: 0.71, scale: 0.78 },
              ],
              start: left.start,
              end: pctEnd,
            })
          } else {
            units.push({
              ch: left.ch,
              subSlots: [{ ch: left.ch, relX: 0.25, scale: 0.86 }],
              start: left.start,
              end: left.end,
            })
          }
        }

        if (hasPercent && !pctConsumed) {
          units.push({ ch: '%', start: pctStart, end: pctEnd })
        }

        i = hasPercent ? j + 1 : j
        continue
      }
    }

    // 3) 连续半角数字/字母：长度 >= 2 时走 1/4 + 3/4 半格等距排布
    if (halfGridChar.test(ch)) {
      let runEnd = i + 1
      while (runEnd < segs.length && halfGridChar.test(segs[runEnd].segment)) {
        runEnd++
      }
      const runLen = runEnd - i
      if (runLen >= 2) {
        for (let r = i; r < runEnd; r += 2) {
          const leftSeg = segs[r]
          const rightSeg = r + 1 < runEnd ? segs[r + 1] : null
          const uStart = basePos + leftSeg.index
          const uEnd = rightSeg
            ? basePos + rightSeg.index + rightSeg.segment.length
            : uStart + leftSeg.segment.length
          const subSlots: SubSlotSpec[] = [{ ch: leftSeg.segment, relX: 0.25, scale: 0.86 }]
          if (rightSeg) {
            subSlots.push({ ch: rightSeg.segment, relX: 0.75, scale: 0.86 })
          }
          units.push({
            ch: rightSeg ? leftSeg.segment + rightSeg.segment : leftSeg.segment,
            subSlots,
            start: uStart,
            end: uEnd,
          })
        }
        i = runEnd
        continue
      }
    }

    // 3) 申论双标点合占一格：后引号/后括号+点号（”，、”。、），），或 点号+引号（：“、。”、！”、？”）
    if (i + 1 < segs.length) {
      const nextCh = segs[i + 1].segment
      const pairCloseDot = closeBracket.test(ch) && dotPunct.test(nextCh)
      const pairDotQuote =
        (ch === '：' && openBracket.test(nextCh)) ||
        (/^[。！？]$/.test(ch) && closeBracket.test(nextCh))
      if (pairCloseDot || pairDotQuote) {
        const nextSeg = segs[i + 1]
        units.push({
          ch: ch + nextCh,
          start: sPos,
          end: basePos + nextSeg.index + nextSeg.segment.length,
        })
        i += 2
        continue
      }
    }

    units.push({ ch, start: sPos, end: ePos })
    i++
  }

  return units
}

function pushUnitSlots(
  target: CellSlot[],
  unit: TextUnit,
  col: number,
  row: number,
  isSharedLast: boolean,
): number {
  const { cell, pitchY, x0, y0 } = SHENLUN
  const cy = +(y0 + row * pitchY + cell * 0.5).toFixed(3)

  if (unit.subSlots) {
    const compress = isSharedLast && unit.subSlots.length >= 2
    for (const sub of unit.subSlots) {
      const relX = compress ? sub.relX * 0.76 + 0.04 : sub.relX
      const scale = compress ? +(sub.scale * 0.86).toFixed(3) : sub.scale
      const x = +(x0 + (col + relX) * cell).toFixed(3)
      const y = +(cy + (sub.dy ?? 0)).toFixed(3)
      target.push({ ch: sub.ch, col, row, x, y, scale })
    }
    return unit.subSlots.length
  }

  if (unit.ch.trim().length === 0) return 0
  target.push({
    ch: unit.ch,
    col,
    row,
    x: +(x0 + (col + 0.5) * cell - (isSharedLast ? 0.85 : 0)).toFixed(3),
    y: cy,
    scale: isSharedLast ? 0.86 : 1,
  })
  return 1
}

function buildBaseGrid() {
  const { cols, rows, cell, rowGap, pitchY, x0, y0 } = SHENLUN
  const rowW = cols * cell
  let outerPath = ''
  let innerPath = ''
  const markerPositions: { rowEndCount: number; x: number; y: number }[] = []

  // 外围加粗整版外框：左右与 25 格对齐，上下各留一行距（底部 600 字标尺清晰落在外框内）
  const frameY = +(y0 - rowGap).toFixed(3)
  const frameH = +((rows - 1) * pitchY + cell + rowGap * 2).toFixed(3)
  const framePath = `M${x0} ${frameY}h${rowW}v${frameH}h-${rowW}Z`

  for (let r = 0; r < rows; r++) {
    const y = +(y0 + r * pitchY).toFixed(3)
    outerPath += `M${x0} ${y}h${rowW}v${cell}h-${rowW}Z`
    for (let c = 1; c < cols; c++) {
      const x = +(x0 + c * cell).toFixed(3)
      innerPath += `M${x} ${y}v${cell}`
    }
    if ((r + 1) % 4 === 0) {
      markerPositions.push({
        rowEndCount: (r + 1) * cols,
        x: +(x0 + rowW - 0.8).toFixed(3),
        y: +(y + cell + 1.65).toFixed(3),
      })
    }
  }

  return { framePath, outerPath, innerPath, markerPositions }
}

const GRID = buildBaseGrid()

export function buildMarkers(startOffset = 0): CountMarker[] {
  // 申论答题卡单篇标尺上限为 1200 字：1–600 / 700–1200 循环，不再出现 1800、2400 等超大标尺
  const cycleCap = SHENLUN.capacity * 2
  const normalized = ((startOffset % cycleCap) + cycleCap) % cycleCap
  return GRID.markerPositions.map((m) => ({
    label: `${normalized + m.rowEndCount}`,
    x: m.x,
    y: m.y,
  }))
}

export function layoutShenlun(raw: string, startOffset = 0): ShenlunLayoutResult {
  const { cols, rows, cell, pitchY, x0, y0 } = SHENLUN
  const slots: CellSlot[] = []
  let row = 0
  let charCount = 0
  let usedCells = 0
  let overflowCount = 0
  const overflowLines: string[] = []

  const normalized = raw.replace(/\r\n?/g, '\n')
  const paragraphs = normalized.length ? normalized.split('\n') : []

  for (const para of paragraphs) {
    const units = tokenizeShenlunLine(para, 0)

    if (units.length === 0) {
      if (row >= rows) overflowLines.push('')
      row++
      continue
    }

    let start = 0
    let paraOverflow = ''
    while (start < units.length) {
      let end = Math.min(units.length, start + cols)
      let squeezedPunct = ''

      if (end < units.length) {
        if (closePunct.test(units[end].ch)) {
          // 申论答题卡规则：行首遇到句号/逗号等后标点时，与上一行最后一字合格，不另起一行
          squeezedPunct = units[end].ch
          end++
        } else if (
          (openPunct.test(units[end - 1].ch) || units[end].ch === '%') &&
          end - 1 > start
        ) {
          // 前引号/前括号不留在行末，百分号不单独落在行首，顺延到下一行行首
          end--
        }
      }

      const mainEnd = squeezedPunct ? end - 1 : end
      for (let k = start; k < mainEnd; k++) {
        const unit = units[k]
        const col = k - start
        const isVisible = unit.ch.trim().length > 0

        if (row < rows) {
          const isSharedLast = Boolean(squeezedPunct) && k === mainEnd - 1
          const added = pushUnitSlots(slots, unit, col, row, isSharedLast)
          charCount += added
          usedCells = Math.max(usedCells, row * cols + col + 1)
        } else {
          paraOverflow += unit.ch
          if (isVisible) {
            const count = unit.subSlots ? unit.subSlots.length : 1
            charCount += count
            overflowCount += count
          }
        }
      }

      if (squeezedPunct) {
        charCount++
        if (row < rows) {
          const lastCol = mainEnd - start - 1
          pushSqueezedPunctSlots(slots, squeezedPunct, lastCol, row)
          usedCells = Math.max(usedCells, row * cols + lastCol + 1)
        } else {
          paraOverflow += squeezedPunct
          overflowCount++
        }
      }

      row++
      start = end
    }

    if (paraOverflow.length > 0) {
      overflowLines.push(paraOverflow)
    }
  }

  if (charCount === 0) {
    usedCells = 0
    row = 0
  }

  return {
    slots,
    usedCells,
    charCount,
    overflowCount,
    overflowText: overflowLines.join('\n'),
    totalRows: row,
    startOffset,
    framePath: GRID.framePath,
    outerPath: GRID.outerPath,
    innerPath: GRID.innerPath,
    markers: buildMarkers(startOffset),
  }
}

export interface ShenlunArticleResult {
  pages: ShenlunLayoutResult[]
  totalUsedCells: number
  totalChars: number
}

export function layoutShenlunArticle(raw: string, extraBlankPages = 0): ShenlunArticleResult {
  const { cols, rows, cell, pitchY, x0, y0, capacity } = SHENLUN
  const maxPages = 30
  const pageSlots: CellSlot[][] = [[]]
  const pageUsed: number[] = [0]
  const pageChars: number[] = [0]
  const pageSrcStart: number[] = [-1]
  const pageSrcEnd: number[] = [-1]

  let globalRow = 0
  let totalChars = 0

  const ensurePage = (pIdx: number) => {
    while (pageSlots.length <= pIdx) {
      pageSlots.push([])
      pageUsed.push(0)
      pageChars.push(0)
      pageSrcStart.push(-1)
      pageSrcEnd.push(-1)
    }
  }

  const markSrc = (pIdx: number, startPos: number, endPos: number) => {
    if (pageSrcStart[pIdx] === -1 || startPos < pageSrcStart[pIdx]) {
      pageSrcStart[pIdx] = startPos
    }
    if (endPos > pageSrcEnd[pIdx]) {
      pageSrcEnd[pIdx] = endPos
    }
  }

  const paraMatches = raw.length ? Array.from(raw.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) : []

  for (const match of paraMatches) {
    const full = match[0]
    if (full.length === 0 && match.index === raw.length) break
    const basePos = match.index ?? 0
    const lineContent = full.replace(/\r\n?|\n$/, '')
    const units = tokenizeShenlunLine(lineContent, basePos)

    if (units.length === 0) {
      globalRow++
      continue
    }

    let start = 0
    while (start < units.length) {
      const pageIdx = Math.floor(globalRow / rows)
      if (pageIdx >= maxPages) break
      const localRow = globalRow % rows
      ensurePage(pageIdx)

      let end = Math.min(units.length, start + cols)
      let squeezedUnit: { ch: string; start: number; end: number } | null = null

      if (end < units.length) {
        if (closePunct.test(units[end].ch)) {
          squeezedUnit = units[end]
          end++
        } else if (
          (openPunct.test(units[end - 1].ch) || units[end].ch === '%') &&
          end - 1 > start
        ) {
          end--
        }
      }

      const mainEnd = squeezedUnit ? end - 1 : end
      for (let k = start; k < mainEnd; k++) {
        const unit = units[k]
        const col = k - start
        markSrc(pageIdx, unit.start, unit.end)
        const isSharedLast = Boolean(squeezedUnit) && k === mainEnd - 1
        const added = pushUnitSlots(pageSlots[pageIdx], unit, col, localRow, isSharedLast)
        totalChars += added
        pageChars[pageIdx] += added
        pageUsed[pageIdx] = Math.max(pageUsed[pageIdx], localRow * cols + col + 1)
      }

      if (squeezedUnit) {
        totalChars++
        pageChars[pageIdx]++
        markSrc(pageIdx, squeezedUnit.start, squeezedUnit.end)
        const lastCol = mainEnd - start - 1
        pushSqueezedPunctSlots(pageSlots[pageIdx], squeezedUnit.ch, lastCol, localRow)
        pageUsed[pageIdx] = Math.max(pageUsed[pageIdx], localRow * cols + lastCol + 1)
      }

      // Include trailing newline in the page where this paragraph ends
      if (end === units.length && full.length > lineContent.length) {
        markSrc(pageIdx, basePos + lineContent.length, basePos + full.length)
      }

      globalRow++
      start = end
    }
  }

  // Trim trailing empty pages produced by trailing newlines, keeping at least 1 page
  while (pageSlots.length > 1 && pageChars[pageSlots.length - 1] === 0) {
    pageSlots.pop()
    pageUsed.pop()
    pageChars.pop()
    pageSrcStart.pop()
    pageSrcEnd.pop()
  }

  if (totalChars === 0) {
    pageUsed[0] = 0
  }

  const contentPageCount = pageSlots.length
  const totalPageCount = Math.min(maxPages, contentPageCount + Math.max(0, extraBlankPages))
  const pages: ShenlunLayoutResult[] = []

  for (let i = 0; i < totalPageCount; i++) {
    const startOffset = (i % 2) * capacity
    const isContent = i < contentPageCount
    const slots = isContent ? pageSlots[i] : []
    const usedCells = isContent ? pageUsed[i] : 0
    const charCount = isContent ? pageChars[i] : 0
    pages.push({
      slots,
      usedCells,
      charCount,
      overflowCount: 0,
      overflowText: '',
      totalRows: isContent ? Math.ceil(usedCells / cols) : 0,
      startOffset,
      srcStart: isContent && pageSrcStart[i] >= 0 ? pageSrcStart[i] : undefined,
      srcEnd: isContent && pageSrcEnd[i] >= 0 ? pageSrcEnd[i] : undefined,
      framePath: GRID.framePath,
      outerPath: GRID.outerPath,
      innerPath: GRID.innerPath,
      markers: buildMarkers(startOffset),
    })
  }

  const lastContentIdx = contentPageCount - 1
  const totalUsedCells =
    totalChars === 0 ? 0 : lastContentIdx * capacity + pageUsed[lastContentIdx]

  return {
    pages,
    totalUsedCells,
    totalChars,
  }
}

export const SAMPLE_SHENLUN_TEXT = `　　基层治理是国家治理的基石。当前，面对群众日益多元化的诉求，基层工作既不能停留在“大水漫灌”的粗放阶段，也不能陷入文山会海的形式主义泥潭，必须以精细化思维打通服务群众的“最后一公里”。
　　一要坚持党建引领，把组织优势转化为治理效能。通过网格化管理与党员包联机制，推动资源下沉、服务前移，让群众在家门口就能找到主心骨、解决急难愁盼问题。
　　二要善用数字赋能，为基层减负增效。依托政务数据共享平台，破除“多头填表、重复报送”的基层痛点，让干部从繁琐台账中解放出来，把更多时间花在走村入户、倾听民意上。
　　三要激发群众主体意识，构建共建共治共享新格局。用好居民议事会、院坝协商会等载体，变“替民做主”为“由民做主”，让基层治理既有制度力度，更有民生温度。
　　大道至简，实干为要。唯有脚沾泥土、心怀群众，持续在精细化、精准化上下功夫，方能绘就基层善治的温暖画卷，为高质量发展筑牢坚实底座。`
