// A made-up site to click through: npm run demo. Its database is new every time.
import { createServer } from 'vite'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { SERVER, routes } from '../scripts/routes.js'
import { makeApp } from '../server/http.js'
import { fill } from './next-site.js'

const port = Number(process.env.PORT || 5173)
const env = await local(55699)
const { repo } = await fill(env.db)
const app = makeApp(env.db, `http://127.0.0.1:${port}`, users, repo.fetch)
const server = await createServer({ server: { ...SERVER, port }, plugins: [routes(app.fetch)] })
await server.listen()
server.printUrls()
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => void env.stop().finally(() => process.exit(0)))
