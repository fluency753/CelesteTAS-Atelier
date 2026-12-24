import { test } from 'node:test'
import assert from 'node:assert/strict'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Pool } from 'pg'
import type { Archive } from '../next/api.js'
import { split } from '../next/core.js'
import { seed, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused, build } from '../scripts/next-build.js'
import { asAccount, move } from '../scripts/next-move.js'
import { archive } from '../scripts/next-archive.js'
import { addTables, byUrl, keep } from '../scripts/next-online.js'
import { load, plan, write } from '../scripts/next-sync.js'
import { CA } from '../server/ca.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS } from '../server/next-official.js'
import { DB, pool, reach } from '../server/store.js'
import { EXTRA, change, folder, world } from './next-world.js'
import { authority } from './tls.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const ORIGIN = 'http://localhost:5179'
// Below the numbers that the system gives to connections: one of those can be taken at any moment.
const PORT = 25724
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-move-'))

test('sslmode in an address does not switch off whose certificates are trusted', () => {
  const at = (more: string) => `postgres://u:${'p'}@db.example:123/x${more}`
  eq(reach(at('')), { connectionString: at('') })
  eq(reach(at('?sslmode=disable')), { connectionString: at('?sslmode=disable') })
  eq(reach(at('?sslmode=require'), 'CA'), { connectionString: at(''), ssl: { ca: 'CA' } })
  const many = reach(at('?sslmode=no-verify&application_name=y&sslrootcert=/x'), 'CA')
  eq(many, { connectionString: at('?application_name=y'), ssl: { ca: 'CA' } })
})

test('the certificate that the site trusts is one that signs others, and lasts', () => {
  const own = new X509Certificate(CA)
  assert.ok(own.ca && own.checkIssued(own))
  assert.ok(Date.parse(own.validTo) > Date.now() + 90 * 86400e3, 'time for a new one')
  eq(reach('postgres://db.example/x?sslmode=require').ssl, { ca: CA })
})

