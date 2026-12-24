import { makeApp } from '../server/http.js'
import { DB, pool } from '../server/store.js'

let app: ReturnType<typeof makeApp> | undefined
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
    app ??= makeApp(new DB(pool(process.env.DATABASE_URL)), origin)
    const url = new URL(req.url)
    const path = url.searchParams.get('__route')
    if (path) {
      url.searchParams.delete('__route')
      url.pathname = '/' + path
      return app.fetch(new Request(url, req))
    }
    return app.fetch(req)
  },
}
