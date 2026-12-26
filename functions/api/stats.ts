interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  run(): Promise<unknown>
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
}

interface D1Database {
  prepare(query: string): D1PreparedStatement
}

interface Env {
  DB?: D1Database
  STATS_SECRET?: string
}

function pct(num: number, den: number): string {
  if (!den) return '0.0%'
  return `${((num / den) * 100).toFixed(1)}%`
}

function formatSeconds(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '暂无数据'
  if (sec < 60) return `${Math.round(sec)} 秒`
  const m = Math.floor(sec / 60)
  const s = Math.round(sec % 60)
  return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分`
}

export async function onRequestGet(context: { request: Request; env: Env }) {
  const url = new URL(context.request.url)
  const secret = context.env.STATS_SECRET
  const providedKey = url.searchParams.get('key') || context.request.headers.get('x-stats-key')

  if (!secret) {
    return new Response(
      '请在 Cloudflare Pages 环境变量中设置 STATS_SECRET（查看看板的访问密码）后重试。',
      { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
    )
  }

  if (providedKey !== secret) {
    return new Response('Unauthorized: 请在链接后附上正确的 ?key=访问密码', {
      status: 401,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  const db = context.env.DB
  if (!db) {
    return new Response('尚未绑定 Cloudflare D1 数据库（变量名请设为 DB）。', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }

  try {
    await db
      .prepare(
        'CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, event TEXT NOT NULL, ts INTEGER NOT NULL, day TEXT NOT NULL, first_day TEXT NOT NULL, device TEXT NOT NULL, meta TEXT)',
      )
      .run()

    const daysParam = Number(url.searchParams.get('days') || 30)
    const days =
      Number.isFinite(daysParam) && daysParam > 0 && daysParam <= 365 ? Math.floor(daysParam) : 30
    const sinceTs = Date.now() - days * 86400 * 1000
    const todayBeijing = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)

  const uvRow = await db
    .prepare('SELECT COUNT(DISTINCT uid) AS c FROM events WHERE event = ? AND ts >= ?')
    .bind('visit', sinceTs)
    .first<{ c: number }>()
  const editRow = await db
    .prepare('SELECT COUNT(DISTINCT uid) AS c FROM events WHERE event = ? AND ts >= ?')
    .bind('start_edit', sinceTs)
    .first<{ c: number }>()
  const genRow = await db
    .prepare('SELECT COUNT(DISTINCT uid) AS c FROM events WHERE event = ? AND ts >= ?')
    .bind('copybook_generated', sinceTs)
    .first<{ c: number }>()
  const matRow = await db
    .prepare('SELECT COUNT(DISTINCT uid) AS c FROM events WHERE event = ? AND ts >= ?')
    .bind('material_used', sinceTs)
    .first<{ c: number }>()
  const pdfExportRow = await db
    .prepare(
      `SELECT COUNT(DISTINCT uid) AS c FROM events
       WHERE event = 'export_success' AND ts >= ?
       AND (json_extract(meta, '$.format') IN ('pdf', 'print'))`,
    )
    .bind(sinceTs)
    .first<{ c: number }>()
  const allExportRow = await db
    .prepare('SELECT COUNT(DISTINCT uid) AS c FROM events WHERE event = ? AND ts >= ?')
    .bind('export_success', sinceTs)
    .first<{ c: number }>()

  // 首次导出耗时（秒）
  const durRows = await db
    .prepare(
      `SELECT CAST(json_extract(meta, '$.firstDurationSec') AS REAL) AS sec
       FROM events
       WHERE event = 'export_success' AND ts >= ?
       AND json_extract(meta, '$.firstDurationSec') IS NOT NULL
       ORDER BY sec ASC`,
    )
    .bind(sinceTs)
    .all<{ sec: number }>()
  const secs = (durRows.results || []).map((r) => r.sec).filter((n) => Number.isFinite(n))
  const medianSec = secs.length ? secs[Math.floor(secs.length / 2)] : null
  const avgSec = secs.length ? secs.reduce((a, b) => a + b, 0) / secs.length : null

  // 7日复用率：首次访问至今至少满 1 天，且在首次访问后 1~7 天内再次访问的用户占比
  const retentionRow = await db
    .prepare(
      `WITH user_days AS (
         SELECT uid, MIN(first_day) AS first_day
         FROM events
         WHERE event = 'visit'
         GROUP BY uid
       ),
       returned AS (
         SELECT DISTINCT e.uid
         FROM events e
         JOIN user_days u ON e.uid = u.uid
         WHERE e.event = 'visit'
           AND julianday(e.day) - julianday(u.first_day) >= 1
           AND julianday(e.day) - julianday(u.first_day) <= 7
       )
       SELECT
         (SELECT COUNT(*) FROM user_days WHERE julianday(?) - julianday(first_day) >= 1) AS eligible,
         (SELECT COUNT(*) FROM returned) AS retained`,
    )
    .bind(todayBeijing)
    .first<{ eligible: number; retained: number }>()

  // 近 14 天每日趋势
  const dailyRows = await db
    .prepare(
      `SELECT
         day,
         COUNT(DISTINCT CASE WHEN event = 'visit' THEN uid END) AS uv,
         COUNT(DISTINCT CASE WHEN event = 'start_edit' THEN uid END) AS editors,
         COUNT(DISTINCT CASE WHEN event = 'export_success' THEN uid END) AS exporters
       FROM events
       GROUP BY day
       ORDER BY day DESC
       LIMIT 14`,
    )
    .all<{ day: string; uv: number; editors: number; exporters: number }>()

  const uv = uvRow?.c ?? 0
  const editors = editRow?.c ?? 0
  const generated = genRow?.c ?? 0
  const materialUsers = matRow?.c ?? 0
  const pdfExporters = pdfExportRow?.c ?? 0
  const allExporters = allExportRow?.c ?? 0
  const eligible7d = retentionRow?.eligible ?? 0
  const retained7d = retentionRow?.retained ?? 0

  const data = {
    rangeDays: days,
    metrics: {
      visitUsers: uv,
      startEditUsers: editors,
      startEditRate: pct(editors, uv),
      generatedUsers: generated,
      copybookGenRate: pct(generated, editors),
      pdfExportUsers: pdfExporters,
      pdfExportRate: pct(pdfExporters, editors),
      allExportUsers: allExporters,
      allExportRate: pct(allExporters, editors),
      materialUsers,
      materialUseRate: pct(materialUsers, editors),
      firstExportMedianSec: medianSec,
      firstExportAvgSec: avgSec ? Math.round(avgSec) : null,
      retention7dEligible: eligible7d,
      retention7dRetained: retained7d,
      retention7dRate: pct(retained7d, eligible7d),
    },
    daily: dailyRows.results || [],
  }

  if (url.searchParams.get('format') === 'json') {
    return new Response(JSON.stringify(data, null, 2), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    })
  }

  const dailyTr = (dailyRows.results || [])
    .map(
      (r) =>
        `<tr><td>${r.day}</td><td>${r.uv}</td><td>${r.editors}</td><td>${r.exporters}</td></tr>`,
    )
    .join('')

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>长风贴 · 产品数据看板</title>
  <style>
    body { margin: 0; padding: 28px 20px 48px; background: #f3f1ec; color: #1b1b19; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
    .wrap { max-width: 920px; margin: 0 auto; }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .sub { margin: 0 0 22px; font-size: 13px; color: #6c6a64; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; margin-bottom: 24px; }
    .card { background: #fff; border: 1px solid rgba(27,27,25,.09); border-radius: 14px; padding: 16px 18px; }
    .label { font-size: 12px; color: #6c6a64; margin-bottom: 6px; }
    .val { font-size: 26px; font-weight: 700; color: #18181b; font-variant-numeric: tabular-nums; }
    .hint { margin-top: 6px; font-size: 11px; color: #8c8a83; }
    table { width: 100%; border-collapse: collapse; background: #fff; border-radius: 14px; overflow: hidden; border: 1px solid rgba(27,27,25,.09); font-size: 13px; }
    th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid rgba(27,27,25,.07); }
    th { background: #faf9f6; color: #6c6a64; font-weight: 500; }
    tr:last-child td { border-bottom: 0; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>长风贴 · 产品指标看板</h1>
    <p class="sub">统计周期：近 ${days} 天（可通过 <code>&amp;days=7</code> 或 <code>&amp;format=json</code> 切换）</p>
    <div class="grid">
      <div class="card"><div class="label">访问用户数 (UV)</div><div class="val">${uv}</div><div class="hint">独立访问人数</div></div>
      <div class="card"><div class="label">开始使用率</div><div class="val">${data.metrics.startEditRate}</div><div class="hint">${editors} / ${uv} 开始编辑</div></div>
      <div class="card"><div class="label">字帖生成率</div><div class="val">${data.metrics.copybookGenRate}</div><div class="hint">${generated} / ${editors} 成功生成</div></div>
      <div class="card"><div class="label">PDF 导出率</div><div class="val">${data.metrics.pdfExportRate}</div><div class="hint">${pdfExporters} / ${editors}（含图片 ${data.metrics.allExportRate}）</div></div>
      <div class="card"><div class="label">素材库使用率</div><div class="val">${data.metrics.materialUseRate}</div><div class="hint">${materialUsers} / ${editors} 使用「拾萃」</div></div>
      <div class="card"><div class="label">首次导出耗时（中位）</div><div class="val">${formatSeconds(medianSec)}</div><div class="hint">均值 ${formatSeconds(avgSec)}（样本 ${secs.length} 人）</div></div>
      <div class="card"><div class="label">7 日复用率</div><div class="val">${data.metrics.retention7dRate}</div><div class="hint">${retained7d} / ${eligible7d} 7天内回访</div></div>
    </div>
    <table>
      <thead><tr><th>日期</th><th>访问 UV</th><th>开始编辑人数</th><th>成功导出人数</th></tr></thead>
      <tbody>${dailyTr || '<tr><td colspan="4" style="text-align:center;color:#8c8a83;">暂无事件记录</td></tr>'}</tbody>
    </table>
  </div>
</body>
</html>`

    return new Response(html, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return new Response(`统计查询异常：${msg}`, {
      status: 500,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}
