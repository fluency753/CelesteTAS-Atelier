import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { people } from '../scripts/fixtures.js'
import { local, migrate } from '../scripts/local.js'
import { Refused } from '../scripts/next-build.js'
import { READER, keep, policySql, readerSql } from '../scripts/next-online.js'
import { past, put, reader, take, type Gh } from '../scripts/next-vault.js'
import { TITLE, lasting, report, troubles } from '../scripts/watch.js'
import { hash } from '../server/core.js'
import { DB, pool } from '../server/store.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-'))
const refused = (words: RegExp) => (e: unknown) => e instanceof Refused && words.test(e.message)

/** The releases of a repository, in a folder. What somebody else put there is in `others`. */
function releases(others: object[] = []) {
  const at = empty()
  const names: string[] = []
  const said: string[] = []
  const gh: Gh = (...args) => {
    const [what, how, name] = args
    said.push(args.slice(0, 3).join(' '))
    const file = (name: string) => join(at, name + '.tar')
    if (what === 'api') {
      const ours = names.map((tag_name) => {
        const body = readFileSync(file(tag_name))
        const asset = { name: tag_name + '.tar', size: body.length, digest: 'sha256:' + hash(body) }
        return { tag_name, draft: false, author: { login: 'github-actions[bot]' }, assets: [asset] }
      })
      return JSON.stringify([ours, others])
    }
    if (how === 'create') {
      copyFileSync(args[3], file(name))
      names.unshift(name)
    } else if (how === 'download')
      copyFileSync(file(name), join(args[args.indexOf('--dir') + 1], name + '.tar'))
    else if (how === 'delete') names.splice(names.indexOf(name), 1)
    else assert.fail(args.join(' '))
    return ''
  }
  return { gh, names, said, file: (name: string) => join(at, name + '.tar') }
}

test('thirty days stay, and the first of every month', () => {
  const days = Array.from(
    { length: 100 },
    (_, i) =>
    new Date(Date.UTC(2026, 11, 26 + i, 17)).toISOString().slice(0, 10).replaceAll('-', '') + '-171700', // prettier-ignore
  )
  // One day at a time, the way the job does it.
  let left: string[] = []
  for (const day of days) {
    left.push(day)
    const gone = past(left)
    assert(gone.length <= 1)
    left = left.filter((t) => !gone.includes(t))
  }
  const months = left.filter((t) => t < days[70])
  eq(months, ['20261226-171700', '20270101-171700', '20270201-171700', '20270301-171700'])
  eq(left.length - months.length, 30)
  // Nothing was made for months: what there is stays until there is something newer, and the days before it too.
  eq(past(['20260101-000000', '20260102-000000']), [])
  // The first of a month failed: the second is kept.
  eq(past(['20260202-000000', '20260203-000000', '20260601-000000']), ['20260203-000000'])
  eq(past([]), [])
})

