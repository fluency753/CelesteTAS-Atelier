// What vercel.json does with addresses in public, for the dev server.
import { getRequestListener } from '@hono/node-server'
import type { Plugin, ServerOptions } from 'vite'

export const SERVER: ServerOptions = {
  host: '127.0.0.1',
  strictPort: true,
  fs: { deny: ['**/.env*', '**/.git/**', '**/.local/**', '**/*.pem', '**/*.key'] },
  watch: { ignored: ['**/.local/**'] },
}
/** `old`: every page is one of the old site. */
export function routes(fetch: (req: Request) => Response | Promise<Response>, old = false): Plugin {
  const listener = getRequestListener(fetch, { overrideGlobalObjects: false })
  return {
    name: 'atelier-routes',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '/').split(/[?#]/)[0]
        if (/^\/(api\/|join(\.zh)?\.txt$|openapi\.json$)/.test(path)) return void listener(req, res)
        // The files of the site lie under /next/ here, and their names have a dot.
        const page = !/\.\w+$/.test(path) && !!req.headers.accept?.includes('text/html')
        if (page && old) req.url = '/old.html'
        else if (page && /^\/next(\/|$)/.test(path)) return void res.writeHead(308, { location: '/' }).end()
        next()
      })
    },
  }
}
