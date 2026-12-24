// The site on this computer, with what is in its database: npm run dev. A new database has nothing to show
// yet, see "npm run demo" for a made-up one. "npm run dev -- old" shows the site that was closed instead, its
// pages and its interface, for whoever has to look something up in its code.
import { createServer } from 'vite'
import { makeApp } from '../server/http.js'
import { oldRoutes } from '../server/old.js'
import { PORT, local } from './local.js'
import { people, seed, users } from './fixtures.js'
import { SERVER, routes } from './routes.js'

const port = Number(process.env.PORT || 5173)
const old = process.argv.includes('old')
if (old) process.env.OLD = '1' // for vite.config.ts
const { db } = await local(PORT, true)
await db.tx(true, seed)
await db.tx(true, people)
const app = makeApp(db, `http://127.0.0.1:${port}`, users, undefined, old ? oldRoutes : undefined)
const server = await createServer({ server: { ...SERVER, port }, plugins: [routes(app.fetch, old)] })
await server.listen()
server.printUrls()
