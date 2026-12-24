// The built site the way Vercel serves it: the redirects of vercel.json, its headers, the files, and then
// its rewrites. For the tests in real browsers, where the dev server would hide mistakes in that file.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { getRequestListener } from '@hono/node-server'

type Rule = { source: string; destination: string; permanent?: boolean }
type Config = {
  redirects: Rule[]
  rewrites: Rule[]
  headers: { source: string; headers: { key: string; value: string }[] }[]
}
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as Config

/** As much of its patterns as the file uses, written the way @vercel/routing-utils turns them into regular
 *  expressions. A path of :path* has no empty piece, so /next/:path* would not take /next/. */
const pattern = (source: string) =>
  new RegExp(`^${source.replaceAll('/:path*', '(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?')}$`)
export function match(rules: Rule[], path: string) {
  for (const { source, destination, permanent } of rules) {
    const found = pattern(source).exec(path)
    if (found) return { to: destination.replace(':path*', found[1] ?? ''), permanent }
  }
}
export const { redirects, rewrites } = config

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}
type App = { fetch: (req: Request) => Response | Promise<Response> }
/** `folder`: where the build is. */
export async function serve(app: App, port: number, folder = 'dist') {
  if (!existsSync(join(folder, 'index.html'))) throw Error('Nothing is built yet: npm run build')
  const listener = getRequestListener(app.fetch, { overrideGlobalObjects: false })
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost')
    const leads = match(redirects, url.pathname)
    if (leads) {
      const location = leads.to + url.search
      return void res.writeHead(leads.permanent ? 308 : 307, { location }).end()
    }
    for (const rule of config.headers)
      if (pattern(rule.source).test(url.pathname))
        for (const { key, value } of rule.headers) res.setHeader(key, value)
    const file = (path: string) => {
      const at = join(folder, path)
      if (path.includes('..') || !existsSync(at) || !statSync(at).isFile()) return false
      res.writeHead(200, { 'content-type': TYPES[extname(at)] ?? 'application/octet-stream' })
      res.end(readFileSync(at))
      return true
    }
    if (file(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname))) return
    const { pathname, searchParams } = new URL(match(rewrites, url.pathname)?.to ?? '/404', url)
    if (pathname !== '/api') return void (file(pathname) || res.writeHead(404).end())
    req.url = '/' + searchParams.get('__route') + url.search
    void listener(req, res)
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  return {
    async close() {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
}
