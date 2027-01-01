export interface ExportArticleMeta {
  title?: string
  text: string
}

export function formatCompactDate(date: Date = new Date()): string {
  const yy = String(date.getFullYear()).slice(-2)
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yy}${mm}${dd}`
}

export function sanitizeFilenameSegment(raw: string, maxLen = 18): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .replace(/[\s　]+/g, ' ')
    .trim()
    .replace(/^[._\-\s]+|[._\-\s]+$/g, '')

  if (!cleaned) return ''
  const chars = Array.from(cleaned)
  if (chars.length <= maxLen) return cleaned
  return chars
    .slice(0, maxLen)
    .join('')
    .replace(/[._\-\s，。！？、；：]+$/g, '')
}

function extractArticleSummary(article: ExportArticleMeta): string {
  const title = sanitizeFilenameSegment(article.title ?? '', 18)
  if (title) return title

  const firstLine = article.text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0)

  if (!firstLine) return ''

  // 优先截取首句（若首句长度在 4~14 字内），否则取前 14 字
  const sentenceMatch = firstLine.match(/^[^。！？；]+/)
  const candidate =
    sentenceMatch && Array.from(sentenceMatch[0]).length >= 4 ? sentenceMatch[0] : firstLine

  return sanitizeFilenameSegment(candidate, 14)
}

export function deriveExportTitle(articles: ExportArticleMeta[]): string {
  const nonEmpty = articles.filter((a) => Boolean(a.title?.trim() || a.text.trim()))
  if (nonEmpty.length === 0) return '空白申论字帖'

  const firstTitle = extractArticleSummary(nonEmpty[0]) || '空白申论字帖'
  if (nonEmpty.length > 1) {
    return `${firstTitle}等${nonEmpty.length}篇`
  }
  return firstTitle
}

export interface ExportFilenames {
  base: string
  pdf: string
  singlePng: string
  zip: string
  pagePng: (pageIndex: number) => string
}

export function buildExportFilenames(
  articles: ExportArticleMeta[],
  totalPages: number,
  date: Date = new Date(),
): ExportFilenames {
  const titlePart = deriveExportTitle(articles)
  const dateTag = formatCompactDate(date)
  const base = `${titlePart}_长风贴${dateTag}`
  const padLen = Math.max(2, String(Math.max(1, totalPages)).length)

  return {
    base,
    pdf: `${base}.pdf`,
    singlePng: `${base}.png`,
    zip: `${base}.zip`,
    pagePng: (pageIndex: number) =>
      `${base}_${String(pageIndex + 1).padStart(padLen, '0')}.png`,
  }
}
