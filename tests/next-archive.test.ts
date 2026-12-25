// The archive of the old site: what goes in and what stays out, that every file is still the one it was,
// who may write it, and what the public addresses answer.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Archive, ArchivePart } from '../next/api.js'
import { archive } from '../scripts/next-archive.js'
import { Refused, build } from '../scripts/next-build.js'
import { NOT_YET } from '../scripts/next-desk.js'
import { accountSql, keep, putBack } from '../scripts/next-online.js'
import { load, missing, plan, write } from '../scripts/next-sync.js'
import { seed } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { unzip, zip } from '../scripts/zip.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS } from '../server/next-official.js'
import { DB, pool, type Row } from '../server/store.js'
import { EXTRA, folder, world } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-archive-'))

test('a .zip holds what was put into it, and notices when it is damaged', () => {
  const files = [
    { name: 'README.txt', data: Buffer.from('说明\r\n'), time: '2030-01-05T12:34:56Z' },
    { name: '9b/c_-_Og.tas', data: Buffer.from('   3,R\n'.repeat(5000)) },
    { name: 'empty.tas', data: Buffer.alloc(0) },
  ]
  const made = zip(files)
  eq(zip(files).equals(made), true, 'the same files give the same .zip')
  eq(
    unzip(made).map((f) => [f.name, f.data.toString()]),
    files.map((f) => [f.name, f.data.toString()]),
  )
  eq(unzip(zip([])), [])
  const at = made.indexOf('README.txt') + 12
  made[at] ^= 1
  assert.throws(() => unzip(made))
  assert.throws(() => unzip(Buffer.from('not one')), /Not a \.zip/)
})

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
  const old = new DB(host)
  await host.query(migration('001.sql'))
  await old.tx(true, seed)
  await host.query(accountSql('secret'))
  await host.query('drop schema atelier_archive cascade')
  // Something of everything that must not get in.
  const own = await old.tx(true, (d) => {
    const all = d.rows('candidates')
    const [hidden, asked] = [all[3], all[0]]
    d.put('candidates', { ...hidden, visibility: 'hidden', advantage: 'zqhidden' })
    const review = d.rows('reviews')[0]
    d.put('reviews', { ...review, visibility: 'withdrawn', reason: 'zqwithdrawn' })
    const who = { owner: 'Noel', agent: d.rows('agents')[0].id, name: 'Alpine @Noel', actor_type: 'ai' }
    const flag = { ...who, reason: 'other', opportunity: asked.opportunity }
    d.put('activities', {
      ...flag,
      kind: 'archive',
      target: asked.opportunity,
      body: 'zqasked',
    })
    d.put('activities', { ...flag, kind: 'report', target: asked.id, body: 'zqreport' })
    // Two versions that are from the official repository, as the old site wrote it, one of them patched.
    const open = all.filter((c) => c.visibility === 'published' && c.id !== hidden.id)
    const [plain, patched] = new Set(open.map((c) => String(c.baseline)))
    const from = 'VampireFlower/CelesteTAS @ 0123abcd · 0Z'
    d.put('baselines', { ...d.get('baselines', plain), source: from + ' · 20300101' })
    d.put('baselines', { ...d.get('baselines', patched), source: from + ' + more · 20300101' })
    d.put('accounts', {
      ...d.get('accounts', 'Lin'),
      provider: 'zqprovider',
      credentials: { login: 'zqlogin' },
    })
    return { hidden: hidden.id, pending: all.find((c) => c.visibility === 'pending')!.id, asked: asked.id }
  })
  const rows = async () =>
    (await host.query('select name,sha,xmin::text from atelier_archive.files order by name')).rows
  /** The command line itself, as the account of this computer. */
  const run = (...args: string[]) => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/next.ts', 'archive', '--online', ...args],
      { encoding: 'utf8', env: { ...process.env, DATABASE_URL: url('atelier_sync', 'secret') } },
    )
    return { said: stdout.trim().split('\n'), error: stderr.trim(), status }
  }
  const app = makeApp(old, 'https://atelier.example')
  const ask = (path: string) => app.request('/api/next/archive/' + path)

  await t.test('before its table is there', async () => {
    const { said, error, status } = run()
    eq([error, status], ['', 0])
    assert.match(said.at(-1)!, /还没有放归档的表，先跑一次 migrations\/004-archive\.sql/)
    const no = run('--write')
    eq(no.status, 1)
    assert.match(no.error, /^没有写：这个库里还没有这张表。先用管理账号跑一次 migrations\/004-archive\.sql/)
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
    [{ old_tables: '16', new_tables: '9', desk_tables: '5', archive_tables: '1', files: '0' }],
    'run twice',
  )
  await host.query(accountSql('secret'))

  const shown = await old.tx(false, (d) => d.rows('candidates').filter((c) => c.visibility === 'published'))
  const places = new Set(shown.map((c) => c.opportunity))

  await t.test('is listed first, written when asked, and written once', async () => {
    const list = run()
    eq([list.error, list.status, await rows()], ['', 0, []])
    assert.ok(list.said.includes(NOT_YET), list.said.join('\n'))
    assert.ok(list.said[1].startsWith(`旧版一共 ${shown.length} 份改法，${places.size} 个机会，`))
    const done = run('--write')
    eq([done.error, done.status], ['', 0])
    assert.ok(done.said.includes('写好了，读回来核对：') && !done.said.join().includes('✗'))
    assert.match(done.said.at(-1)!, /✓ 每一份 \.tas .*SHA-256 都和旧表记的一样/)
    const kept = await rows()
    assert.ok(kept.length > 5)
    const again = run('--write')
    assert.ok(again.said.includes('和库里一样，不用写。读回来核对：'))
    eq(await rows(), kept)
  })

  await t.test('has every change that was public, whole, and nothing that was not', async () => {
    const res = await ask('index.json')
    eq([res.status, res.headers.get('x-robots-tag')], [200, 'noindex'])
    assert.match(res.headers.get('cache-control')!, /^public, max-age=0/)
    const index = (await res.json()) as Archive
    eq([index.changes, index.places], [shown.length, places.size])
    eq(
      index.chapters.map((c) => c.id),
      CHAPTERS.filter((c) => index.chapters.some((x) => x.id === c)),
    )
    const get = async (address: string) => {
      const { origin, pathname } = new URL(address)
      eq(origin, 'https://atelier.example')
      const found = await app.request(pathname)
      eq(found.status, 200, address)
      assert.match(found.headers.get('cache-control')!, /immutable/)
      return found
    }
    let everything = JSON.stringify(index)
    const whence = new Set<string>()
    const ids = (await (await get(index.ids)).json()) as Record<string, string[]>
    const left = new Map(shown.map((c) => [c.id, c as Row]))
    for (const c of index.chapters) {
      const pack = await get(c.tas.url)
      eq(pack.headers.get('content-type'), 'application/zip')
      assert.match(
        pack.headers.get('content-disposition')!,
        /^attachment; filename="atelier-archive-[\w-]+\.zip"$/,
      )
      const body = Buffer.from(await pack.arrayBuffer())
      eq(body.length, c.tas.bytes)
      const files = new Map(unzip(body).map((f) => [f.name, f.data]))
      eq(files.size, c.changes + 1)
      const readme = files.get('README.txt')!.toString()
      assert.match(readme, /有 AI 参与，按社区约定请不要提交到人类 TAS 仓库/)
      for (const b of c.bases) {
        const at = `https://github.com/VampireFlower/CelesteTAS/blob/${b.commit}/${c.id}.tas`
        const says = !b.commit
          ? '不是官方仓库里的。'
          : (b.patched ? '在官方文件上加了几处改动：' : '就是官方文件：') + at
        assert.ok(readme.includes(`改自 ${b.time}（${b.frames} 帧）的一版，${says}\r\n`), readme)
        whence.add([b.commit, b.patched].join())
      }
      for (const p of c.parts) {
        const text = await (await get(p.url)).text()
        everything += text
        const part = JSON.parse(text) as ArchivePart
        eq([part.chapter, part.places.length], [c.id, p.places])
        eq(ids[p.id].toSorted(), part.places.flatMap((x) => [x.id, ...x.changes.map((y) => y.id)]).toSorted())
        for (const place of part.places)
          for (const change of place.changes) {
            const row = left.get(change.id)!
            eq(
              [change.sha256, change.advantage, place.id],
              [row.result_sha256, row.advantage, row.opportunity],
            )
            const tas = files.get(change.file)!
            eq(hash(tas), row.result_sha256)
            for (const e of change.edits)
              assert.ok(!e.after.length || tas.toString().includes(e.after.at(-1)!), change.id)
            left.delete(change.id)
          }
      }
    }
    eq(left.size, 0)
    eq([...whence].sort(), [',', '0123abcd,', '0123abcd,true'])
    for (const secret of [
      'zqhidden',
      'zqwithdrawn',
      'zqreport',
      'zqasked',
      'zqprovider',
      'zqlogin',
      own.hidden,
      own.pending,
    ])
      assert.ok(!everything.includes(secret), secret)
    for (const key of ['owner', 'agent', 'payload', 'batch', 'visibility'])
      assert.ok(!everything.includes(`"${key}"`), key)
  })

  await t.test('an address is for what it held, and for nothing else', async () => {
    for (const path of ['0123456789ab/index.json', '0123456789ab/1b.zip', '1b.json', 'x/1b.json'])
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
    const made = await build(dir, EXTRA, seeds.chapters, known, repo.textAt)
    await write(mine, plan(made, have, missing(have, seeds)), made, have, seeds, true)
    const said: string[] = []
    const at = await keep(mine, empty(), (s) => said.push(s), 55696)
    assert.ok(said.includes(`  ✓ 旧版归档：线上 ${kept.length}，备份 ${kept.length}，恢复后 ${kept.length}`))
    await putBack(mine, at)
    eq(await rows(), kept)
  })

  await t.test('one that was changed since does not pass', async () => {
    const { name, body } = (await host.query("select name,body from atelier_archive.files where name like '%.zip'")).rows[0] // prettier-ignore
    const files = unzip(body)
    files.at(-1)!.data = Buffer.from('1,R\n')
    await host.query('update atelier_archive.files set body=$2 where name=$1', [name, zip(files)])
    await assert.rejects(
      archive(mine, false),
      (e) => e instanceof Refused && /归档和旧表对不上/.test(e.message),
    )
    await host.query("update atelier_archive.files set sha=repeat('0',64),body=$2 where name=$1", [
      name,
      body,
    ])
    assert.ok((await archive(mine, true)).includes('要加 0 个，换 1 个。'))
  })

  await t.test('a chapter with too many has a file for every room', async () => {
    const said = await archive(mine, true, { most: 1 })
    assert.ok(!said.join().includes('✗'))
    const index = (await (await ask('index.json')).json()) as Archive
    const many = index.chapters.filter((c) => c.changes > 1)
    assert.ok(many.length)
    for (const c of many)
      for (const p of c.parts) {
        assert.ok(p.room && p.id.startsWith(c.id.toLowerCase() + '-'), p.id)
        const part = (await (await app.request(new URL(p.url).pathname)).json()) as ArchivePart
        eq(new Set(part.places.map((x) => x.room)), new Set([p.room]))
      }
    eq([index.changes, index.places], [shown.length, places.size])
  })
})
