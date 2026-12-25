// The site on this computer, with what is in its database: npm run dev. A new database has nothing to show
// yet, see "npm run demo" for a made-up one.
import { createServer } from 'vite'
import { makeApp } from '../server/http.js'
import { PORT, local } from './local.js'
import { people, users } from './fixtures.js'
import { SERVER, routes } from './routes.js'

const port = Number(process.env.PORT || 5173)
const { db } = await local(PORT, true)
await people(db)
const app = makeApp(db, `http://127.0.0.1:${port}`, users)
const server = await createServer({ server: { ...SERVER, port }, plugins: [routes(app.fetch)] })
await server.listen()
server.printUrls()