test('the account for the backups sees all that goes into one and nothing else', async (t) => {
  const env = await local(55781)
  t.after(() => env.stop())
  // A database like the hosted one: its administrator is not a superuser, and is not let past row security.
  await env.pg.createDatabase('hosted')
  const at = (user: string, password: string) =>
    env.url.replace(/\/\/.*@/, `//${user}:${password}@`).replace(/postgres$/, 'hosted')
  const root = pool(at('postgres', new URL(env.url).password))
  t.after(() => root.end())
  await root.query(`create role host with login createrole password 'host'; create role atelier_sync;
    grant create on database hosted to host`)
  const host = pool(at('host', 'host'))
  t.after(() => host.end())
  await migrate(new DB(host))
  await people(new DB(host))
  await host.query(policySql)
  await host.query(readerSql)
  eq((await host.query('select from pg_roles where rolname=$1', [READER])).rowCount, 0, 'only when asked')
  await host.query(`insert into atelier_next.entries values ('x','1A','lead','{"id":"x"}','{}');
    insert into atelier_next.files values (repeat('a',64),'1A','1A.tas','\\x00ff0a');
    insert into atelier_desk.names values ('somebody','a1')`)

  const first = await reader(host, at('host', 'host'))
  const url = await reader(host, at('host', 'host'))
  assert(new URL(url).username === READER && new URL(url).password.length === 32)
  const before = pool(first)
  await assert.rejects(
    before.query('select 1'),
    /password authentication failed/,
    'the first password is over',
  )
  await before.end()

  const mine = pool(url)
  t.after(() => mine.end())
  const no = (q: string, why = /permission denied/) => assert.rejects(mine.query(q), why, q)
  for (const table of [
    'atelier.tokens',
    'atelier.quotas',
    'atelier.requests',
    'atelier.errors',
    'atelier_desk.drawn',
  ])
    await no(`select * from ${table}`)
  for (const table of ['atelier.accounts', 'atelier_next.entries', 'atelier_desk.submissions']) {
    await no(`delete from ${table}`, /read-only transaction|permission denied/)
    await no(`set transaction read write; delete from ${table}`)
  }
  await no('set transaction read write; create table atelier_next.more(id text)')

  const folder = empty()
  const said: string[] = []
  const dir = await keep(mine, folder, (s) => said.push(s), 55782)
  eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
  assert(said.includes('  ✓ 优化点：线上 1，备份 1，恢复后 1'), said.join('\n'))
  assert(said.includes('  ✓ 署名是谁的：线上 1，备份 1，恢复后 1'))
  assert(!existsSync(join(dir, 'tokens.jsonl.gz')))

  await t.test('a table it may not see stops it, and is not empty in the backup', async () => {
    await host.query(`drop policy ${READER} on atelier_next.files`)
    eq((await mine.query('select from atelier_next.files')).rowCount, 0, 'it looks empty')
    await assert.rejects(
      keep(mine, empty(), () => {}, 55782),
      refused(/看不全.*atelier_next\.files$/),
    )
    // A migration that makes a table says it again.
    await host.query(readerSql)
    eq((await mine.query('select from atelier_next.files')).rowCount, 1)
    await host.query(`revoke select on atelier_next.files from ${READER}`)
    await assert.rejects(
      keep(mine, empty(), () => {}, 55782),
      /permission denied/,
    )
    await host.query(readerSql)
  })

  await t.test('it goes there, and from there into the next one', async () => {
    const other = { tag_name: '20270101-000000', draft: false, author: { login: 'fluency753' }, assets: [] }
    const { gh, names, said, file } = releases([other, { ...other, tag_name: 'v1' }])
    const name = basename(dir)
    eq(take(empty(), gh), '那边还没有备份，这次整个取。')
    assert.match(put(folder, gh)[0], new RegExp(`^放好了：${name}，.*，那边一共 1 份$`))
    eq(names, [name])
    assert.throws(() => put(folder, gh), refused(/已经放过了/))

    // The computer of the job is a new one every day.
    const next = empty()
    eq(take(next, gh), `取回来了：${name}`)
    eq(take(next, gh), `${name} 已经在这里了。`)
    await host.query(`insert into atelier_next.syncs(d) values ('{"n":1}')`)
    await new Promise((done) => setTimeout(done, 1000)) // a folder is called after its second
    const told: string[] = []
    const later = await keep(mine, next, (s) => told.push(s), 55782)
    assert(
      told.some((s) => s.endsWith(`KB，别的和 ${name} 一样`)),
      told.join('\n'),
    )
    const rows = (dir: string) => gunzipSync(readFileSync(join(dir, 'next', 'files.jsonl.gz'))).toString()
    eq(rows(later), rows(dir))

    // One that is old goes, but only one of ours, and only after the new one arrived.
    const old = ['20260901-171700', '20260902-171700']
    for (const t of old) copyFileSync(file(name), file(t))
    names.push(...old.reverse())
    const broken: Gh = (...args) =>
      args[0] === 'api' ? gh(...args).replaceAll('sha256:', 'sha256:0') : gh(...args)
    assert.throws(() => put(next, broken), refused(/和这里的不一样，以前的都没动/))
    assert(names.includes('20260902-171700'))
    names.shift()
    said.length = 0
    eq(put(next, gh)[1], '满 30 天的去掉了：20260902-171700')
    eq(said.filter((s) => s.includes('delete')), ['release delete 20260902-171700']) // prettier-ignore
    eq(names, [basename(later), name, '20260901-171700'])

    // One that was cut off does not go there.
    const cut = join(empty(), 'backup')
    cpSync(next, cut, { recursive: true })
    renameSync(join(cut, basename(later)), join(cut, '20991231-000000'))
    rmSync(join(cut, '20991231-000000', 'next', 'files.jsonl.gz'))
    assert.throws(() => put(cut, gh), refused(/不完整/))
    assert.throws(() => put(empty(), gh), refused(/这里没有备份/))
  })
})

