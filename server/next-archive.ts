// What the old site held, read only: files that were made out of its tables before its code went (the tag
// old-site still has what made them). The site only hands them out. As long as they are not there, or the table for them is not, it says so.
import { gunzipSync } from 'node:zlib'
import type { Hono } from 'hono'
import type { Archive } from '../next/api.js'
import { check } from './core.js'
import { LAST, type DB } from './store.js'

export function archiveRoutes(app: Hono, db: DB, origin: string) {
  const rows = async <T>(sql: string, values: unknown[] = []) => {
    try {
      return (await db.pool.query(sql, values)).rows as T[]
    } catch (e) {
      if (/^(42P01|3F000)$/.test((e as { code?: string }).code ?? '')) return []
      throw e
    }
  }
  const text = (body: Buffer) => gunzipSync(body).toString()

  app.get('/api/next/archive/index.json', async (c) => {
    const files = new Map(
      (
        await rows<{ name: string; sha: string; bytes: number; body: Buffer | null }>(
          `select name,left(sha,12) as sha,octet_length(body) as bytes,
             case when name='index.json' then body end as body from atelier_archive.files`,
        )
      ).map((f) => [f.name, f]),
    )
    const found = files.get('index.json')?.body
    check(found, 'NOT_READY', 503, { say: '归档还没放上来，过一阵再来。' })
    const index = JSON.parse(text(found)) as Archive
    // An address holds what is inside, so whatever it leads to can be kept for good.
    const url = (name: string) => `${origin}/api/next/archive/${files.get(name)!.sha}/${name}`
    c.header('Cache-Control', `public, max-age=0, s-maxage=300, ${LAST}`)
    return c.json({
      ...index,
      ids: url(index.ids),
      chapters: index.chapters.map((x) => ({
        ...x,
        tas: { url: url(x.tas.url), bytes: files.get(x.tas.url)!.bytes },
        parts: x.parts.map((p) => ({ ...p, url: url(p.url) })),
      })),
    } satisfies Archive)
  })
  app.get('/api/next/archive/:sha{[0-9a-f]{12}}/:name{[a-z0-9-]+\\.(?:json|zip)}', async (c) => {
    const { sha, name } = c.req.param()
    const [found] = await rows<{ body: Buffer }>(
      'select body from atelier_archive.files where name=$1 and left(sha,12)=$2',
      [name, sha],
    )
    check(found, 'NOT_FOUND', 404)
    c.header('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable')
    if (name.endsWith('.json')) {
      c.header('Content-Type', 'application/json; charset=utf-8')
      return c.body(text(found.body))
    }
    c.header('Content-Type', 'application/zip')
    c.header('Content-Disposition', `attachment; filename="atelier-archive-${name}"`)
    return c.body(new Uint8Array(found.body))
  })
}
