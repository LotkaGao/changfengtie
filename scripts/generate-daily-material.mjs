#!/usr/bin/env node
/**
 * 每日「拾萃」申论素材自动生成脚本
 *
 * 流程：
 * 1. 从权威公开时政 RSS 源拉取最新要闻/时评标题与摘要
 * 2. 过滤已生成过的条目，挑选最贴合申论主题的新闻
 * 3. 调用 OpenAI 兼容大模型 API（默认 DeepSeek）提炼成约 300 字申论规范练字范文
 * 4. 校验格式并写入 public/daily-materials.json（保留最近 30 天）
 *
 * 环境变量：
 * - LLM_API_KEY   必填（支持 DeepSeek / 智谱 / 通义千问 / OpenAI 等兼容接口）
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
const MAX_DAILY_ITEMS = 30

const VALID_CATEGORIES = [
  '基层民生',
  '科创经济',
  '青年实干',
  '乡村振兴',
  '文化生态',
  '金句规范',
]

const RSS_SOURCES = [
  { name: '人民网观点', url: 'http://www.people.com.cn/rss/opinion.xml' },
  { name: '人民网时政', url: 'http://www.people.com.cn/rss/politics.xml' },
  { name: '新华网时政', url: 'http://www.xinhuanet.com/politics/news_politics.xml' },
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
  '乡村',
  '振兴',
  '三农',
  '文旅',
  '文化',
  '非遗',
  '生态',
  '绿色',
  '环保',
  '低碳',
  '高质量发展',
  '改革',
  '法治',
  '服务',
]

const SKIP_KEYWORDS = ['体育', '足球', '篮球', '娱乐', '明星', '票房', '天气预报', '地震', '车祸']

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

function decodeXmlEntities(str) {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function extractTag(block, tag) {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i')
  const match = block.match(re)
  return match ? decodeXmlEntities(match[1]) : ''
}

function parseRssItems(xml, sourceName) {
  const items = []
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? []
  for (const raw of itemMatches) {
    const title = extractTag(raw, 'title')
    const link = extractTag(raw, 'link')
    const description = extractTag(raw, 'description')
    const pubDate = extractTag(raw, 'pubDate')
    if (!title || title.length < 6) continue
    items.push({
      title,
      link,
      description: description.slice(0, 360),
      pubDate,
      sourceName,
    })
  }
  return items
}

async function fetchRssFeeds() {
  const collected = []
  for (const src of RSS_SOURCES) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12000)
      const res = await fetch(src.url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'ChangfengtieDailyBot/1.0 (+https://github.com/LotkaGao/changfengtie)',
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        },
      })
      clearTimeout(timer)
      if (!res.ok) {
        console.warn(`[warn] ${src.name} 返回 HTTP ${res.status}`)
        continue
      }
      const xml = await res.text()
      const parsed = parseRssItems(xml, src.name)
      console.log(`[info] ${src.name} 抓取到 ${parsed.length} 条`)
      collected.push(...parsed)
    } catch (err) {
      console.warn(`[warn] ${src.name} 抓取失败:`, err instanceof Error ? err.message : err)
    }
  }
  return collected
}

function scoreCandidate(item) {
  const text = `${item.title} ${item.description}`
  if (SKIP_KEYWORDS.some((kw) => text.includes(kw))) return -100
  let score = 0
  for (const kw of SHENLUN_KEYWORDS) {
    if (text.includes(kw)) score += 3
  }
  if (item.sourceName.includes('观点')) score += 4
  if (item.description.length >= 40) score += 2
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

function normalizeParagraphs(content) {
  return String(content || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[*#`>_~]/g, '')
    .split('\n')
    .map((line) => line.replace(/^[\s\u3000]+/, '').trim())
    .filter(Boolean)
    .map((line) => `　　${line}`)
    .join('\n')
}

async function generateWithLlm(candidate) {
  const apiKey = process.env.LLM_API_KEY?.trim()
  if (!apiKey) {
    throw new Error('缺少环境变量 LLM_API_KEY，请在 GitHub Secrets 或本地环境中配置后再运行。')
  }
  const baseUrl = (process.env.LLM_BASE_URL?.trim() || 'https://api.deepseek.com/v1').replace(
    /\/+$/,
    '',
  )
  const model = process.env.LLM_MODEL?.trim() || 'deepseek-chat'

  const systemPrompt = [
    '你是一位资深公考申论教研员，擅长将权威时政新闻提炼为严谨、凝练、适合临摹练字的申论规范范文。',
    '要求：',
    '1. 严格基于提供的权威新闻事实，不编造数据、人名、政策文件名称；',
    '2. 全文 3 个自然段，总字数严格控制在 270~330 个汉字之间（含标点约 300 字），便于在 600 格申论纸上清晰练字；',
    '3. 行文规范大气，句式工整，有申论得分金句，绝不使用 Markdown 符号、项目符号或表情符号；',
    `4. category 只能从以下 6 项中选 1 个：${VALID_CATEGORIES.join('、')}；`,
    '5. 仅输出合法 JSON，格式为：{"title":"不超过18字的精炼标题","category":"分类","content":"第一段\\n第二段\\n第三段"}。',
  ].join('\n')

  const userPrompt = [
    `新闻来源：${candidate.sourceName}`,
    `新闻标题：${candidate.title}`,
    candidate.description ? `新闻摘要：${candidate.description}` : '',
    '请据此提炼 1 篇今日申论练字范文，按要求返回纯 JSON。',
  ]
    .filter(Boolean)
    .join('\n')

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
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
  const parsed = JSON.parse(jsonMatch[0])

  const title = String(parsed.title || candidate.title)
    .replace(/[《》"'#*]/g, '')
    .trim()
    .slice(0, 22)
  const category = VALID_CATEGORIES.includes(parsed.category) ? parsed.category : '基层民生'
  const content = normalizeParagraphs(parsed.content)
  const charCount = content.replace(/[\s\u3000]+/g, '').length

  if (charCount < 140) {
    throw new Error(`生成正文过短（${charCount} 字），已中止写入。`)
  }

  const roundedWords = Math.round(charCount / 10) * 10
  return {
    title,
    category,
    content,
    wordHint: `约 ${roundedWords} 字`,
  }
}

async function main() {
  const today = getBeijingDateString()
  const store = await readExistingStore()

  if (!FORCE && store.items.some((item) => item.date === today)) {
    console.log(`[skip] ${today} 的每日拾萃已存在（如需覆盖请加 --force）。`)
    return
  }

  const feeds = await fetchRssFeeds()
  if (feeds.length === 0) {
    throw new Error('所有权威时政源均未能拉取到数据，请稍后重试。')
  }

  const usedUrls = new Set(store.items.map((x) => x.sourceUrl).filter(Boolean))
  const usedTitles = new Set(store.items.map((x) => x.title))

  const ranked = feeds
    .filter((item) => !usedUrls.has(item.link) && !usedTitles.has(item.title))
    .map((item) => ({ item, score: scoreCandidate(item) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)

  const picked = (ranked[0]?.item ?? feeds[0])
  console.log(`[pick] 选中素材源：${picked.sourceName}｜${picked.title}`)

  const generated = await generateWithLlm(picked)

  const newEntry = {
    id: `daily-${today}`,
    date: today,
    isDaily: true,
    category: generated.category,
    title: generated.title,
    tag: '今日拾萃',
    wordHint: generated.wordHint,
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
  console.log(`[done] 已写入 ${OUTPUT_PATH}（${newEntry.date}｜${newEntry.title}）`)
}

main().catch((err) => {
  console.error('[error]', err instanceof Error ? err.message : err)
  process.exit(1)
})