test('the watch says what is wrong, once', async (t) => {
  type Answer = [status: number, body: string]
  const index = JSON.stringify({ chapters: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i, {}])), entries: [{}] }) // prettier-ignore
  const well: Record<string, Answer> = {
    '/': [200, '<main id="main">'],
    '/api/next/index.json': [200, index],
    '/api/judge': [401, '{}'],
  }
  let now = well
  const issues: { number: number; title: string; state: string; body: string; said: string[] }[] = []
  const server = createServer((req, res) => {
    let text = ''
    req
      .on('data', (b) => (text += b))
      .on('end', () => {
        const path = req.url!.split('?')[0]
        const send = ([status, body]: Answer) => void res.writeHead(status).end(body)
        if (!path.startsWith('/repos/')) {
          const answer = now[path]
          // Without an answer it is left waiting.
          if (answer) send(answer)
          return
        }
        if (req.headers.authorization !== 'Bearer t') return send([401, '{}'])
        const [, number, more] = /^\/repos\/a\/b\/issues(?:\/(\d+))?(\/comments)?$/.exec(path)!
        const body = text && JSON.parse(text)
        const one = issues.find((i) => i.number === +number)
        if (req.method === 'GET') return send([200, JSON.stringify(issues.filter((i) => i.state === 'open'))])
        if (more) one!.said.push(body.body)
        else if (one) Object.assign(one, body)
        else issues.push({ number: issues.length + 1, state: 'open', said: [], ...body })
        send([201, '{}'])
      })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  t.after(() => (server.closeAllConnections(), server.close()))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const look = () => troubles(site, site + '/api/judge', 300)
  const say = (bad: string[]) => report(bad, 'a/b', 't', site)

  eq(await look(), [])
  now = { ...well, '/': [200, 'parked'], '/api/next/index.json': [503, ''], '/api/judge': [200, '{}'] }
  eq(await look(), [
    '首页：打开的不是网站的页面',
    '总清单：答了 503',
    '审稿接口：不带暗号，该答 401，答了 200',
  ])
  now = { ...well, '/api/next/index.json': [200, '<html>'] }
  eq(await look(), ['总清单：答的内容读不懂'])
  now = { ...well, '/api/next/index.json': [200, '{"chapters":{},"entries":[]}'] }
  eq(await look(), ['总清单：答的内容不全'])
  now = { '/': well['/'], '/api/judge': well['/api/judge'] }
  eq(await look(), ['总清单：0.3 秒没有答完'])
  eq((await troubles('http://127.0.0.1:9', site + '/api/judge', 300))[0], '首页：连不上')

  // Wrong for a moment does not count.
  const some = [['a'], ['a'], []]
  eq([await lasting(async () => some.shift()!, 1), some.length], [[], 0])
  let times = 0
  eq(await lasting(async () => [`${++times}`], 1), ['3'])

  issues.push({ number: 1, title: 'something else', state: 'open', body: '', said: [] })
  eq(await say([]), false)
  eq(await say(['首页：答了 500']), true, 'the first time it fails, and a mail goes out')
  eq(await say(['首页：答了 500']), false, 'and not again')
  eq(issues.map((i) => [i.title, i.state]), [['something else', 'open'], [TITLE, 'open']]) // prettier-ignore
  assert.match(issues[1].body, /^- 首页：答了 500\n/)
  eq(await say([]), false)
  eq([issues[0].state, issues[1].state, issues[1].said], ['open', 'closed', ['好了。']])
  eq(await say(['首页：答了 500']), true, 'another time is another issue')
  eq(issues.length, 3)
  await assert.rejects(report(['x'], 'a/b', 'wrong', site), /GitHub: GET issues.* 401/)
})
