// Only to see on a preview what the host does when the database stays silent. Never for main.
import net from 'node:net'
import { makeApp } from '../server/http.js'
import { awake } from '../server/later.js'
import { DB, LAST, sitePool } from '../server/store.js'

function start(url: string, origin: string) {
  const pool = sitePool(url)
  const { later, answered } = awake(() => pool.rest())
  return { app: makeApp(new DB(pool), origin, undefined, undefined, undefined, later), answered }
}
type Site = ReturnType<typeof start>
let site: Site | undefined
/** The same site with a database that takes whoever calls and never says a word. */
let silent: Promise<Site> | undefined
const mute = (origin: string) =>
  (silent ??= new Promise<Site>((done) => {
    const door = net.createServer((who) => void who.on('error', () => {}))
    door.listen(0, '127.0.0.1', () =>
      done(start(`postgres://x:x@127.0.0.1:${(door.address() as net.AddressInfo).port}/x`, origin)),
    )
  }))
export default {
  async fetch(req: Request) {
    const origin = (
      process.env.PUBLIC_ORIGIN ||
      `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL}`
    )
      .trim()
      .replace(/\/$/, '')
    const url = new URL(req.url)
    const path = url.searchParams.get('__route')
    if (path) {
      url.searchParams.delete('__route')
      url.pathname = '/' + path
      req = new Request(url, req)
    }
    const stuck = req.headers.has('x-stuck')
    // Without a database here: an answer with the same headers, and the time it was made.
    if (!stuck && (!process.env.DATABASE_URL || url.pathname.startsWith('/api/next/try-'))) {
      const own = url.pathname.startsWith('/api/next/try-me')
      return Response.json(
        { made: new Date().toISOString(), database: !!process.env.DATABASE_URL },
        {
          headers: { 'Cache-Control': own ? 'private, no-store' : `public, max-age=0, s-maxage=30, ${LAST}` },
        },
      )
    }
    // `try-` is no address of the site. Silent, it has to fail like one that is.
    if (url.pathname.startsWith('/api/next/try-')) {
      url.pathname = '/api/next/updates.json'
      req = new Request(url, req)
    }
    const { app, answered } = stuck ? await mute(origin) : (site ??= start(process.env.DATABASE_URL!, origin))
    try {
      return await app.fetch(req)
    } finally {
      answered()
    }
  },
}
