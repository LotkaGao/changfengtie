interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  run(): Promise<unknown>
}

interface D1Database {
  prepare(query: string): D1PreparedStatement
  exec(query: string): Promise<unknown>
}

interface Env {
  DB?: D1Database
}

const ALLOWED_EVENTS = new Set([
  'visit',
  'start_edit',
  'copybook_generated',
  'material_used',
  'export_success',
  'draft_saved',
])

let tableReady = false

async function ensureTable(db: D1Database) {
  if (tableReady) return
  await db.exec(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uid TEXT NOT NULL,
      event TEXT NOT NULL,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      first_day TEXT NOT NULL,
      device TEXT NOT NULL,
      meta TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_events_day ON events(day);
    CREATE INDEX IF NOT EXISTS idx_events_event_uid ON events(event, uid);
    CREATE INDEX IF NOT EXISTS idx_events_uid_day ON events(uid, day);
  `)
  tableReady = true
}

export async function onRequestPost(context: { request: Request; env: Env }) {
  const db = context.env.DB
  if (!db) {
    // 尚未绑定 Cloudflare D1 数据库时静默返回 204，不影响前端运行
    return new Response(null, { status: 204 })
  }

  try {
    const body = (await context.request.json()) as {
      uid?: unknown
      event?: unknown
      ts?: unknown
      day?: unknown
      firstDay?: unknown
      device?: unknown
      meta?: unknown
    }

    const uid = typeof body.uid === 'string' ? body.uid.slice(0, 64) : ''
    const event = typeof body.event === 'string' ? body.event : ''
    const ts = typeof body.ts === 'number' && Number.isFinite(body.ts) ? Math.floor(body.ts) : Date.now()
    const day =
      typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day)
        ? body.day
        : new Date(ts).toISOString().slice(0, 10)
    const firstDay =
      typeof body.firstDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.firstDay)
        ? body.firstDay
        : day
    const device = body.device === 'mobile' ? 'mobile' : 'desktop'
    const meta =
      body.meta && typeof body.meta === 'object'
        ? JSON.stringify(body.meta).slice(0, 500)
        : null

    if (!uid || !ALLOWED_EVENTS.has(event)) {
      return new Response('Bad Request', { status: 400 })
    }

    await ensureTable(db)
    await db
      .prepare(
        'INSERT INTO events (uid, event, ts, day, first_day, device, meta) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(uid, event, ts, day, firstDay, device, meta)
      .run()

    return new Response(null, { status: 204 })
  } catch {
    return new Response(null, { status: 204 })
  }
}
