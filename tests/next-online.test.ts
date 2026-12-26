import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { people } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { OLD, account, accountSql, fill, keep, putBack, verifier } from '../scripts/next-online.js'
import { Refused } from '../scripts/next-build.js'
import { hash } from '../server/core.js'
import { DB, pool } from '../server/store.js'
import { leftovers } from './rows.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')

test('a password becomes what PostgreSQL stores for it', () => {
  // The example of RFC 7677.
  eq(
    verifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64')),
    'SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=',
  )
})

test('the account command keeps the password out of the SQL, and changes it when asked', () => {
  const folder = join(mkdtempSync(join(tmpdir(), 'atelier-')), 'next')
  const make = (renew = false) => account(folder, 'abcdefghijklmnopqrst', 'eu-west-1', renew)
  const kept = () => JSON.parse(readFileSync(join(folder, 'online.json'), 'utf8'))
  const { sql, file } = make()
  const { password } = kept()
  eq(password.length, 48)
  assert(!sql.includes(password))
  eq(readFileSync(file, 'utf8'), sql)
  make()
  eq(kept().password, password, 'asked twice')
  writeFileSync(join(folder, 'online.json'), JSON.stringify({ ...kept(), host: 'somewhere' }))
  make(true)
  assert(kept().password !== password && kept().password.length === 48)
  eq(kept().host, 'somewhere')
  assert.throws(() => account(folder, 'postgres://x', 'eu-west-1'), Refused)
})