test('the site moves to an empty database at another host', async (t) => {
  /* ---------- the site as it is, and its last backup ---------- */
  const was = await local(PORT)
  t.after(() => was.stop())
  await was.db.tx(true, seed)
  const repo = world()
  const dir = empty()
  const text = repo.at(repo.head, '2B.tas')!
  const line = split(text)[split(text).indexOf('#lvl_r-01') + 1].trim()
  const ours = change(text, [[line, [line.replace(/^\d+/, (n) => String(+n - 1))]]], 1)
  const mine = [{ chapter: '2B', text: ours, changes: [{ room: 'r-01', frames: 1 }] }]
  await folder(dir, repo, mine, ['-1f [r-01]: 早 1 帧起跳'], ['2B'])
  const seeds = await repo.record()
  const have = await load(was.db.pool)
  const known = { entries: [], tracks: have.tracks, sent: have.sent }
  const extra = { ...EXTRA, texts: { '2b-r-01': { how: '早 1 帧起跳' } } }
  const made = await build(dir, extra, seeds.chapters, known, repo.textAt)
  await write(was.db.pool, plan(made, have, CHAPTERS), made, have, seeds)
  await was.db.pool.query("update atelier_desk.state set mode='open'")
  const [{ id: owner }] = (await was.db.pool.query('select id from atelier.accounts order by id limit 1'))
    .rows
  const session = { id: hash('secret'), owner, method: 'password', expires: '2099-01-01T00:00:00.000Z' }
  await was.db.pool.query('insert into atelier.tokens(id,d) values ($1,$2)', [
    session.id,
    JSON.stringify({ ...session, rev: 1, time: '2026-12-24T00:00:00.000Z' }),
  ])
  const quiet = () => {}
  const backup = await keep(was.db.pool, empty(), quiet, PORT + 1, true)

  /* ---------- another host: its own certificate, and an administrator who may not do everything ---------- */
  const env = await local(PORT + 2)
  t.after(() => env.stop())
  const { ca, cert, key } = authority()
  const certs = empty()
  for (const [name, text] of Object.entries({ cert, key }))
    writeFileSync(join(certs, name), text, { mode: 0o600 })
  const root = env.db.pool
  const path = (name: string) => `'${join(certs, name).replaceAll('\\', '/')}'`
  await root.query(`alter system set ssl_cert_file=${path('cert')}`)
  await root.query(`alter system set ssl_key_file=${path('key')}`)
  await root.query('alter system set ssl=on')
  await root.query('select pg_reload_conf()')
  const ADMIN = 'made-up'
  await root.query(`create role avnadmin login createrole createdb password '${ADMIN}'`)
  const url = (name: string) => `postgres://avnadmin:${ADMIN}@localhost:${PORT + 2}/${name}?sslmode=require`
  const create = async (name: string) => {
    await root.query(`create database ${name} owner avnadmin`)
    return url(name)
  }
  const to = { url: await create('defaultdb'), trust: ca, password: 'account' }
  const moved = async (at = to, from = backup) => {
    const said: string[] = []
    await move(at, from, (s) => said.push(s), PORT + 3)
    eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
    return said
  }

  await t.test('nobody gets in between: the certificate has to be the right one', async () => {
    const other = { ...to, trust: authority().ca }
    await assert.rejects(moved(other), /certificate/i)
    await assert.rejects(byUrl(to.url, 1).db.query('select 1'), /certificate/i)
    const { ssl } = (await byUrl(to.url, 1, ca).db.query('select ssl from pg_stat_ssl where pid=pg_backend_pid()')).rows[0] // prettier-ignore
    assert.ok(ssl)
  })
  await t.test('a backup without those who are signed in is not enough', async () => {
    const less = await keep(was.db.pool, empty(), quiet, PORT + 1)
    await assert.rejects(moved(to, less), (e) => e instanceof Refused && /没有登录凭证/.test(e.message))
  })

  await t.test('everything of the new site goes over, the old tables stay empty', async () => {
    const said = await moved()
    assert.ok(said.includes('  ✓ 登录凭证：备份 1，新库 1'))
    assert.match(said.at(-1)!, /^ {2}旧版的另外 11 张表也建好了，里面是空的。$/)
    const app = (db: DB) => makeApp(db, ORIGIN, users, repo.fetch)
    const now = new DB(byUrl(to.url, 1, ca).db)
    t.after(() => now.pool.end())
    const [a, b] = [app(was.db), app(now)]
    const paths = ['index.json?quick=1', 'updates.json', 'rooms.json', 'chapters/2b.json', 'me.json']
    const { rows: ids } = await now.pool.query('select id from atelier_next.entries')
    assert.ok(ids.length)
    for (const path of [...paths, 'history/2b.json', ...ids.map(({ id }) => id + '.json')]) {
      const ask = async (x: typeof a) => {
        const res = await x.request('/api/next/' + path, { headers: { cookie: 'atelier=secret' } })
        eq(res.status, 200, path)
        return res.text()
      }
      eq(await ask(b), await ask(a), path)
    }
    // The archive was not in that backup. It is made of the old tables, which were.
    assert.ok(said.some((s) => /^ {2}✓ 旧版归档：备份 [1-9]/.test(s)))
    const list = (await (await b.request('/api/next/archive/index.json')).json()) as Archive
    assert.ok(list.changes > 0 && list.chapters.length > 0)
    eq((await b.request(new URL(list.chapters[0].tas.url).pathname)).status, 200)
    // And it goes on from there.
    const { rows } = await now.pool.query("insert into atelier_next.syncs(d) values ('{}') returning id")
    eq(rows, [{ id: 2 }])
    await now.pool.query('delete from atelier_next.syncs where id=2')
  })
  await t.test('done again it compares, and leaves alone what has changed since', async () => {
    assert.ok((await moved()).includes('  东西已经在里面了，只核对。'))
    const now = byUrl(to.url, 1, ca).db
    await now.query("update atelier_desk.state set mode='paused'")
    await assert.rejects(
      moved(),
      (e) => e instanceof Refused && /已经有别的东西（atelier\.accounts/.test(e.message),
    )
    eq((await now.query('select mode from atelier_desk.state')).rows, [{ mode: 'paused' }])
    await now.end()
  })
  await t.test(
    'an archive that the move did not have yet comes later, out of the same old tables',
    async () => {
      const [now, mine] = [to.url, asAccount(to.url, to.password)].map((at) => byUrl(at, 1, ca).db)
      await now.query('drop schema atelier_archive cascade')
      const at = empty()
      await assert.rejects(addTables(at, '004-archive.sql'), Refused)
      writeFileSync(join(at, 'db.json'), JSON.stringify({ url: to.url }))
      writeFileSync(join(at, 'ca.pem'), ca)
      await addTables(at, '004-archive.sql')
      const said = await archive(mine, true, { from: was.db.pool })
      eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
      const rows = (db: Pool) =>
        db
          .query('select name,sha from atelier_archive.files order by name')
          .then((r) => r.rows as { name: string }[])
      await archive(was.db.pool, true)
      eq([await rows(now), (await rows(now)).length > 2], [await rows(was.db.pool), true])
      eq((await now.query('select mode from atelier_desk.state')).rows, [{ mode: 'paused' }], 'nothing else')
      await now.end()
      await mine.end()
    },
  )
  await t.test(
    'the account of this computer sees everything there, and may do no more than before',
    async () => {
      const mine = byUrl(asAccount(to.url, to.password), 1, ca).db
      t.after(() => mine.end())
      const no = (q: string) => assert.rejects(mine.query(q), /permission denied|must be owner/, q)
      await no("update atelier.accounts set d=d||'{}'")
      await no('delete from atelier.tokens')
      await no('delete from atelier_desk.submissions')
      await no('create table atelier_next.more(id text)')
      await no('alter table atelier_next.entries disable row level security')
      await no('drop policy atelier_sync on atelier_next.entries')
      await mine.query('update atelier_next.state set rev=rev+1')
      const next = await keep(mine, empty(), quiet, PORT + 1)
      assert.ok(next)
    },
  )
})
