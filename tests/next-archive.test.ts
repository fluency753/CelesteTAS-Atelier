// The archive of the old site: files that are there, and only handed out. See tests/old-archive.ts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Archive, ArchivePart } from '../next/api.js'
import { people } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build } from '../scripts/next-build.js'
import { accountSql, keep, putBack } from '../scripts/next-online.js'
import { load, missing, plan, write } from '../scripts/next-sync.js'
import { makeApp } from '../server/http.js'
import { DB, pool } from '../server/store.js'
import { EXTRA, folder, world } from './next-world.js'
import { ZIP, archived } from './old-archive.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-archive-'))

test('the old site as files', async (t) => {
  const env = await local(55695)
  // A database like the hosted one, where postgres is not a superuser.
  await env.pg.createDatabase('hosted')
  const url = (user: string, password: string) =>
    env.url.replace(/\/\/.*@/, `//${user}:${password}@`).replace(/postgres$/, 'hosted')
  const host = pool(url('host', 'host'))
  const mine = pool(url('atelier_sync', 'secret'))
  t.after(async () => {
    await Promise.all([mine.end(), host.end()])
    await env.stop()
  })
  const root = pool(env.url.replace(/postgres$/, 'hosted'))
  await root.query(`create role host with login createrole bypassrls password 'host';
    grant create on database hosted to host`)
  await root.end()
  const db = new DB(host)
  await host.query(migration('001.sql'))
  await people(db)
  await host.query(accountSql('secret'))
  await host.query('drop schema atelier_archive cascade')
  const rows = async () =>
    (await host.query('select name,sha,xmin::text from atelier_archive.files order by name')).rows
  const app = makeApp(db, 'https://atelier.example')
  const ask = (path: string) => app.request('/api/next/archive/' + path)

  await t.test('before its table is there', async () => {
    const res = await ask('index.json')
    eq(res.status, 503)
    eq(((await res.json()) as any).error.details.say, '归档还没放上来，过一阵再来。')
    eq((await ask('0123456789ab/1a.json')).status, 404)
  })

  // The table comes after the account here. In the SQL of the account command it is there again.
  await host.query(migration('004-archive.sql'))
  const seen = (await host.query(migration('004-archive.sql'))) as unknown as { rows: unknown[] }[]
  eq(
    seen.at(-1)!.rows,
    [{ old_tables: '16', new_tables: '10', desk_tables: '6', archive_tables: '1', files: '0' }],
    'run twice',
  )
  await host.query(accountSql('secret'))
  // As the account of this computer: it is the one that puts them there.
  const made = await archived(mine)

  await t.test('is handed out as it is', async () => {
    const res = await ask('index.json')
    eq([res.status, res.headers.get('x-robots-tag')], [200, 'noindex'])
    assert.match(res.headers.get('cache-control')!, /^public, max-age=0/)
    const index = (await res.json()) as Archive
    eq([index.changes, index.places], [5, 4])
    const get = async (address: string) => {
      const { origin, pathname } = new URL(address)
      eq(origin, 'https://atelier.example')
      const found = await app.request(pathname)
      eq(found.status, 200, address)
      assert.match(found.headers.get('cache-control')!, /immutable/)
      return found
    }
    const ids = (await (await get(index.ids)).json()) as Record<string, string[]>
    eq(Object.keys(ids).sort(), ['1a-01', '1a-02', '4a'])
    for (const c of index.chapters) {
      const pack = await get(c.tas.url)
      eq(pack.headers.get('content-type'), 'application/zip')
      const name = `atelier-archive-${c.id.toLowerCase()}.zip`
      eq(pack.headers.get('content-disposition'), `attachment; filename="${name}"`)
      eq([Buffer.from(await pack.arrayBuffer()), c.tas.bytes], [ZIP, ZIP.length])
      for (const p of c.parts) eq((await (await get(p.url)).json()) as ArchivePart, made.parts[p.id])
    }
  })

  await t.test('an address is for what it held, and for nothing else', async () => {
    for (const path of ['0123456789ab/index.json', '0123456789ab/1a.zip', '1a.json', 'x/1a.json'])
      eq((await ask(path)).status, 404, path)
    const post = await app.request('/api/next/archive/index.json', { method: 'POST' })
    eq(post.status, 404)
  })

  await t.test('the account can add to it and replace, and no more', async () => {
    const no = (q: string) => assert.rejects(mine.query(q), /permission denied|must be owner/, q)
    for (const verb of ['delete from', 'truncate', 'drop table']) await no(`${verb} atelier_archive.files`)
    await no('create table atelier_archive.more(id text)')
    await no('alter table atelier_archive.files disable row level security')
    await no("update atelier.candidates set d=d||'{}'")
  })

  await t.test('a sync with --remove and a restore leave it alone, and a backup has it', async () => {
    const kept = await rows()
    const repo = world()
    const dir = empty()
    await folder(dir, repo, [], ['-1f [r-01]: 早 1 帧起跳'])
    const seeds = await repo.record()
    const have = await load(mine)
    const known = { entries: [], tracks: have.tracks, sent: have.sent }
    const next = await build(dir, EXTRA, seeds.chapters, known, repo.textAt)
    await write(mine, plan(next, have, missing(have, seeds)), next, have, seeds, true)
    const said: string[] = []
    const at = await keep(mine, empty(), (s) => said.push(s), 55696)
    assert.ok(said.includes(`  ✓ 旧版归档：线上 ${kept.length}，备份 ${kept.length}，恢复后 ${kept.length}`))
    await putBack(mine, at)
    eq(await rows(), kept)
  })
})
