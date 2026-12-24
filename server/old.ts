// The interface of the old site: /api/v1, and what told programs how to use it. The public site has closed
// it, there every address under /api/v1 answers 410 (see http.ts). The code stays as long as its tables do,
// with its tests, and on this computer "npm run dev -- old" shows the old site as it was.
import type { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { byteLength, check, hash } from './core.js'
import { join, meta, openapi } from './docs.js'
import { admin, write } from './domain.js'
import { intake } from './intake.js'
import { FileResult, read } from './read.js'
import { authenticate, markSignedIn, requestBody, source } from './session.js'
import { stats, type DB } from './store.js'

/** Handed to makeApp by whoever wants it. The public entry, api/index.ts, does not even load it. */
export function oldRoutes(app: Hono, db: DB, origin: string, devUsers: string[]) {
  app.get('/join.txt', (c) => c.text(join(origin, false, true)))
  app.get('/join.zh.txt', (c) => c.text(join(origin, true, true)))
  app.get('/openapi.json', (c) => c.json(openapi(origin)))
  app.get('/api/v1/meta', (c) =>
    c.json({ ...meta(origin, true), dev_users: devUsers, request_id: c.res.headers.get('X-Request-ID') }),
  )
  app.all('/api/v1/*', async (c) => {
    const req = c.req,
      path = req.path.slice(8),
      q = new URL(req.url).searchParams,
      method = req.method
    const request_id = c.res.headers.get('X-Request-ID')!
    const ip = source(c)
    const preview = ['admin/preview', 'candidates/preview', 'admin/import/preview'].includes(path),
      isGet = method === 'GET'
    const data = isGet ? null : await requestBody(c, path.startsWith('admin/') ? 3200000 : 131072)
    if (!isGet) check(data && typeof data === 'object' && !Array.isArray(data))
    let readerId: string | undefined
    if (isGet) {
      const kind = path.endsWith('/context') ? 'context' : path.endsWith('.tas') ? 'download' : 'read'
      if (kind !== 'read') await db.quota(ip, kind, 30)
    }
    if (
      isGet &&
      !req.header('authorization') &&
      !getCookie(c, 'atelier') &&
      !path.endsWith('.tas') &&
      !path.endsWith('/context')
    )
      await db.quota(ip, 'read', 120)
    const result = await db.tx(!isGet && path !== 'admin/import/preview', async (d, sql) => {
      const a = authenticate(d, c)
      readerId = a?.user.id
      if (isGet) {
        if (path === 'admin/stats') {
          check(admin(a), 'SCOPE_DENIED', 403)
          return { status: 200, body: await stats(sql) }
        }
        return { status: 200, body: read(d, a, path, q, origin, request_id) }
      }
      check(a, 'AUTH_REQUIRED', 401)
      const bulk = method === 'POST' && (path === 'admin/import' || path === 'admin/import/preview')
      if (bulk) check(admin(a), 'SCOPE_DENIED', 403)
      const key = req.header('Idempotency-Key')
      const id = hash(JSON.stringify([a.agent?.id || a.user.id, method, path, key])),
        digest = hash(JSON.stringify([q.toString(), data]))
      if (!preview) {
        check(key && key.length <= 160, 'IDEMPOTENCY_REQUIRED', 400)
        const prior = (
          await sql.query('select digest,reply from atelier.requests where id=$1 and expires>now()', [id])
        ).rows[0]
        if (prior) {
          check(prior.digest === digest, 'IDEMPOTENCY_CONFLICT', 409)
          return prior.reply
        }
        if (!admin(a) && !path.startsWith('moderation') && method !== 'DELETE')
          check((await stats(sql)).percent < 95, 'CAPACITY_LIMIT', 503)
      }
      if (bulk && !preview) check((await stats(sql)).percent < 85, 'CAPACITY_LIMIT', 503)
      const reply = bulk
        ? { status: 200, body: intake(d, a, data, preview) }
        : write(d, a, path, method, data, q, req.header('if-match') || null, origin)
      const bucket = preview
        ? 'preview'
        : path === 'candidates'
          ? 'candidate'
          : path.includes('reviews')
            ? 'review'
            : path.endsWith('/attempts') || path.endsWith('/evidence')
              ? 'attempt'
              : path === 'flags' || path === 'appeals'
                ? 'flag'
                : 'reply'
      const limits = {
        preview: 20,
        candidate: a.user.admitted ? 30 : 5,
        review: 60,
        attempt: 30,
        flag: 10,
        reply: 60,
      }
      if (!admin(a) && !reply.body?.deduplicated)
        await db.quota(a.user.id, bucket, limits[bucket], preview ? 60 : 86400, 1, sql)
      if (!preview) {
        const { secret, ...fields } = reply.body
        const safe = fields.kind ? { id: fields.id, rev: fields.rev } : fields
        await sql.query(
          `insert into atelier.requests(id,digest,reply) values ($1,$2,$3)
          on conflict(id) do update set digest=$2,reply=$3,expires=now()+interval '24 hours'`,
          [id, digest, { status: reply.status, body: safe }],
        )
      }
      return reply
    })
    if (
      isGet &&
      (req.header('authorization') || getCookie(c, 'atelier')) &&
      !path.endsWith('.tas') &&
      !path.endsWith('/context')
    )
      await db.quota(readerId ? 'user:' + readerId : ip, 'read', readerId ? 300 : 120)
    // Sessions issued before the marker existed get it with their next reply.
    if (readerId && !req.header('authorization') && !getCookie(c, 'atelier_signed')) markSignedIn(c)
    const body = result.body
    if (result.status === 204) return c.body(null, 204)
    if (body instanceof FileResult) {
      const etag = `"${body.digest}"`
      c.header('ETag', etag)
      c.header('X-SHA256', body.digest)
      c.header('X-Result-SHA256', body.resultHash)
      c.header('X-Baseline-SHA256', body.baseHash)
      c.header(
        'Content-Type',
        body.name.endsWith('.tas') ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      )
      c.header('Content-Disposition', `attachment; filename="${body.name}"`)
      if (!readerId) c.header('Cache-Control', 'private, no-cache, must-revalidate')
      if (req.header('if-none-match') === etag) return c.body(null, 304)
      await db.quota(ip, 'transfer', +(process.env.DAILY_BYTES || 1073741824), 86400, byteLength(body.body))
      return c.body(body.body)
    }
    return c.json({ ...body, request_id }, result.status)
  })
}