test('the account reads the old tables, writes only the new ones, and a backup comes back whole', async (t) => {
  const env = await local(55692)
  t.after(() => env.stop())
  // A database like the hosted one, where postgres is not a superuser.
  await env.pg.createDatabase('hosted')
  const at = (user: string, password: string, name = 'hosted') =>
    pool(env.url.replace(/\/\/.*@/, `//${user}:${password}@`).replace(/postgres$/, name))
  const root = pool(env.url.replace(/postgres$/, 'hosted'))
  await root.query(`create role host with login createrole bypassrls password 'host';
    grant create on database hosted to host`)
  await root.end()
  const host = at('host', 'host')
  await host.query(migration('001.sql'))
  await people(new DB(host))
  await leftovers(new DB(host))
  const sql = accountSql('secret')
  await host.query(sql)
  const seen = (await host.query(sql)) as unknown as { rows: unknown[] }[]
  eq(seen.at(-1)!.rows, [{ old_tables: '16', can_write_old: '0', new_tables: '10' }], 'run twice')

  const mine = at('atelier_sync', 'secret')
  const tables = Object.keys(OLD)
  const n = async (db: typeof mine, table: string) =>
    (await db.query(`select count(*)::int as n from ${table}`)).rows[0].n
  for (const table of tables) eq(await n(mine, 'atelier.' + table), await n(host, 'atelier.' + table), table)
  assert((await n(mine, 'atelier.candidates')) === 1)
  const refused = (q: string) => assert.rejects(mine.query(q), /permission denied|must be owner/, q)
  for (const table of [...tables, 'state', 'requests', 'quotas', 'errors']) {
    await refused(`delete from atelier.${table}`)
    await refused(`drop table atelier.${table}`)
  }
  await refused("update atelier.accounts set d=d||'{}'")
  await refused('create table atelier.more(id text)')
  await refused('create table atelier_next.more(id text)')
  await mine.query(`insert into atelier_next.syncs(d) values ('{}');
    update atelier_next.state set rev=rev+1; delete from atelier_next.syncs`)
  await assert.rejects(at('atelier_sync', 'wrong').query('select 1'), /password authentication failed/)

  await mine.query(`insert into atelier_next.entries values ('x','1A','lead','{"id":"x","how":"一\\n二"}','{"a":[1,null]}');
    insert into atelier_next.files values (repeat('a',64),'1A','1A.tas','\\x00ff0a');
    insert into atelier_next.tracks values (repeat('b',12),'1A','{}');
    insert into atelier_next.track_rooms select repeat('b',12),n,'\\x1f8b' from generate_series(0,1200) n;
    insert into atelier_next.syncs(d) values ('{"n":1}'),('{"n":2}')`)
  const all = async (db = mine) =>
    (
      await db.query(`select (select json_agg(t order by id) from atelier_next.entries t) as entries,
        (select json_agg(t) from atelier_next.files t) as files,
        (select json_agg(t order by n) from atelier_next.track_rooms t) as pieces,
        (select json_agg(t order by id) from atelier_next.syncs t) as syncs,
        (select rev from atelier_next.state) as rev`)
    ).rows[0]
  const before = await all()

  const folder = mkdtempSync(join(tmpdir(), 'atelier-'))
  const said: string[] = []
  const dir = await keep(mine, folder, (s) => said.push(s), 55693)
  assert(said.some((s) => /逐行都一样/.test(s)))
  assert(!said.some((s) => s.includes('✗')), said.join('\n'))
  assert(said.includes('  ✓ 路线，按房间：线上 1201，备份 1201，恢复后 1201'))
  assert(existsSync(join(dir, 'manifest.json')))
  assert(said.some((s) => /^从线上取了 .*，这里还没有能用的备份，整个取的$/.test(s)))

  await t.test(
    'the next one takes only what is new, and is as whole as one that takes everything',
    async () => {
      /** Every row in it, and the files of the old site. */
      const rows = (dir: string) => {
        const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(gz|tas)$/.test(f))
        return Object.fromEntries(
          files.map((f) => {
            const bytes = readFileSync(join(dir, f))
            return [f, f.endsWith('.gz') ? gunzipSync(bytes).toString().split('\n').sort() : bytes.toString()]
          }),
        )
      }
      const next = async (to = folder) => {
        await new Promise((done) => setTimeout(done, 1000)) // a folder is called after its second
        const said: string[] = []
        const dir = await keep(mine, to, (s) => said.push(s), 55693)
        eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
        const [, size, unit, from] =
          /^从线上取了 ([\d.]+) (KB|MB)，别的和 (\S+) 一样$/m.exec(said.join('\n')) ?? []
        return { dir, from, kb: Number(size) * (unit === 'MB' ? 1000 : 1) }
      }
      const nothing = await next()
      eq([rows(nothing.dir), nothing.from], [rows(dir), basename(dir)])
      assert(nothing.kb < 10, `${nothing.kb} KB for nothing`)

      // Something of every kind: a new file, a route that changed, one that is gone, words, and an old account.
      const body = randomBytes(150_000)
      await mine.query('insert into atelier_next.files values ($1,$2,$3,$4)', [
        hash(body),
        '2B',
        '2B.tas',
        body,
      ])
      await mine.query(`update atelier_next.track_rooms set body='\\x1f8c' where n in (7,1200);
      delete from atelier_next.track_rooms where n=8;
      update atelier_next.entries set d='{"b":[1.50,"\\u2028 \\"x\\""]}'; update atelier_next.state set checked=now()`)
      await host.query(`update atelier.accounts set d=d||'{"about":"新写的"}'`)
      const some = await next()
      eq([some.from, rows(some.dir)], [basename(nothing.dir), rows((await full(mine)).dir)])
      assert(some.kb > 200 && some.kb < 260, `${some.kb} KB for one file of 150 KB and a few rows`)

      // The newest one was cut off, and in the one before somebody changed a file.
      rmSync(join(some.dir, 'next', 'state.jsonl.gz'))
      writeFileSync(join(nothing.dir, 'candidates.jsonl.gz'), gzipSync('{}'))
      const after = await next()
      eq([after.from, rows(after.dir)], [basename(dir), rows((await full(mine)).dir)])
      await mine.query("delete from atelier_next.files where chapter='2B'")
    },
  )
  await t.test('to move the site a backup also has those who are signed in, otherwise never', async () => {
    const [{ id }] = (await host.query('select id from atelier.accounts order by id limit 1')).rows
    const token = { id: hash('s'), rev: 1, time: '2026-12-24T19:00:00.000Z', owner: id, method: 'password', expires: '2027-01-24T19:00:00.000Z' } // prettier-ignore
    await host.query('insert into atelier.tokens(id,d) values ($1,$2)', [token.id, JSON.stringify(token)])
    const signedIn = async (db: typeof mine) => (await db.query('select * from atelier.tokens')).rows
    const said: string[] = []
    const make = async (name: string, tokens: boolean) => {
      const dir = await keep(
        mine,
        mkdtempSync(join(tmpdir(), 'atelier-')),
        (s) => said.push(s),
        55693,
        tokens,
      )
      await env.pg.createDatabase(name)
      await env.db.pool.query(`grant create on database ${name} to host`)
      const db = at('host', 'host', name)
      await fill(db, dir)
      const rows = await signedIn(db)
      await db.end()
      return { rows, has: existsSync(join(dir, 'tokens.jsonl.gz')) }
    }
    eq(await make('without', false), { rows: [], has: false })
    assert(!said.some((s) => s.includes('✓ 登录凭证')) && said.some((s) => /^登录凭证、限流计数/.test(s)))
    eq(await make('moved', true), { rows: await signedIn(mine), has: true })
    assert(said.includes('  ✓ 登录凭证：线上 1，备份 1，恢复后 1'))
    await host.query('delete from atelier.tokens')
  })
  async function full(db: typeof mine) {
    const dir = await keep(db, mkdtempSync(join(tmpdir(), 'atelier-')), () => {}, 55693)
    return { dir }
  }
  await putBack(mine, dir)
  await mine.query('update atelier_next.state set rev=1')

  // The new tables go back to that day, and what is written afterwards gets a number of its own.
  await mine.query(`update atelier_next.entries set status='verified'; delete from atelier_next.tracks;
    insert into atelier_next.files values (repeat('c',64),'1A','new.tas','\\x00');
    insert into atelier_next.syncs(d) values ('{"n":3}'); update atelier_next.state set rev=7`)
  await putBack(mine, dir)
  eq(await all(), { ...before, rev: 8 })
  const { id } = (await mine.query(`insert into atelier_next.syncs(d) values ('{}') returning id`)).rows[0]
  assert(!before.syncs.some((s: { id: number }) => s.id === id))

  // The whole of it in a database that has nothing yet, and never over one that has something.
  await env.pg.createDatabase('again')
  await env.db.pool.query('grant create on database again to host')
  const again = at('host', 'host', 'again')
  await fill(again, dir)
  eq(await all(again), before)
  for (const table of tables)
    if (table !== 'tokens') eq(await n(again, 'atelier.' + table), await n(host, 'atelier.' + table), table)
  await assert.rejects(fill(again, dir), (e) => e instanceof Refused && /已经有东西/.test(e.message))
  await assert.rejects(fill(host, dir), Refused)
  // What was made while the old code was still there: of an old table only what is in `d`, and a list of those.
  const first = join(mkdtempSync(join(tmpdir(), 'atelier-')), 'first')
  cpSync(dir, first, { recursive: true })
  const older = async (more: string) => {
    const files = tables.flatMap((table) => {
      const path = table + '.jsonl.gz'
      if (!existsSync(join(dir, path))) return []
      const rows = gunzipSync(readFileSync(join(dir, path))).toString().split('\n') // prettier-ignore
      const kept = ['accounts', 'projects', more].includes(table) ? rows : []
      const body = gzipSync(kept.map((row) => JSON.stringify(JSON.parse(row).d)).join('\n'))
      writeFileSync(join(first, path), body)
      return [{ path, bytes: body.length, sha256: hash(body) }]
    })
    const manifest = { format: 'atelier.backup/1', time: '', files }
    writeFileSync(join(first, 'manifest.json'), JSON.stringify(manifest))
    const name = 'first_' + (more || 'none')
    await env.pg.createDatabase(name)
    await env.db.pool.query(`grant create on database ${name} to host`)
    return at('host', 'host', name)
  }
  const old = await older('')
  await assert.rejects(old.query('select from atelier.accounts'), /does not exist/)
  const lines = gunzipSync(readFileSync(join(first, 'projects.jsonl.gz'))).toString()
  const without = gzipSync(lines.replace(/"current_id":"[^"]+"/, '"current_id":null'))
  const list = JSON.parse(readFileSync(join(first, 'manifest.json'), 'utf8'))
  Object.assign(
    list.files.find((f: { path: string }) => f.path === 'projects.jsonl.gz'),
    { bytes: without.length, sha256: hash(without) },
  )
  writeFileSync(join(first, 'projects.jsonl.gz'), without)
  await assert.rejects(fill(old, first), (e) => e instanceof Refused && /后来改过：projects/.test(e.message))
  writeFileSync(join(first, 'manifest.json'), JSON.stringify(list))
  await fill(old, first)
  const accounts = async (db: typeof mine) =>
    (await db.query('select row_to_json(t)::text as row from atelier.accounts t order by id')).rows
  eq([await accounts(old), await all(old)], [await accounts(again), before])
  // From before the move: it takes the code of that time.
  const oldest = await older('blobs')
  await assert.rejects(fill(oldest, first), (e) => e instanceof Refused && /标签 old-site/.test(e.message))
  for (const db of [old, oldest]) await db.end()
  // The account gets in with the same SQL as the first time, and goes on where the backup ended.
  await again.query(accountSql('secret'))
  const next = at('atelier_sync', 'secret', 'again')
  eq(await all(next), before)
  eq((await next.query(`insert into atelier_next.syncs(d) values ('{}') returning id`)).rows, [
    { id: before.syncs.at(-1).id + 1 },
  ])
  await next.end()
  await again.end()
  await mine.end()
  await host.end()
})
