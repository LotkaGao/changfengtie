#!/usr/bin/env node
/**
 * 每日「拾萃」申论素材自动生成脚本（V2：抓正文 + 蒸馏风格指南 + 两阶段润色 + 关键词提取）
 *
 * 流程：
 * 1. 从权威公开时政源拉取最新要闻/时评列表（自动识别 GBK / UTF-8 编码）
 * 2. 过滤已生成过的条目，优先轮换不同申论主题并抓取文章完整正文（不再只看残缺摘要）
 * 3. 加载离线蒸馏的 scripts/shenlun-style-guide.json（风格圣经 + 抽象句式骨架 + AI禁词表）
 * 4. 两阶段生成：
 *    - Stage 1：基于原文事实 + 风格圣经 + 对应主题指南生成 480~560 字申论初稿与核心关键词
 *    - Stage 2：申论阅卷官自检去 AI 味、校对段首句对仗与字数，输出终稿 JSON
 * 5. 写入 public/daily-materials.json（保留最近 30 天）
 *
 * 环境变量：
 * - LLM_API_KEY   必填（兼容 DeepSeek / 智谱 / 通义千问 / OpenAI 等接口）
 * - LLM_BASE_URL  可选，默认 https://api.deepseek.com/v1
 * - LLM_MODEL     可选，默认 deepseek-chat
 *
 * 命令行参数：
 * - --dry-run     仅打印抓取与生成结果，不写文件
 * - --force       即使今日已生成，也强制重新生成并覆盖今日条目
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const OUTPUT_PATH = path.join(ROOT_DIR, 'public', 'daily-materials.json')
const STYLE_GUIDE_PATH = path.join(__dirname, 'shenlun-style-guide.json')
const MAX_DAILY_ITEMS = 30

const VALID_CATEGORIES = [
  '基层民生',
  '科创经济',
  '青年实干',
  '乡村振兴',
  '文化生态',
  '金句规范',
]

// 优先抓实时更新的网页栏目，辅以 RSS 兜底（人民网部分旧 RSS 已停更）
const HTML_LIST_SOURCES = [
  {
    name: '人民网观点',
    url: 'http://opinion.people.com.cn/GB/8213/index.html',
    base: 'http://opinion.people.com.cn',
    linkRe: /<a[^>]+href=["'](\/n1\/202[5-9]\/[^"']+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi,
  },
  {
    name: '人民网评',
    url: 'http://opinion.people.com.cn/GB/223228/index.html',
    base: 'http://opinion.people.com.cn',
    linkRe: /<a[^>]+href=["'](\/n1\/202[5-9]\/[^"']+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi,
  },
  {
    name: '新华网时评',
    url: 'https://www.news.cn/comments/index.html',
    base: 'https://www.news.cn',
    linkRe:
      /<a[^>]+href=["'](https?:\/\/www\.(?:news\.cn|xinhuanet\.com)\/comments\/202[5-9][^"']+\.html?)["'][^>]*>([\s\S]*?)<\/a>/gi,
  },
]

const RSS_FALLBACK_SOURCES = [
  { name: '新华网时政', url: 'http://www.xinhuanet.com/politics/news_politics.xml' },
  { name: '人民网时政', url: 'http://www.people.com.cn/rss/politics.xml' },
  { name: '人民网观点', url: 'http://www.people.com.cn/rss/opinion.xml' },
]

const SHENLUN_KEYWORDS = [
  '基层',
  '民生',
  '治理',
  '养老',
  '托育',
  '就业',
  '教育',
  '医疗',
  '创新',
  '科技',
  '新质生产力',
  '人工智能',
  '数字',
  '营商',
  '消费',
  '青年',
  '实干',
  '担当',
  '作风',
  '乡村',
  '振兴',
  '三农',
  '县域',
  '文旅',
  '文化',
  '非遗',
  '生态',
  '绿色',
  '低碳',
  '改革',
  '法治',
  '服务',
]

const SKIP_KEYWORDS = [
  '体育',
  '足球',
  '篮球',
  '娱乐',
  '明星',
  '票房',
  '天气预报',
  '地震',
  '车祸',
  '美股',
  '油价',
  '外交',
  '国防',
  '军演',
]

const args = new Set(process.argv.slice(2))
const DRY_RUN = args.has('--dry-run')
const FORCE = args.has('--force')

function getBeijingDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026'
  const m = parts.find((p) => p.type === 'month')?.value ?? '01'
  const d = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${y}-${m}-${d}`
}

function getBeijingIsoNow(date = new Date()) {
  const bj = new Date(date.getTime() + 8 * 60 * 60 * 1000)
  return bj.toISOString().replace('Z', '+08:00')
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&mdash;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim()
}

async function fetchDecodedText(url, timeoutMs = 12000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; ChangfengtieDailyBot/2.0; +https://github.com/LotkaGao/changfengtie)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const buf = new Uint8Array(await res.arrayBuffer())
    const ct = res.headers.get('content-type') || ''
    const sniffUtf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 1200))
    const isGbk =
      /gb2312|gbk|gb18030/i.test(ct) || /charset\s*=\s*["']?(gb2312|gbk|gb18030)/i.test(sniffUtf8)
    const decoder = new TextDecoder(isGbk ? 'gb18030' : 'utf-8', { fatal: false })
    return decoder.decode(buf)
  } finally {
    clearTimeout(timer)
  }
}

function extractTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = block.match(re)
  return match ? decodeHtmlEntities(match[1]) : ''
}

function parseRssItems(xml, sourceName) {
  const items = []
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
  for (const raw of itemMatches) {
    const title = extractTag(raw, 'title')
    const link = extractTag(raw, 'link')
    const description = extractTag(raw, 'description')
    if (!title || title.length < 6) continue
    items.push({
      title,
      link,
      description: description.slice(0, 360),
      sourceName,
      isFreshPage: false,
    })
  }
  return items
}

async function fetchCandidates() {
  const collected = []
  const seen = new Set()

  // 1) 优先抓取日更网页评论列表
  for (const src of HTML_LIST_SOURCES) {
    try {
      const html = await fetchDecodedText(src.url)
      let count = 0
      for (const match of html.matchAll(src.linkRe)) {
        const rawHref = match[1]
        const title = decodeHtmlEntities(match[2])
        if (!title || title.length < 8 || title.length > 42) continue
        const link = rawHref.startsWith('http') ? rawHref : `${src.base}${rawHref}`
        if (seen.has(link)) continue
        seen.add(link)
        collected.push({
          title,
          link,
          description: '',
          sourceName: src.name,
          isFreshPage: true,
        })
        count++
        if (count >= 18) break
      }
      console.log(`[info] ${src.name} 网页抓取到 ${count} 条`)
    } catch (err) {
      console.warn(`[warn] ${src.name} 网页抓取失败:`, err instanceof Error ? err.message : err)
    }
  }

  // 2) RSS 兜底
  if (collected.length < 6) {
    for (const src of RSS_FALLBACK_SOURCES) {
      try {
        const xml = await fetchDecodedText(src.url)
        const parsed = parseRssItems(xml, src.name)
        let added = 0
        for (const item of parsed) {
          if (item.link && seen.has(item.link)) continue
          if (item.link) seen.add(item.link)
          collected.push(item)
          added++
        }
        console.log(`[info] ${src.name} RSS 兜底抓取到 ${added} 条`)
      } catch (err) {
        console.warn(`[warn] ${src.name} RSS 抓取失败:`, err instanceof Error ? err.message : err)
      }
    }
  }

  return collected
}

function extractArticleBody(html) {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')

  const pMatches = [...cleaned.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
  const paras = pMatches
    .map((m) => decodeHtmlEntities(m[1]))
    .filter((p) => {
      if (p.length < 22) return false
      if (/^(责编|编辑|来源|分享让更多人看到|推荐阅读|版权声明|新华社|人民网记者)/.test(p)) {
        return false
      }
      if (/Copyright|ICP备|违法和不良信息举报/.test(p)) return false
      return /[\u4e00-\u9fa5]{12,}/.test(p)
    })

  return paras.join('\n').slice(0, 3200)
}

async function fetchFullArticleText(candidate) {
  if (!candidate.link) return candidate.description || ''
  try {
    const html = await fetchDecodedText(candidate.link, 12000)
    const body = extractArticleBody(html)
    if (body.length >= 180) {
      console.log(`[info] 成功抓取原文正文（${body.length} 字）`)
      return body
    }
  } catch (err) {
    console.warn(`[warn] 抓取原文正文失败，回退摘要:`, err instanceof Error ? err.message : err)
  }
  return candidate.description || ''
}

function scoreCandidate(item, recentCategories) {
  const text = `${item.title} ${item.description}`
  if (SKIP_KEYWORDS.some((kw) => text.includes(kw))) return -100
  let score = item.isFreshPage ? 8 : 0
  for (const kw of SHENLUN_KEYWORDS) {
    if (text.includes(kw)) score += 3
  }
  if (item.sourceName.includes('评') || item.sourceName.includes('观点')) score += 5
  // 尽量避免连续多天撞在“科创经济”
  if (recentCategories[0] === '科创经济' && /AI|人工智能|科技|数智|大模型/.test(text)) {
    score -= 4
  }
  return score
}

async function readExistingStore() {
  try {
    const raw = await fs.readFile(OUTPUT_PATH, 'utf8')
    const parsed = JSON.parse(raw)
    if (parsed && Array.isArray(parsed.items)) {
      return parsed
    }
  } catch {
    // 首次运行或文件不存在
  }
  return { updatedAt: '', items: [] }
}

async function readStyleGuide() {
  const raw = await fs.readFile(STYLE_GUIDE_PATH, 'utf8')
  return JSON.parse(raw)
}

function formatCenteredTitleLine(title) {
  const clean = String(title || '').trim()
  if (!clean) return ''
  let cells = 0
  for (let i = 0; i < clean.length; ) {
    if (/[0-9A-Za-z]/.test(clean[i])) {
      let j = i + 1
      while (j < clean.length && /[0-9A-Za-z]/.test(clean[j])) j++
      cells += Math.ceil((j - i) / 2)
      i = j
    } else {
      cells++
      i++
    }
  }
  if (cells < 25) {
    return `${'　'.repeat(Math.floor((25 - cells) / 2))}${clean}`
  }
  return clean
}

function normalizeParagraphs(content, title = '') {
  const body = String(content || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[*#`>_~]/g, '')
    .split('\n')
    .map((line) => line.replace(/^[\s\u3000]+/, '').trim())
    .filter((line) => line && !/^关键词[：:]/.test(line))
    .map((line) => `　　${line}`)
    .join('\n')

  if (!title) return body
  const firstLine = body.split('\n', 1)[0]?.replace(/^[\s\u3000]+/, '') ?? ''
  if (firstLine === title || firstLine.includes(title)) return body
  return `${formatCenteredTitleLine(title)}\n${body}`
}

function normalizeKeywords(rawKeywords) {
  const list = Array.isArray(rawKeywords)
    ? rawKeywords
    : typeof rawKeywords === 'string'
      ? rawKeywords.split(/[、，,;；·\s]+/)
      : []
  const deduped = []
  for (const item of list) {
    const k = String(item || '')
      .replace(/^关键词[：:]?/, '')
      .replace(/[《》"'#*]/g, '')
      .trim()
    if (!k || k.length < 2 || k.length > 10 || deduped.includes(k)) continue
    deduped.push(k)
  }
  return deduped.slice(0, 6)
}

async function callLlmJson({ systemPrompt, userPrompt, temperature = 0.45 }) {
  const apiKey = process.env.LLM_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('缺少环境变量 LLM_API_KEY，请在 GitHub Secrets 或本地环境中配置后再运行。')
  }
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || 'https://api.deepseek.com/v1').replace(
    /\/+$/,
    '',
  )
  const model = process.env.LLM_MODEL?.trim() || 'deepseek-chat'

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  })

  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`LLM API 请求失败 (${res.status}): ${errText.slice(0, 240)}`)
  }

  const data = await res.json()
  const rawText = data?.choices?.[0]?.message?.content?.trim() ?? ''
  const jsonMatch = rawText.match(/\{[\s\S]*\}/)
  if (!jsonMatch) {
    throw new Error(`LLM 未返回有效 JSON: ${rawText.slice(0, 200)}`)
  }
  return JSON.parse(jsonMatch[0])
}

async function generateWithTwoStageWorkflow(candidate, fullText, styleGuide) {
  const styleRulesText = styleGuide.styleBible.map((r, i) => `${i + 1}. ${r}`).join('\n')
  const framesText = [
    `分论点段首句骨架：${styleGuide.rhetoricalFrames.topicSentence.join(' / ')}`,
    `辨析破立骨架：${styleGuide.rhetoricalFrames.contrastAndDefinition.join(' / ')}`,
    `对策展开骨架：${styleGuide.rhetoricalFrames.actionParallelism.join(' / ')}`,
    `结尾升华骨架：${styleGuide.rhetoricalFrames.closingElevation.join(' / ')}`,
  ].join('\n')
  const bannedText = styleGuide.bannedClichés.join('、')
  const normativeText = [
    ...(styleGuide.normativePhrases?.governanceAndPeople ?? []),
    ...(styleGuide.normativePhrases?.actionAndMethodology ?? []),
  ].join('、')

  // Stage 1：结合完整原文与蒸馏风格圣经生成初稿
  const draftSystem = [
    '你是一位资深省直机关公考申论名师，擅长将人民日报/新华社时评提炼改造为适合考生临摹背诵的高分申论范文。',
    '',
    '【核心风格规范】',
    styleRulesText,
    '',
    '【可灵活化用的抽象句式骨架（学写法不照搬）】',
    framesText,
    '',
    normativeText ? `【可按语境自然选用的申论高频四字规范词（忌生硬堆砌）】${normativeText}` : '',
    '',
    `【严禁出现的 AI 味空话】${bannedText}`,
    '',
    `【分类限定】category 只能从以下 6 项中选 1 个：${VALID_CATEGORIES.join('、')}`,
    '【输出格式】仅输出合法 JSON：{"title":"10~18字标题","category":"分类","keywords":["核心词1","核心词2","核心词3"],"content":"第一段\\n第二段\\n第三段\\n第四段"}',
    '注意：content 中不要包含标题行、不要包含“关键词：”行、不要使用 Markdown 或项目符号，总汉字数（含标点）严格控制在 470~550 字之间。',
  ].join('\n')

  const draftUser = [
    `权威来源：${candidate.sourceName}`,
    `原文标题：${candidate.title}`,
    fullText ? `原文正文：\n${fullText}` : '（未获取到正文，请围绕标题严谨提炼，不编造具体数字与案例）',
    '\n请忠实基于原文事实与好句，完成第一稿高分申论练字范文。',
  ].join('\n')

  console.log('[stage 1] 正在生成申论初稿...')
  const draft = await callLlmJson({
    systemPrompt: draftSystem,
    userPrompt: draftUser,
    temperature: 0.5,
  })

  // Stage 2：申论阅卷组长自检润色（去 AI 味 + 校验对仗 + 控字数）
  const polishSystem = [
    '你是公考申论阅卷组长，请对下面这篇申论初稿做终审润色，直接输出修改后的纯 JSON。',
    '【逐项核查清单】',
    `1. 彻底清除任何 AI 味套话（包括但不限于：${bannedText}），替换为具体、有力、接地气的申论表达；`,
    '2. 检查每个主体段的第一句：必须为高度工整对称的分论点句（如“四字引领 + 动宾落脚。”），一眼可读出文章骨架；',
    '3. 检查论据与事实：不能凭空编造原文没有的数据或政策名；',
    '4. 检查篇幅：4~5 个自然段，正文（不含空格换行）严格落在 460~560 字之间，以便完美铺满单页 600 格申论纸；',
    '5. 检查 keywords：提炼 3~5 个最核心的申论考点词，且绝不把“关键词：”写进 content 正文。',
    '【输出格式】保持严格 JSON：{"title":"...","category":"...","keywords":["..."],"content":"..."}',
  ].join('\n')

  const polishUser = `【初稿 JSON】\n${JSON.stringify(draft, null, 2)}`

  console.log('[stage 2] 正在执行去 AI 味自检润色...')
  const polished = await callLlmJson({
    systemPrompt: polishSystem,
    userPrompt: polishUser,
    temperature: 0.3,
  })

  const finalObj = polished?.content ? polished : draft
  const title = String(finalObj.title || candidate.title)
    .replace(/[《》"'#*]/g, '')
    .trim()
    .slice(0, 22)
  const category = VALID_CATEGORIES.includes(finalObj.category) ? finalObj.category : '基层民生'
  const keywords = normalizeKeywords(finalObj.keywords)
  const content = normalizeParagraphs(finalObj.content, title)
  const charCount = content.replace(/[\s\u3000]+/g, '').length

  if (charCount < 220) {
    throw new Error(`生成正文过短（${charCount} 字），已中止写入。`)
  }

  const roundedWords = Math.round(charCount / 10) * 10
  return {
    title,
    category,
    keywords,
    content,
    wordHint: `约 ${roundedWords} 字`,
  }
}

async function main() {
  const today = getBeijingDateString()
  const store = await readExistingStore()
  const styleGuide = await readStyleGuide()

  if (!FORCE && store.items.some((item) => item.date === today)) {
    console.log(`[skip] ${today} 的每日拾萃已存在（如需覆盖请加 --force）。`)
    return
  }

  const candidates = await fetchCandidates()
  if (candidates.length === 0) {
    throw new Error('所有权威时政源均未能拉取到数据，请稍后重试。')
  }

  const usedUrls = new Set(store.items.map((x) => x.sourceUrl).filter(Boolean))
  const usedTitles = new Set(store.items.map((x) => x.title))
  const recentCategories = store.items.slice(0, 3).map((x) => x.category)

  const ranked = candidates
    .filter((item) => !usedUrls.has(item.link) && !usedTitles.has(item.title))
    .map((item) => ({ item, score: scoreCandidate(item, recentCategories) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)

  const picked = ranked[0]?.item ?? candidates[0]
  console.log(`[pick] 选中素材源：${picked.sourceName}｜${picked.title}`)

  const fullText = await fetchFullArticleText(picked)
  const generated = await generateWithTwoStageWorkflow(picked, fullText, styleGuide)

  const newEntry = {
    id: `daily-${today}`,
    date: today,
    isDaily: true,
    category: generated.category,
    title: generated.title,
    tag: '今日拾萃',
    wordHint: generated.wordHint,
    keywords: generated.keywords,
    sourceName: picked.sourceName,
    sourceUrl: picked.link || undefined,
    content: generated.content,
  }

  if (DRY_RUN) {
    console.log('[dry-run] 预览生成结果：\n', JSON.stringify(newEntry, null, 2))
    return
  }

  const filtered = store.items.filter((item) => item.date !== today)
  const nextStore = {
    updatedAt: getBeijingIsoNow(),
    items: [newEntry, ...filtered].slice(0, MAX_DAILY_ITEMS),
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true })
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(nextStore, null, 2)}\n`, 'utf8')
  console.log(
    `[done] 已写入 ${OUTPUT_PATH}（${newEntry.date}｜${newEntry.title}｜关键词：${newEntry.keywords.join('·')}）`,
  )
}

main().catch((err) => {
  console.error('[error]', err instanceof Error ? err.message : err)
  process.exit(1)
})
