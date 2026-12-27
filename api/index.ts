import { makeApp } from '../server/http.js'
import { awake } from '../server/later.js'
import { DB, sitePool } from '../server/store.js'

function start(url: string, origin: string) {
  const pool = sitePool(url)
  const { later, answered } = awake(() => pool.rest())
  return { app: makeApp(new DB(pool), origin, undefined, undefined, undefined, later), answered }
}
let site: ReturnType<typeof start> | undefined
export default {
  async fetch(req: Request) {
    const origin = (
      process.env.PUBLIC_ORIGIN ||
      `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL}`
    )
      .trim()
      .replace(/\/$/, '')
    if (!process.env.DATABASE_URL)
      return Response.json({ error: { code: 'DATABASE_NOT_CONFIGURED' } }, { status: 503 })
    const { app, answered } = (site ??= start(process.env.DATABASE_URL, origin))
    const url = new URL(req.url)
    const path = url.searchParams.get('__route')
    if (path) {
      url.searchParams.delete('__route')
      url.pathname = '/' + path
      req = new Request(url, req)
    }
    try {
      return await app.fetch(req)
    } finally {
      answered()
    }
  },
}
