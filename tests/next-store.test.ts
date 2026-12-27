// The way to the database when it has no place left, and when the host puts the site to sleep. Everything is made up.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { local } from '../scripts/local.js'
import { awake } from '../server/later.js'
import { makeApp } from '../server/http.js'
import { DB, sitePool, type Pool } from '../server/store.js'
import { fill } from './next-site.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const ORIGIN = 'https://atelier.example'
const HOST = Symbol.for('@vercel/request-context')
const all = globalThis as unknown as Record<symbol, unknown>
let env: Awaited<ReturnType<typeof local>>
let url = ''
const open: Pool[] = []

before(async () => {
  env = await local(55801)
  await fill(env.db)
  await env.db.pool.query(`create role visitor login bypassrls password 'made-up'`)
  for (const schema of ['atelier', 'atelier_next', 'atelier_desk', 'atelier_archive'])
    await env.db.pool.query(
      `grant usage on schema ${schema} to visitor; grant all on all tables in schema ${schema} to visitor`,
    )
  const at = new URL(env.url)
  at.username = 'visitor'
  at.password = 'made-up'
  url = at.href
  // One connection for each copy of the site, as in public.
  process.env.VERCEL = '1'
})
after(async () => {
  delete process.env.VERCEL
  delete all[HOST]
  for (const one of open) await one.end()
  await env.stop()
})
/** How many may be connected. One more is refused with the same code as when the database is full, and whoever is
 *  connected stays. */
const places = (n: number) => env.db.pool.query(`alter role visitor connection limit ${n}`)
const site = () => {
  const pool = sitePool(url)
  open.push(pool)
  return pool
}
const taken = async () =>
  (await env.db.pool.query(`select 1 from pg_stat_activity where usename='visitor'`)).rowCount
/** As when the host puts it to sleep: no clock goes on, and nothing that arrives is heard. */
const asleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
const pid = async (pool: Pool) => (await pool.query('select pg_backend_pid() as pid')).rows[0].pid as number

test('whoever comes while every place is taken waits for one', async () => {
  await places(0)
  const app = makeApp(new DB(site()), ORIGIN)
  const asked = ['index.json', 'updates.json', 'index.json'].map(
    async (page) => (await app.request(`${ORIGIN}/api/next/${page}`)).status,
  )
  eq(await Promise.race([Promise.any(asked), sleep(1000, 'waiting')]), 'waiting')
  await places(1)
  eq(await Promise.all(asked), [200, 200, 200])
})
test('only one of them looks for it, and another trouble is said at once', async (t) => {
  await places(0)
  const pool = site()
  const tried = t.mock.method(pg.Client.prototype, 'connect')
  const asked = [pid(pool), pid(pool), pid(pool), pid(pool)]
  await sleep(1000)
  // After about 0, 100, 300 and 700 milliseconds, give or take a half of each wait. Four of them would be 12 at least.
  const { length } = tried.mock.calls
  assert.ok(length > 1 && length < 8, String(length))
  await places(-1)
  eq(new Set(await Promise.all(asked)).size, 1)
  const wrong = new URL(url)
  wrong.password = 'wrong'
  const began = Date.now()
  const no = sitePool(wrong.href)
  open.push(no)
  await assert.rejects(no.query('select 1'), { code: '28P01' })
  assert.ok(Date.now() - began < 1000)
})
test('the database hangs up on whoever sleeps, and the first question afterwards does not notice', async () => {
  const pool = site()
  const { rows } = await pool.query(
    `select name, setting from pg_settings where name like 'idle%session_timeout' order by name`,
  )
  eq(rows, [
    { name: 'idle_in_transaction_session_timeout', setting: '60000' },
    { name: 'idle_session_timeout', setting: '5000' },
  ])
  const one = await pid(pool)
  asleep(6000)
  // Both are asked before the site hears that its connection is gone.
  const [two, three] = await Promise.all([pid(pool), pid(pool)])
  assert.notEqual(one, two)
  eq(two, three)
  // And it waits for the new one as it did for the first.
  await pool.rest()
  eq([pool.totalCount, await taken()], [0, 0])
})
test('also when there is no place left just then', async () => {
  const pool = site()
  const one = await pid(pool)
  await places(0)
  asleep(6000)
  const asked = [pid(pool), pid(pool)]
  eq(await Promise.race([Promise.any(asked), sleep(1000, 'waiting')]), 'waiting')
  await places(-1)
  const [two, three] = await Promise.all(asked)
  assert.notEqual(one, two)
  eq(two, three)
})
test('one that breaks in the middle of something ends only that', async () => {
  const pool = site()
  const db = new DB(pool)
  await assert.rejects(
    db.work(async (sql) => {
      const { pid } = (await sql.query('select pg_backend_pid() as pid')).rows[0]
      await env.db.pool.query('select pg_terminate_backend($1)', [pid])
      await sleep(200)
      await sql.query('select 1')
    }),
  )
  assert.ok(await pid(pool))
})
test('the host keeps it awake until its place is free again', async () => {
  while (await taken()) await sleep(50)
  const told: Promise<unknown>[] = []
  all[HOST] = { get: () => ({ waitUntil: (going: Promise<unknown>) => void told.push(going) }) }
  Object.assign(process.env, { DATABASE_URL: url, PUBLIC_ORIGIN: ORIGIN })
  const { default: site } = (await import('../api/index.js')) as {
    default: { fetch(req: Request): Promise<Response> }
  }
  const ask = async (page: string) =>
    (await site.fetch(new Request(`${ORIGIN}/api/index?__route=api/next/${page}`))).status
  eq([await ask('index.json'), told.length, await taken()], [200, 1, 1])
  // The next question of the same page has the same connection.
  await sleep(200)
  eq([await ask('updates.json'), told.length, await taken()], [200, 2, 1])
  const began = Date.now()
  await Promise.all(told)
  assert.ok(Date.now() - began < 1100)
  await sleep(50)
  eq(await taken(), 0)
  // Also after something that goes on when the answer is out: it may have asked the database last.
  let rested = 0
  const { later } = awake(async () => void rested++)
  later(async () => {
    await sleep(20)
    eq(rested, 0)
  })
  await told.at(-1)
  eq(rested, 1)
})
