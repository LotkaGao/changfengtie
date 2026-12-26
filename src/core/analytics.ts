// 轻量化匿名产品指标采集（仅收集匿名行为事件，绝不上传用户的文稿内容）

const UID_KEY = 'cft.analytics.uid'
const FIRST_SEEN_KEY = 'cft.analytics.firstSeen'
const EDIT_START_KEY = 'cft.analytics.firstEditAt'
const FIRST_EXPORT_DONE_KEY = 'cft.analytics.firstExportDone'

export type AnalyticsEventName =
  | 'visit'
  | 'start_edit'
  | 'copybook_generated'
  | 'material_used'
  | 'export_success'
  | 'draft_saved'

interface TrackPayload {
  uid: string
  event: AnalyticsEventName
  ts: number
  day: string
  firstDay: string
  device: 'mobile' | 'desktop'
  meta?: Record<string, string | number | boolean>
}

const sessionSent = new Set<string>()

function formatLocalDay(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function getOrCreateUid(): string {
  try {
    const existing = localStorage.getItem(UID_KEY)
    if (existing) return existing
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `u-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(UID_KEY, id)
    return id
  } catch {
    return `anon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  }
}

function getOrCreateFirstDay(now: number): string {
  const today = formatLocalDay(now)
  try {
    const existing = localStorage.getItem(FIRST_SEEN_KEY)
    if (existing) return existing
    localStorage.setItem(FIRST_SEEN_KEY, today)
    return today
  } catch {
    return today
  }
}

function isProductionHost(): boolean {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname
  return host !== 'localhost' && host !== '127.0.0.1' && !host.endsWith('.local')
}

function sendPayload(payload: TrackPayload) {
  if (!isProductionHost()) return
  const body = JSON.stringify(payload)
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' })
      const ok = navigator.sendBeacon('/api/track', blob)
      if (ok) return
    }
    void fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {})
  } catch {
    // 静默容错，绝不影响主流程
  }
}

export function trackEvent(
  event: AnalyticsEventName,
  meta?: Record<string, string | number | boolean>,
  oncePerSessionKey?: string,
) {
  if (oncePerSessionKey) {
    if (sessionSent.has(oncePerSessionKey)) return
    sessionSent.add(oncePerSessionKey)
  }

  const now = Date.now()
  const payload: TrackPayload = {
    uid: getOrCreateUid(),
    event,
    ts: now,
    day: formatLocalDay(now),
    firstDay: getOrCreateFirstDay(now),
    device: typeof window !== 'undefined' && window.innerWidth <= 768 ? 'mobile' : 'desktop',
    meta,
  }
  sendPayload(payload)
}

export function trackVisit() {
  trackEvent('visit', undefined, 'visit')
}

export function trackStartEdit(source: 'paper' | 'input' | 'material' | 'draft') {
  const now = Date.now()
  try {
    if (!localStorage.getItem(EDIT_START_KEY)) {
      localStorage.setItem(EDIT_START_KEY, String(now))
    }
  } catch {
    // 忽略存储限制
  }
  trackEvent('start_edit', { source }, 'start_edit')
}

export function trackCopybookGenerated(pages: number, chars: number) {
  if (chars <= 0) return
  trackEvent('copybook_generated', { pages, chars }, 'copybook_generated')
}

export function trackMaterialUsed(mode: 'replace' | 'append' | 'new', category: string) {
  trackStartEdit('material')
  trackEvent('material_used', { mode, category })
}

export function trackExportSuccess(format: 'pdf' | 'print' | 'jpg' | 'png', pages: number) {
  const now = Date.now()
  let firstDurationSec: number | undefined
  try {
    if (!localStorage.getItem(FIRST_EXPORT_DONE_KEY)) {
      const startRaw = localStorage.getItem(EDIT_START_KEY)
      if (startRaw) {
        const diffSec = Math.round((now - Number(startRaw)) / 1000)
        // 过滤异常挂机时长（超过 2 小时不计入首次导出耗时）
        if (diffSec >= 0 && diffSec <= 7200) {
          firstDurationSec = diffSec
        }
      }
      localStorage.setItem(FIRST_EXPORT_DONE_KEY, '1')
    }
  } catch {
    // 忽略存储限制
  }

  const meta: Record<string, string | number | boolean> = { format, pages }
  if (firstDurationSec !== undefined) {
    meta.firstDurationSec = firstDurationSec
  }
  trackEvent('export_success', meta)
}
