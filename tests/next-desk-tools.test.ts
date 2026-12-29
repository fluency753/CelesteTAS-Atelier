import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type {
  FilePage,
  HistoryPage,
  Index,
  Page,
  PersonPage,
  RoomWays,
  TextPage,
  Updates,
} from '../next/api.js'
import { split, times } from '../next/core.js'
import type { Form, Sent, SentPage } from '../next/desk.js'
import { people as accounts, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused, build, type Extra } from '../scripts/next-build.js'
import {
  NOT_YET,
  count,
  desk,
  failed,
  played,
  relist,
  spot,
  turn,
  useless,
  waiting,
} from '../scripts/next-desk.js'
import { accountSql, keep, putBack } from '../scripts/next-online.js'
import { fileOf, load, missing, plan, theirsOf, total, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { DB, pool } from '../server/store.js'
import { EXTRA, at as day, change, drawn, folder, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-desk-'))
const refused = (work: Promise<unknown>, what: RegExp) =>
  assert.rejects(work, (e) => e instanceof Refused && what.test(e.message))

const repo = world()
/** 6C and 8C with more rooms than the others that are made up. */
const many = (n: number): [string, string[]] => ['r-0' + n, [`${20 + n},R`, `${10 + n},R,J`]]
const FIVE = [1, 2, 3, 4, 5].map(many)
const NINE = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(many)
/** And a file of another kind that has as many. */
const NMG = NINE.map(([room, l]): [string, string[]] => [room.replace('r', 'n'), l])
const more = { '6C.tas': timed(FIVE), '8C.tas': timed(NINE), '9NMG.tas': timed(NMG) }
repo.commit('More rooms', more, day(1))
/** The official file of a chapter, with the first line of a room some frames shorter. */
function faster(chapter: string, room: string, by: number, sha = repo.head) {
  const text = repo.at(sha, chapter + '.tas')!
  const lines = split(text)
  const line = lines[lines.indexOf('#lvl_' + room) + 1].trim()
  return change(text, [[line, [line.replace(/^\d+/, (n) => String(+n - by))]]], by)
}
/** The official file of 7C got faster in its second room. */
repo.commit('-1f 7C.tas from Ada', { '7C.tas': faster('7C', 'r-02', 1) }, day(2))

test('a file goes into the folder of its number, whatever the database calls the two', () => {
  eq(spot('2b-r-02-u1', '2B_r-02_1f.tas'), '2b-r-02-u1/2B_r-02_1f.tas')
  for (const id of ['..', '../x', '/etc', 'C:\\x', 'con', '2b-r-02/..', '2b-r-02\n', '2B-R-02', '2b.', ''])
    assert.throws(() => spot(id, 'x.tas'), Refused, id)
  const names = {
    '../../x.tas': '_x.tas',
    '..': '_.tas',
    '/etc/passwd': '_etc_passwd.tas',
    'C:\\Windows\\x.tas': 'C_Windows_x.tas',
    'x.tas:hidden': 'x_tas_hidden.tas',
    'x.tas\0.exe': 'x_tas_exe.tas',
    'x. ': 'x_.tas',
    '.tas': '_.tas',
    '': '_.tas',
    'con.tas': '_con.tas',
    NUL: '_NUL.tas',
    'COM1.tas': '_COM1.tas',
    'com¹.tas': 'com_.tas',
    'lpt9.x.tas': 'lpt9_x.tas',
  }
  for (const [name, safe] of Object.entries(names)) eq(spot('2b-r-02-u1', name), '2b-r-02-u1/' + safe, name)
  eq(spot('2b-r-02-u1', 'x'.repeat(9999)).length, 95)
})

test('what visitors sent in: the commands, their account and the backup', async (t) => {
  const env = await local(55721)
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
  // Here the tables come first and the account later. At the end it is the other way round.
  for (const file of ['001.sql', '002-next.sql', '003-desk.sql', '005-people.sql', '006-drawn.sql'])
    await host.query(migration(file))
  await accounts(new DB(host))
  await host.query(accountSql('secret'))
  const seen = (await host.query(accountSql('secret'))) as unknown as { rows: unknown[] }[]
  eq(seen.at(-1)!.rows, [{ old_tables: '16', can_write_old: '0', new_tables: '10' }], 'run twice')

  /* ---------- looking at the tables ---------- */
  /** Something was changed by hand. */
  const later = () => host.query('update atelier_next.state set rev=rev+1')
  const rev = async () => (await host.query('select rev from atelier_next.state')).rows[0].rev as number
  const row = async (id: string) =>
    (await host.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
  /** The way times are written everywhere. */
  const utc = (at: Date) => at.toISOString().slice(0, 19) + 'Z'
  /** Both tables, and where each row is kept: writing the same thing once more would show. */
  const kept = () =>
    Promise.all(
      ['state', 'submissions'].map(async (table) => {
        const columns = 'xmin::text,ctid::text,row_to_json(t)::text as row'
        return (await host.query(`select ${columns} from atelier_desk.${table} t order by 3`)).rows
      }),
    )
  /** For what must not change anything. */
  const quiet = async (work: () => Promise<unknown>) => {
    const before = [await kept(), await rev()]
    await work()
    eq([await kept(), await rev()], before)
  }
  /** The command line itself, as that account. */
  const run = (...args: string[]) => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/next.ts', ...args],
      { encoding: 'utf8', env: { ...process.env, DATABASE_URL: url('atelier_sync', 'secret') } },
    )
    return { said: stdout.trim().split('\n'), error: stderr.trim(), status }
  }

  /* ---------- a sync with --remove, by that account ---------- */
  const seeds = await repo.record()
  /** How much the last sync had to write. */
  let changes = 0
  const sync = async (
    mines: Mine[],
    extra: Partial<Extra> = {},
    before: string[] = [],
    routes = false,
    /** One of another kind: its text, and what the list says about it. */
    kind?: { text: string; row: { 我们: { 文件: string } }; files?: Record<string, string> },
    /** Gets what the command says besides. */
    notes: string[] = [],
  ) => {
    const dir = empty()
    await folder(dir, repo, mines, ['-1f [r-01]: 早 1 帧起跳'])
    // What was ours is put aside there, the way the maintainers of the list do.
    mkdirSync(join(dir, '以前'))
    for (const text of before) {
      const chapter = mines.at(-1)!.chapter
      const name = `${chapter}_${hash(text).slice(0, 12)}.tas`
      writeFileSync(join(dir, '以前', name), text)
      if (!routes) continue
      const about = { 文件: '以前\\' + name, 改自: repo.head, 上线: '2030-01-04 16:34', 换下: '2030-01-04 18:00' } // prettier-ignore
      writeFileSync(
        join(dir, 'routes/index_上一版.json'),
        JSON.stringify([drawn(dir, chapter, text, {}, about)]),
      )
    }
    if (kind) {
      mkdirSync(join(dir, '别的种类'))
      writeFileSync(join(dir, kind.row.我们.文件), kind.text)
      for (const [name, text] of Object.entries(kind.files ?? {})) writeFileSync(join(dir, name), text)
      writeFileSync(join(dir, '别的种类.json'), JSON.stringify({ 稿子: [kind.row] }))
    }
    const have = await load(mine)
    const official = Object.fromEntries(
      Object.keys(seeds.chapters).map((id) => [id, have.official.get(id) ?? seeds.chapters[id]]),
    )
    const known = {
      ...{ entries: [...have.entries.values()], tracks: have.tracks, sent: have.sent },
      ...{ chapters: have.chapters, came: have.came, file: fileOf(mine), theirs: theirsOf(mine) },
    }
    const own = ['4c-r-01', '4c-r-02', '2b-r-01-2', '3c-r-01', '3c-r-02']
    const texts = Object.fromEntries(own.map((id) => [id, { how: '早 1 帧起跳' }]))
    const rows = await build(dir, { ...EXTRA, texts, ...extra }, official, known, repo.textAt)
    notes.push(...rows.notes)
    const p = plan(rows, have, missing(have, seeds))
    changes = total(p)
    await write(mine, p, rows, have, seeds, true)
    return [p.entries.add, p.entries.gone]
  }
  const ours = (room: string): Mine[] => [
    { chapter: '4C', text: faster('4C', room, 1), changes: [{ room, frames: 1 }] },
  ]
  eq(await sync(ours('r-01')), [['4c-r-01'], []])

  /* ---------- the site, and what people do there ---------- */
  const origin = 'http://localhost:5175'
  const app = makeApp(new DB(host), origin, users, repo.fetch)
  const cookies = new Map<string, string>()
  const ask = async <T>(who: string, path: string, body?: object, method = body ? 'POST' : 'GET') => {
    const res = await app.request(path[0] === '/' ? path : '/api/next/' + path, {
      method,
      headers: { origin, 'content-type': 'application/json', cookie: cookies.get(who) ?? '' },
      body: body && JSON.stringify(body),
    })
    const answer = (await res.json()) as T
    if (path[0] === '/') cookies.set(who, res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')) // prettier-ignore
    return { status: res.status, answer }
  }
  const send = async (form: Omit<Form, 'by' | 'how_en'> & Record<string, unknown>) => {
    const more = { by: 'Player C', how_en: 'Jumps a frame earlier' }
    const { status, answer } = await ask<{ id: string }>('Lin', 'submissions', { ...more, ...form })
    eq(status, 201, JSON.stringify(answer))
    return answer.id
  }
  const file = (chapter: string, room: string, by: number) =>
    send({ kind: 'tas', text: faster(chapter, room, by), how: `早 ${by} 帧起跳` })
  const decide = async (id: string, accept: boolean) => {
    const decision = { rev: (await row(id)).rev, accept, reason: '不够清楚' }
    eq((await ask('Admin', `submissions/${id}/decision`, decision)).status, 200)
    return id
  }
  for (const id of ['Lin', 'Admin']) eq((await ask(id, '/api/auth/local', { id })).status, 200)

  await t.test('the main switch', async () => {
    const nothing = ['待审 0，退回 0，撤回 0', '在列表里 0：待实机 0，实机验过 0，线索 0']
    await quiet(async () => {
      eq(await desk(mine), ['总开关：off，关着，网站和没有交稿的时候一样', ...nothing])
      eq(await turn(mine, 'open', false), ['总开关：off -> open，开着，能登录，能交', NOT_YET])
      eq(await turn(mine, 'off', true), ['总开关本来就是 off，不用拨。'])
    })
    const before = await rev()
    eq(run('desk', 'paused', '--online', '--write').said, [
      '库：线上库（127.0.0.1）',
      '总开关：off -> paused，暂停，能登录能看，不收新的',
      '拨好了。',
    ])
    const { said, error, status } = run('desk', 'toString', '--online', '--write')
    eq([said, error, status], [[''], '没有写：总开关只有三档：off、paused、open', 1])
    eq((await turn(mine, 'open', true)).at(-1), '拨好了。')
    eq([(await desk(mine))[0], await rev()], ['总开关：open，开着，能登录，能交', before + 2])
  })

  const two = await decide(await file('5C', 'r-01', 2), true)
  // Only 5A reads another file, and the one made up here is too short to be told apart without it.
  const reads = `d=jsonb_set(d,'{entry,download,needs}','["5S.tas"]')`
  const more = `agent='a_1',listed=listed-interval '1 minute',${reads}`
  await host.query(`update atelier_desk.submissions set ${more} where id=$1`, [two])
  const one = await decide(await file('2B', 'r-01', 1), true)
  const lead = await decide(await send({ kind: 'lead', chapter: '3A', rooms: ['r-02'], how: '再高一点就够到了' }), true) // prettier-ignore
  const unread = await file('2B', 'r-02', 3)
  const back = await decide(await file('2B', 'r-03', 1), false)
  const gone = await file('3B', 'r-01', 1)
  eq((await ask('Lin', `submissions/${gone}/withdraw`, { rev: 1 })).status, 200)

  await t.test('everything a visitor sent in stands at the time it was sent', async () => {
    // The view of a database from before this. Running it again changes nothing, and the account may still read it.
    const old = migration('003-desk.sql').replace(' as video,sent\n', ' as video\n')
    await host.query('drop view atelier_desk.listed')
    await host.query(old)
    await assert.rejects(host.query('select sent from atelier_desk.listed'), /column "sent" does not exist/)
    for (let i = 0; i < 2; i++) {
      const seen = (await host.query(migration('008-sent.sql'))) as unknown as { rows: object[] }[]
      eq(seen.at(-1)!.rows, [{ sent_columns: '1' }])
    }
    await host.query(migration('003-desk.sql'))
    eq((await mine.query('select id from atelier_desk.listed where sent is not null')).rowCount, 3)

    // The first one waited for two hours. The other one was sent after it and let in before it.
    const ids = [one, two]
    const was = await Promise.all(ids.map(row))
    const put = async (id: string, sent: string, listed: string) => {
      const q = 'update atelier_desk.submissions set sent=$2,listed=$3 where id=$1'
      await host.query(q, [id, sent, listed])
    }
    const [first, second] = ['2030-01-06T10:00:00Z', '2030-01-06T11:00:00Z']
    const [late, soon] = ['2030-01-06T12:00:00Z', '2030-01-06T11:00:10Z']
    await put(one, first, late)
    await put(two, second, soon)
    await host.query('update atelier_next.state set rev=rev+1')
    const { entries } = (await ask<Index>('Kai', 'index.json')).answer
    const { batches } = (await ask<Updates>('Kai', 'updates.json')).answer
    const person = (await ask<PersonPage>('Kai', 'people/Lin.json')).answer
    for (const [id, sent] of [
      [one, first],
      [two, second],
    ]) {
      // prettier-ignore
      eq(entries.find((e) => e.id === id)!.uploaded, sent)
      eq((await ask<Page>('Kai', id + '.json')).answer.uploaded, sent)
      eq((await ask<SentPage>('Lin', `submissions/${id}.json`)).answer.entry!.uploaded, sent)
      eq(batches.find((b) => b.add[0]?.id === id)!.at, sent)
    }
    const here = (list: string[]) => list.filter((id) => ids.includes(id))
    eq(here(batches.map((b) => b.add[0]?.id)), [two, one], 'who was first is further down')
    eq(here(person.entries), [two, one])
    // Whether a whole run had it in it goes by when it came into the list.
    const { came } = await load(mine)
    eq([came.get(one), came.get(two)], [late, soon])
    // Ours are where they were: at the sync that brought them.
    const ours = entries.filter((e) => !e.sender)
    assert.ok(ours.length)
    for (const e of ours) {
      const q = "select max(time) as at from atelier_next.syncs where d->'entries'->'add' ? $1"
      eq(e.uploaded, utc((await host.query(q, [e.id])).rows[0].at))
    }
    for (const r of was) await put(r.id, r.sent, r.listed)
    await host.query('update atelier_next.state set rev=rev+1')
  })

  await t.test('files for the real game', async () => {
    eq(run('desk', '--online').said.slice(2), [
      '待审 1，退回 1，撤回 1',
      '在列表里 3：待实机 2，实机验过 0，线索 1',
    ])
    const dir = join(empty(), 'to', 'run')
    await quiet(async () => {
      eq(await waiting(mine, dir), [
        `导出了 2 份，在 ${dir}`,
        `  ${two}：5C r-01，-2f，Lin 交的，SHA-256 ${hash(faster('5C', 'r-01', 2)).slice(0, 12)}`,
        `  ${one}：2B r-01，-1f，Lin 交的，SHA-256 ${hash(faster('2B', 'r-01', 1)).slice(0, 12)}`,
      ])
    })
    eq(readdirSync(dir).sort(), [one, two, '清单.json', '清单.txt'])
    eq([readdirSync(join(dir, one)), readdirSync(join(dir, two))], [['2B_r-01_1f.tas'], ['5C_r-01_2f.tas']])
    const text = faster('5C', 'r-01', 2)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8'))
    const { time, frames } = times(split(text))['章节计时']!
    eq(list[0], {
      编号: two,
      章: '5C',
      房间: ['r-01'],
      省几帧: 2,
      文件: `${two}/5C_r-01_2f.tas`,
      'SHA-256': hash(text),
      计时: { 种类: '章节计时', 时间: time, 帧: frames },
      改自: { 文件: '5C.tas', 提交: repo.commits[0].sha, 日期: day(1), 帧: frames + 2 },
      待算: true,
      照收录版改: null,
      附属文件: ['5S.tas'],
      换自: null,
      改过计时: null,
      模拟器: null,
      说明: '早 2 帧起跳',
      归属: ['Player C'],
      交的人: 'Lin',
      交的时间: utc((await row(two)).sent),
    })
    eq(readFileSync(join(dir, list[0].文件), 'utf8'), text)
    eq(hash(readFileSync(join(dir, list[1].文件))), list[1]['SHA-256'])
    const page = readFileSync(join(dir, '清单.txt'), 'utf8')
    assert.ok(
      page.includes(`\n1. 5C r-01，-2f\n   编号：${two}\n   文件：${two}/5C_r-01_2f.tas\n   计时：${time}`),
    )
    assert.match(
      page,
      /\n   要放在一起：官方那次提交里的 5S\.tas\n   模拟器：没放过，[^\n]*\n   说明：早 2 帧起跳\n   归属：Player C\n   交的人：Lin，\d{4}-\d\d-\d\d \d\d:\d\d:\d\d 交的\n/,
    )

    await refused(waiting(mine, dir), /里已经有东西了/)
    await refused(waiting(mine, join(dir, '清单.txt')), /里已经有东西了/)
    eq(run('waiting', join(dir, 'a'), 'b', '--online').status, 1, 'a path with a space and no quotes')
    eq(readdirSync(dir).length, 4)
  })
  await t.test('files that are not what they should be', async () => {
    const [dir, { d, body }] = [join(empty(), 'x'), await row(one)]
    const set = (d: object, body: Buffer | null) =>
      host.query('update atelier_desk.submissions set d=$2,body=$3 where id=$1', [one, d, body])
    for (const bad of [gzipSync('1,R\n'), Buffer.from('no gzip'), null]) {
      await set(d, bad)
      await refused(waiting(mine, dir), new RegExp(`^${one}：库里的文件和它的 SHA-256 对不上`))
    }
    eq(existsSync(dir), false, 'the others are not copied either')
    // Nothing the database says leads out of the folder, or looks like another line of the list.
    const download = { ...d.entry.download, name: '..\\../../two.tas' }
    await set({ ...d, entry: { ...d.entry, how: '一\n   交的人：\u202eX\u001b[2J', download } }, body)
    eq((await waiting(mine, dir))[0], `导出了 2 份，在 ${dir}`)
    eq([readdirSync(join(dir, one)), readdirSync(join(dir, '..'))], [['_two.tas'], ['x']])
    assert.ok(readFileSync(join(dir, '清单.txt'), 'utf8').includes('\n   说明：一 交的人： X [2J\n'))
    await set(d, body)
  })

  await t.test('played: all of them, or none', async () => {
    const wrong = {
      '2b-r-02-nope': '交来的里没有 2b-r-02-nope',
      [lead]: `${lead} 是线索，不放`,
      [unread]: `${unread} 还没审，不在列表里`,
      [back]: `${back} 退回了，不在列表里`,
      [gone]: `${gone} 撤回了，不在列表里`,
    }
    await quiet(async () => {
      const all = new RegExp('^' + Object.values(wrong).join('；') + '$')
      await refused(played(mine, [one, ...Object.keys(wrong)], true), all)
      const [head, line, end, ...more] = await played(mine, [one], false)
      eq([head, line.split('，SHA')[0], end, more], ['标成实机验过：', `  ${one}：2B r-01，-1f，Lin 交的`, NOT_YET, []]) // prettier-ignore
    })
    eq((await ask<Page>('Kai', one + '.json')).answer.status, 'unverified')
    const [was, before] = [await row(one), await rev()]
    const { said, status } = run('played', one, two, one, '--online', '--write')
    eq([said.length, said.at(-1), status], [5, '标好了。', 0])
    const is = await row(one)
    const { at, ...event } = is.log.at(-1)
    assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    assert.ok(Math.abs(Date.now() - Date.parse(at)) < 60e3)
    eq(event, { what: 'played' })
    eq(is, { ...was, played: true, rev: was.rev + 1, log: [...was.log, is.log.at(-1)] })
    eq([(await row(two)).played, await rev()], [true, before + 1])
    await quiet(() => refused(played(mine, [one], true), new RegExp(`^${one} 已经标过了$`)))
    eq(await waiting(mine, join(empty(), 'x')), ['没有待实机的文件。'])
    eq((await desk(mine))[2], '在列表里 3：待实机 0，实机验过 2，线索 1')
    eq((await ask<Page>('Kai', one + '.json')).answer.status, 'verified', 'the site says so at once')
  })

  await t.test('once played it goes into our file, and stays one entry of theirs', async () => {
    const official = repo.at(repo.head, '2B.tas')!
    const last = split(official)[split(official).indexOf('#lvl_r-02') - 2].trim()
    const more: [string, string[]] = [last, [last.replace(/^\d+/, (n) => String(+n - 1))]]
    /** Theirs and one of ours in the same room of 2B, and a chapter that has nothing but theirs. */
    const both = (sent?: string): Mine[] => [
      ...ours('r-01'),
      {
        chapter: '2B',
        text: change(faster('2B', 'r-01', 1), [more], 1),
        changes: [
          { room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text: faster('2B', 'r-01', 1), by: 'Player C', sent }, // prettier-ignore
          { room: 'r-01', frames: 1, single: 'single/2B_r-01_2_1f.tas', text: change(official, [more], 1) },
        ],
      },
      {
        chapter: '5C',
        text: faster('5C', 'r-01', 2),
        changes: [{ room: 'r-01', frames: 2, by: 'Player C', sent: two }],
      },
    ]
    const played = (is: boolean) =>
      host.query('update atelier_desk.submissions set played=$2 where id=$1', [one, is])
    await quiet(async () => {
      await refused(sync(both()), /^不认识的署名：Player C。是别人在网站上交的，就在清单这一条里写上“编号”$/)
      await refused(sync(both(back)), new RegExp(`^2B r-01：交来的里没有 ${back}，或者它不在列表里$`))
      await refused(sync(both(two)), new RegExp(`^2B r-01：和交来的对不上，${two} 是 5C r-01 -2f$`))
    })
    await played(false)
    await quiet(() =>
      refused(sync(both(one)), new RegExp(`^${one} 还没标成实机验过。先跑 .* played ${one}$`)),
    )
    await played(true)

    const get = async <T>(path: string) => (await ask<T>('Kai', path)).answer
    const before = await kept()
    const { batches: was } = await get<Updates>('updates.json')
    // Drawn in the cloud when they were let in. One that a sync has a route of is not needed any more.
    const drawn = async () => (await host.query('select sha from atelier_desk.drawn order by sha')).rows
    await host.query("insert into atelier_next.tracks(sha,chapter,d) values (repeat('a',12),'2B','{}')")
    await host.query("insert into atelier_desk.drawn(sha,id,d,pieces) select repeat(x,12),$1,'{}','{}' from unnest(array['a','f']) x", [one]) // prettier-ignore
    // A sync that brings nothing but theirs is no news of ours.
    eq(await sync([...ours('r-01'), both()[2]]), [[], []])
    const first = (await get<Updates>('updates.json')).batches
    eq(first.map((b) => [b.at, b.files.length]), was.map((b) => [b.at, b.add[0].id === two ? 1 : b.files.length])) // prettier-ignore
    eq(await sync(both(one)), [['2b-r-01-2'], []], 'theirs has an address already')
    eq(await drawn(), [{ sha: 'f'.repeat(12) }])
    await host.query('delete from atelier_desk.drawn')
    await host.query("delete from atelier_next.tracks where sha=repeat('a',12)")
    const { entries, chapters } = await get<Index>('index.json')
    const mineToo = ['Player A with Model X']
    eq(
      entries.filter((e) => /2B|5C/.test(e.chapter)).map((e) => [e.id, e.status, e.by, e.sender]),
      [
        [one, 'verified', ['Player C'], 'Lin'],
        ['2b-r-01-2', 'verified', mineToo, undefined],
        [two, 'verified', ['Player C'], 'Lin'],
      ],
    )
    eq(
      [chapters['2B'], chapters['5C']].map((c) => [c.fastest.from, c.faster_by, c.fastest.by]),
      [
        ['atelier', 2, 'Player C、Player A with Model X'],
        ['atelier', 2, 'Player C'],
      ],
    )
    // Each frame is told once, under the name of whoever sent it in, and theirs counts first.
    const { batches: news } = await get<Updates>('updates.json')
    const about = (id: string) => news.find((b) => b.add.some((e) => e.id === id))!
    const saved = (id: string) => about(id).files.map((f) => [f.chapter, f.was.frames - f.now.frames])
    eq(news[0].add.map((e) => [e.id, e.by, e.apart]), [['2b-r-01-2', mineToo, undefined]]) // prettier-ignore
    eq([saved('2b-r-01-2'), saved(one), saved(two)], [[['2B', 1]], [['2B', 1]], [['5C', 2]]])
    eq(about(one).files[0].now, about('2b-r-01-2').files[0].was)
    eq([about(one).by, about(two).by], ['Lin', 'Lin'])
    const alone = (list: Updates['batches']) => list.map((b) => (b.sent ? { ...b, files: [] } : b))
    eq(alone(news.slice(1)), was)
    // With the same keys our file stands for it, and that one has a route. In 2B there is more in the room.
    const names = async (id: string) => (await get<Page>(id + '.json')).compare[0].versions.map((v) => v.name)
    eq(await names(two), ['官方版（现在的）', '收录版'])
    eq(await names(one), ['官方版（现在的）', '这处的改法', '收录版'])
    eq((await get<Page>('2b-r-01-2.json')).compare[0].others, [one])

    eq(await sync(both(one)), [[], []])
    eq((await get<Updates>('updates.json')).batches, news, 'told once')

    // Ours can also be on the very line that theirs is on. Then our file has the room in a third form.
    const start = split(official)[split(official).indexOf('#lvl_r-01') + 1].trim()
    const less = (by: number, ...more: string[]): [string, string[]] => [start, [...more, start.replace(/^\d+/, (n) => String(+n - by))]] // prettier-ignore
    const [, theirs] = both(one)
    const meets: Mine = {
      chapter: '2B',
      text: change(official, [less(4, '1,D,X'), more], 4),
      changes: [
        theirs.changes[0],
        {
          room: 'r-01',
          frames: 3,
          single: 'single/2B_r-01_3f.tas',
          text: change(official, [less(3, '1,D'), more], 3),
        },
      ],
    }
    eq(await sync([...ours('r-01'), meets, both(one)[2]]), [[], []])
    const ways = async (id: string) => {
      const { versions, others } = (await get<Page>(id + '.json')).compare[0]
      return [versions.map((v) => v.name), others]
    }
    eq(await ways(one), [['官方版（现在的）', '这处的改法', '收录版'], ['2b-r-01-2']])
    eq(await ways('2b-r-01-2'), [['官方版（现在的）', '收录版'], [one]])
    eq((await get<Index>('index.json')).chapters['2B'].faster_by, 4)
    eq(await sync(both(one)), [[], []])

    // A lead of ours that a visitor made come true says so, once that is played.
    const lead = { id: '1c-r-02-lead', chapter: '1C', rooms: ['r-02'], frames: 1, how: '早 1 帧出房', by: mineToo, at: repo.log('1C.tas')[0].sha } // prettier-ignore
    await quiet(async () => {
      const wrong = /^1c-r-02-lead：写着已经做成，见 \S+，可是没有这一处，或者它还没过实机$/
      await refused(sync(both(one), { leads: [{ ...lead, done_by: back }] }), wrong)
    })
    eq(await sync(both(one), { leads: [{ ...lead, done_by: two }] }), [[lead.id], []])
    eq((await get<Page>(lead.id + '.json')).done_by, two)
    eq((await get<Index>('index.json')).chapters['1C'].state, 'nothing_yet')
    eq(await sync(both(one)), [[], [lead.id]])
    const state = '官方已有：01-08 abcdef0'
    const taken: Mine = { chapter: '2B', text: official, changes: [{ room: 'r-01', frames: 1, state, sent: one }] } // prettier-ignore
    eq(await sync([...ours('r-01'), taken]), [[], ['2b-r-01-2']], 'later the official version has it too')
    eq(await sync(ours('r-01')), [[], []])
    eq(await kept(), before, 'nothing of theirs was touched')
  })

  await t.test('played, while its owner takes it back', async () => {
    const id = await decide(await file('1B', 'r-01', 1), true)
    const [sql, before] = [await host.connect(), await rev()]
    await sql.query('begin')
    await sql.query("update atelier_desk.submissions set stage='withdrawn',listed=null where id=$1", [id])
    const work = refused(played(mine, [id], true), new RegExp(`^${id} 撤回了，不在列表里$`))
    // Until it waits for that row. An account sees only of itself what it waits for.
    const waits = "select count(*)::int as n from pg_stat_activity where wait_event_type='Lock'"
    for (let n = 0; n < 200 && !(await mine.query(waits)).rows[0].n; n++)
      await new Promise((done) => setTimeout(done, 20))
    await sql.query('commit')
    sql.release()
    await work
    eq([(await row(id)).played, await rev()], [false, before])
  })

  await t.test('it does not matter which of theirs was changed last', async () => {
    // A whole run that plays a file of each of the two.
    const dir = empty()
    const put = (name: string, files: Record<string, string>) => {
      mkdirSync(join(dir, name))
      for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file + '.tas'), text)
    }
    const all = { '0 - Any%': 'Read,2B\nRead,5C\n' }
    const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!
    put('before', { ...all, '2B': official('2B'), '5C': official('5C') })
    put('played', { ...all, '2B': faster('2B', 'r-01', 1), '5C': faster('5C', 'r-01', 2) })
    const whole = join(dir, 'whole.json')
    const 稿子 = [{ 稿: '0 - Any%.tas', 官方: 900, 我们: 897 }]
    writeFileSync(whole, JSON.stringify({ 放完: day(4), 官方稿: 'before', 我们的稿: 'played', 稿子 }))
    await sync(ours('r-01'), { whole })
    const inIt = async () => (await load(mine)).chapters.get('any') as unknown as { with: string[] }
    eq((await inIt()).with, [one, two])

    const lying = async () =>
      (await host.query("select id from atelier_desk.listed where kind='tas'")).rows.map((r) => r.id)
    const before = await lying()
    // Where a changed row comes to lie depends on what else has room there, so they are laid out anew.
    const way = before[0] < before.at(-1) ? 'desc' : 'asc'
    await host.query(`create index laid_out on atelier_desk.submissions(id ${way})`)
    await host.query('cluster atelier_desk.submissions using laid_out')
    await host.query('drop index atelier_desk.laid_out')
    assert.notDeepEqual(await lying(), before, 'they come in another order now')
    await sync(ours('r-01'), { whole })
    eq(changes, 0, 'nothing to write')
    eq((await inIt()).with, [one, two])
  })

  await t.test('one that was made on our file', async () => {
    const official = repo.at(repo.head, '3C.tas')!
    const all = split(official)
    const at = (room: string) => all[all.indexOf('#lvl_' + room) + 1].trim()
    const by = (room: string, n: number): [string, string[]] => [
      at(room),
      [at(room).replace(/^\d+/, (k) => String(+k - n))],
    ]
    const first = change(official, [by('r-01', 2), by('r-02', 1)], 3)
    const mines: Mine['changes'] = [
      { room: 'r-01', frames: 2, single: 'single/3C_r-01_2f.tas', text: faster('3C', 'r-01', 2) },
      { room: 'r-02', frames: 1, single: 'single/3C_r-02_1f.tas', text: faster('3C', 'r-02', 1) },
    ]
    eq(await sync([...ours('r-01'), { chapter: '3C', text: first, changes: mines }]), [['3c-r-01', '3c-r-02'], []]) // prettier-ignore
    // They go on in a room that ours had changed, and one frame is theirs.
    const text = change(official, [by('r-01', 3), by('r-02', 1)], 4)
    const id = await decide(await send({ kind: 'tas', text, how: '再早 1 帧起跳' }), true)
    const { entry } = (await row(id)).d
    eq([entry.rooms, entry.frames, entry.on.sha], [['r-01'], 1, hash(first)])

    const dir = join(empty(), 'x')
    await waiting(mine, dir)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as { 编号: string }[]
    const { 房间, 省几帧, 照收录版改, 改自, 计时 } = list.find((x) => x.编号 === id) as unknown as Record<
      string,
      { 帧: number }
    >
    const total = times(all)['章节计时']!.frames
    eq([房间, 省几帧, 照收录版改], [['r-01'], 1, { 文件名: '3C.tas', 'SHA-256': hash(first), 帧: total - 3 }])
    eq([改自.帧, 计时.帧], [total, total - 4])
    assert.match(
      readFileSync(join(dir, '清单.txt'), 'utf8'),
      new RegExp(`照收录版改：3C\\.tas，${total - 3} 帧`),
    )

    // The simulator tells what it saves in ours, and nothing on the site works that out again.
    const c = { id, rooms: ['r-01'], frames: 2, into: hash(first).slice(0, 12), on: hash(first) }
    const tell = (more: object = {}, db = mine, write = false) =>
      count(db, { ...c, ...more }, write, repo.fetch)
    await quiet(async () => {
      eq(await tell(), [
        `  ${id}：3C r-01，-1f`,
        `    写成 3C r-01，-2f，并进去以前是 ${total - 3} 帧`,
        NOT_YET,
      ])
      await refused(tell({ id: gone }), /撤回了，还不能算$/)
      await refused(tell({ id: 'x' }), /^交来的里没有 x，/)
      await refused(tell({ frames: 0 }), /^帧数要是 1 到/)
      await refused(tell({ rooms: ['r-01', 'z-9'] }), /^3C 没有这间房：z-9$/)
      await refused(tell({ rooms: ['r-02'] }), /r-02 他都没改$/)
      await refused(tell({ into: 'f'.repeat(12) }), /^3C 的收录版里没有 f+，/)
      await refused(useless(mine, id, true), /已经公开了，要撤下来用 failed$/)
      await assert.rejects(tell({}, mine, true), /permission denied/)
    })
    const [stored, before] = [await row(id), await rev()]
    eq((await tell({}, host, true)).at(-1), '写好了。')
    const is = await row(id)
    const into = { sha: hash(first), frames: total - 3 }
    eq(is.log.at(-1).what, 'counted')
    const log = [...stored.log, is.log.at(-1)]
    eq(is, { ...stored, d: { ...stored.d, entry: { ...entry, frames: 2, into } }, rev: stored.rev + 1, log })
    eq(await rev(), before + 1)
    const { answer: told } = await ask<Page>('Kai', id + '.json')
    eq(told.merged, { state: 'not_yet', frames: total - 5, was: total - 3, ours: total - 3 })

    // It ran, and is ours from then on, with the entry of ours in the same room beside it.
    const now: Mine = {
      chapter: '3C',
      text,
      changes: [
        ...mines,
        { room: 'r-01', frames: 1, single: 'single/3C_r-01_3f.tas', text: faster('3C', 'r-01', 3), sent: id },
      ],
    }
    const other = new RegExp(`和交来的对不上，${id} 是 3C r-01 -2f`)
    await refused(sync([...ours('r-01'), now], {}, [first]), other)
    eq((await tell({ frames: 1 }, host, true)).at(-1), '写好了。')
    await played(mine, [id], true)
    eq(await sync([...ours('r-01'), now], {}, [first]), [[], []])
    const { answer: index } = await ask<Index>('Kai', 'index.json')
    eq(
      index.entries.filter((e) => e.chapter === '3C').map((e) => [e.id, e.rooms, e.frames]),
      [
        ['3c-r-01', ['r-01'], 2],
        [id, ['r-01'], 1],
        ['3c-r-02', ['r-02'], 1],
      ],
    )
    eq(index.chapters['3C'].faster_by, 4)
    // The file it was made on is not ours any more, and it is still there to be compared with.
    const { answer: page } = await ask<Page>('Kai', id + '.json')
    eq([page.made_on!.frames, page.compare[0].against], [total - 3, 'on'])
    eq(page.merged, { state: 'now', frames: total - 4, was: total - 3, ours: total - 4 })
    await refused(tell({ frames: 1, into: hash(text) }), /帧）里已经有他这一处，并进去以前的是更早的一份$/)
    // Ours in that room is what they went on from. It is still told as it was found, with what came of it.
    const { answer: mineToo } = await ask<Page>('Kai', '3c-r-01.json')
    const shown = (p: Page) => p.compare[0].versions.map((v) => [v.id, v.name])
    eq(shown(mineToo), [['official', '官方版（现在的）'], ['new', '这处的改法'], ['ours', '收录版']]) // prettier-ignore
    // Nobody drew the file with this change alone. Ours was the same there before, and that one can be drawn.
    const drawn = hash(first).slice(0, 12)
    const track = { sha: drawn, made: 'x', labels: { 'r-01': 0 }, rooms: ['r-01'] }
    const later = (q: string, ...v: unknown[]) =>
      host.query(q, v).then(() => host.query('update atelier_next.state set rev=rev+1'))
    eq(mineToo.compare[0].versions[1].text, hash(faster('3C', 'r-01', 2)).slice(0, 12))
    await later('insert into atelier_next.tracks(sha,chapter,d) values($1,$2,$3)', drawn, '3C', track)
    const [, way] = (await ask<Page>('Kai', '3c-r-01.json')).answer.compare[0].versions
    eq([way.id, way.name, way.text, way.route?.split('-')[0]], ['new', '这处的改法', drawn, drawn])
    eq(mineToo.compare[0].start, 0, 'nothing of the others is before it')
    await later('delete from atelier_next.tracks where sha=$1', drawn)
    const { answer: beside } = await ask<Page>('Kai', '3c-r-02.json')
    eq(shown(beside), [['official', '官方版（现在的）'], ['new', '收录版']]) // prettier-ignore
    const { answer: there } = await ask<TextPage>('Kai', `text/3c/${hash(first).slice(0, 12)}.json`)
    eq(there.lines, split(first))
    eq(await sync(ours('r-01')), [[], ['3c-r-01', '3c-r-02']])
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('one of another kind, on its way into our file of that kind', async () => {
    const [official, line] = [repo.at(repo.head, '3HC.tas')!, '40,R']
    const text = change(official, [[line, ['38,R']]], 2)
    const id = await decide(await send({ kind: 'tas', text, how: '早 2 帧出房' }), true)
    // Of the frames that are ours in it already nobody has a file here, so their number says what it was.
    const c = { id, rooms: ['h-01'], frames: 2, into: '297', on: 'official' }
    await quiet(() => refused(count(host, { ...c, into: '29x' }, true, repo.fetch), /收录版里没有 29x/))
    const said = await count(host, c, true, repo.fetch)
    assert.match(said[1], /写成 3HC h-01，-2f，并进去以前是 297 帧/)
    eq((await row(id)).d.entry.into, { frames: 297 })
    const chapter = await decide(await file('7B', 'r-01', 1), true)
    const other = { ...c, id: chapter, rooms: ['r-01'], frames: 1 }
    await quiet(() => refused(count(host, other, true, repo.fetch), /收录版里没有 297/))
    const dir = empty()
    await waiting(host, dir)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as Record<string, unknown>[]
    const { 章, 附属文件 } = list.find((x) => x.编号 === id)!
    eq([章, 附属文件], ['3HC', ['3A.tas']])

    const clockOf = (s: string) => {
      const [, time, frames] = /FileTime: ([\d:.]+)\((\d+)\)/.exec(s)!
      return { 种类: '文件计时', 时间: time, 帧: +frames }
    }
    const row3 = (sent?: string) => ({
      稿: '3HC',
      用谁的房间图: '3A',
      官方: { 计时: clockOf(official), 'SHA-256': hash(official) },
      我们: { 计时: clockOf(text), 文件名: '3HC.tas', 文件: '别的种类/3HC.tas', 'SHA-256': hash(text), 比官方快几帧: 2 }, // prettier-ignore
      改动: [{ 房间: 'h-01', 帧: 2, 谁找到的: 'Player C', 说明: '早出房', 状态: '在用', 也用在: [], 编号: sent }], // prettier-ignore
      核对: { 实机: '通过 2030-01-04' },
    })
    await played(host, [id], true)
    eq(await sync(ours('r-01'), {}, [], false, { text, row: row3(id) }), [[], []])
    const { answer: index } = await ask<Index>('Kai', 'index.json')
    eq(
      index.other_kinds!.map((e) => [e.id, e.status, e.sender]),
      [[id, 'verified', 'Lin']],
    )
    const { answer: page } = await ask<FilePage>('Kai', 'official/3hc.json')
    eq([page.ours!.faster_by, page.ours!.done, page.file!.name], [2, [id], '3HC.tas'])
    eq((await ask<Page>('Kai', id + '.json')).answer.merged!.state, 'now')

    // What came after that file is not in it: it waits for the real game, and then to be played with the others.
    const lists = async () => {
      const { done, apart, waiting } = (await ask<FilePage>('Kai', 'official/3hc.json')).answer.ours!
      return { done: done.sort(), apart: apart.sort(), waiting }
    }
    const later = await decide(
      await send({ kind: 'tas', text: change(official, [[line, ['37,R']]], 3), how: '再早 1 帧出房' }),
      true,
    )
    eq(await lists(), { done: [id], apart: [], waiting: [later] })
    await played(host, [later], true)
    eq(await lists(), { done: [id], apart: [later], waiting: [] })
    // It was played with something of the chapter before, and that was slower than its own file is now.
    const from3A = await decide(await file('3A', 'r-01', 1), true)
    await played(host, [from3A], true)
    const went = async (frames: number, all: string[]) => {
      const run = { with: all, not: [], run: { frames, at: '2030-01-04T12:00:00Z', official: 300 } }
      await host.query("update atelier_next.chapters set d=d||$1::jsonb where id='3HC'", [
        JSON.stringify(run),
      ])
      await host.query('update atelier_next.state set rev=rev+1')
    }
    // Also one that changes a room of which this file plays only a part, and so with other keys.
    await went(299, [from3A, chapter])
    eq(await lists(), { done: [id], apart: [from3A, chapter, later].sort(), waiting: [] })
    const uses = async () => (await ask<Page>('Kai', from3A + '.json')).answer.also_in
    const [first] = [await uses()]
    eq([first!.done.includes('3HC'), first!.waiting.includes('3HC')], [true, false], 'it did run in there')
    // The other way round: its own change ran alone, and the whole was played without it.
    await went(297, [from3A])
    eq(await lists(), { done: [from3A], apart: [id, later].sort(), waiting: [] })
    eq((await ask<Page>('Kai', id + '.json')).answer.merged!.state, 'now')
    await went(296, [from3A, id])
    eq(await lists(), { done: [from3A, id].sort(), apart: [later], waiting: [] })
    eq(await sync(ours('r-01')), [[], []])
    await host.query('delete from atelier_desk.submissions where id=any($1)', [[id, chapter, later, from3A]])
  })
  await t.test('ours on top of what a visitor sent in, in a file of another kind', async () => {
    const file = (...less: [room: number, line: number, by: number][]) =>
      timed(
        NMG.map(([room, l], n) => [
          room,
          l.map((x, i) =>
            x.replace(/^\d+/, (k) => String(+k - (less.find((y) => y[0] === n && y[1] === i)?.[2] ?? 0))),
          ),
        ]),
      )
    const official = file()
    const clockOf = (s: string) => {
      const { time, frames } = times(split(s))['章节计时']!
      return { 种类: '章节计时', 时间: time, 帧: frames }
    }
    const total = clockOf(official).帧
    type Own = { 房间: string; 帧: number; single?: string; under?: string; 编号?: string }
    const kind = (text: string, list: Own[]) => {
      const name = (o: Own) => `别的种类/9NMG_${o.房间.replaceAll('、', '_')}_${o.帧}f.tas`
      const row = {
        稿: '9NMG',
        用谁的房间图: '9',
        官方: { 计时: clockOf(official), 'SHA-256': hash(official) },
        我们: { 计时: clockOf(text), 文件名: '9NMG.tas', 文件: '别的种类/9NMG.tas', 'SHA-256': hash(text), 比官方快几帧: total - clockOf(text).帧 }, // prettier-ignore
        改动: list.map((o) => ({
          ...{ 房间: o.房间, 帧: o.帧, 编号: o.编号, 说明: '早一点起跳', 状态: '在用', 也用在: [] },
          ...{ 谁找到的: o.编号 ? 'Player C' : '甲会话', 单处文件: o.single && name(o) },
          照收录版: o.under && { 帧: clockOf(o.under).帧, sha256: hash(o.under) },
        })),
        核对: { 实机: '通过 2030-01-04' },
      }
      const files = Object.fromEntries(list.flatMap((o) => (o.single ? [[name(o), o.single]] : [])))
      return { text, row, files }
    }
    const theirs = file([0, 0, 2], [1, 0, 1])
    const id = await decide(await send({ kind: 'tas', text: theirs, how: '两间都早一点' }), true)
    const c = { id, rooms: ['n-01', 'n-02'], frames: 3, into: 'official', on: 'official' }
    eq((await count(host, c, true, repo.fetch)).at(-1), '写好了。')
    await played(host, [id], true)
    const first: Own = { 房间: 'n-01、n-02', 帧: 3, single: theirs, 编号: id }
    eq(await sync(ours('r-01'), {}, [], false, kind(theirs, [first])), [[], []])

    const drawnOnce = hash(theirs).slice(0, 12)
    const track = { sha: drawnOnce, made: 'x', labels: { 'n-02': 0 }, rooms: ['n-02'] }
    await host.query('insert into atelier_next.tracks(sha,chapter,d) values($1,$2,$3)', [drawnOnce, '9NMG', track]) // prettier-ignore

    // Two of ours are put into that one, the first in a room that is theirs already.
    const ourOwn: Own[] = [
      { 房间: 'n-02', 帧: 1, single: file([0, 0, 2], [1, 0, 1], [1, 1, 1]), under: theirs },
      { 房间: 'n-03', 帧: 2, single: file([0, 0, 2], [1, 0, 1], [2, 0, 2]), under: theirs },
    ]
    const both = file([0, 0, 2], [1, 0, 1], [1, 1, 1], [2, 0, 2])
    const ids = ['9nmg-n-02', '9nmg-n-03']
    eq(await sync(ours('r-01'), {}, [], false, kind(both, [first, ...ourOwn])), [ids, []])
    await sync(ours('r-01'), {}, [], false, kind(both, [first, ...ourOwn]))
    eq(changes, 0, 'nothing more to write')
    const page = async (id: string) => (await ask<Page>('Kai', id + '.json')).answer
    const all = await Promise.all([id, ...ids].map(page))
    eq(
      all.map((p) => [p.frames, p.status, p.made_on?.frames, p.download!.frames, p.download!.replayed]),
      [
        [3, 'verified', undefined, total - 3, 'game'],
        [1, 'verified', total - 3, total - 4, 'game'],
        [2, 'verified', total - 3, total - 5, 'game'],
      ],
    )
    eq(all.map((p) => p.merged!.state), ['now', 'now', 'now']) // prettier-ignore
    const [, second, third] = all
    eq(
      [second.sender, second.by, second.alone, second.with],
      [undefined, ['Player A with Model X'], true, []],
    )
    // The lines are those of the file it was put into, and that is what it is held against at first.
    eq(second.changes!.map((x) => [x.room, x.old, x.new]), [['n-02', ['12,R,J'], ['11,R,J']]]) // prettier-ignore
    eq(second.compare.map((r) => [r.room, r.against, r.versions.find((v) => v.id === r.against)?.name]), [['n-02', 'on', '改自的收录版']]) // prettier-ignore
    eq(
      third.compare.map((r) => [r.room, r.against]),
      [['n-03', 'on']],
    )
    const text = async (sha: string) => (await ask<TextPage>('Kai', `text/9nmg/${sha}.json`)).answer.lines
    eq(await text(hash(ourOwn[0].single!).slice(0, 12)), split(ourOwn[0].single!))
    const { answer: whole } = await ask<FilePage>('Kai', 'official/9nmg.json')
    eq([whole.ours!.faster_by, whole.ours!.done], [6, [id, ...ids]])
    eq(whole.versions!.map((v) => [v.change, v.places.map((e) => e.id)]), [[-3, [id]], [-3, ids]]) // prettier-ignore

    // One more on top of that: those before still say what they were made from.
    const last: Own = { 房间: 'n-04', 帧: 1, single: file([0, 0, 2], [1, 0, 1], [1, 1, 1], [2, 0, 2], [3, 0, 1]), under: both } // prettier-ignore
    eq(await sync(ours('r-01'), {}, [], false, kind(last.single!, [first, ...ourOwn, last])), [
      ['9nmg-n-04'],
      [],
    ])
    eq((await Promise.all([...ids, '9nmg-n-04'].map(page))).map((p) => [p.made_on!.frames, p.merged!.state]), [[total - 3, 'now'], [total - 3, 'now'], [total - 6, 'now']]) // prettier-ignore

    // The file of the last one is the whole file, letter by letter. Each of the two has the name of its own.
    const { file: newest, versions } = (await ask<FilePage>('Kai', 'official/9nmg.json')).answer
    const alone = (await page('9nmg-n-04')).download!
    eq([newest!.name, alone.name], ['9NMG.tas', '9NMG_n-04_1f.tas'])
    const called = async (url: string) => {
      const res = await app.request(new URL(url).pathname)
      eq([await res.text(), res.status], [last.single, 200], url)
      return /filename="(.*)"/.exec(res.headers.get('content-disposition')!)![1]
    }
    eq(await called(newest!.url), '9NMG.tas')
    eq(await called(versions!.at(-1)!.file), '9NMG.tas')
    eq(await called(alone.url), '9NMG_n-04_1f.tas')
    const odd = (name: string) => called(alone.url.replace(/[^/]+$/, encodeURIComponent(name)))
    eq(await odd('x"; y.tas'), 'x__ y.tas')
    for (const name of ['x.exe', '.tas', 'x\r\ny.tas', 'x'.repeat(200) + '.tas'])
      eq(await odd(name), '9NMG_n-04_1f.tas', name)
    eq((await host.query("select count(*)::int as n from atelier_next.files where sha=$1", [hash(last.single!)])).rows, [{ n: 1 }]) // prettier-ignore

    // What does not fit holds up only this file: the site keeps what it has.
    const off = async (more: Partial<Own>, why: RegExp) => {
      const said: string[] = []
      const list = [first, ...ourOwn, { ...last, ...more }]
      eq(await sync(ours('r-01'), {}, [], false, kind(last.single!, list), said), [[], []])
      assert.match(said.find((s) => s.startsWith('9NMG ')) ?? '', why)
    }
    await off({ single: undefined }, /先不换，网站上留着原来的：9NMG n-04：写着照收录版改的，要有单处文件$/)
    await off({ under: theirs }, /9NMG n-04 的单处文件里，n-02、n-03 也和收录版（\d+ 帧）不一样$/)
    await off({ under: official }, /网站上没有 \d+ 帧的那份收录版（[0-9a-f]{12}）$/)
    eq((await page('9nmg-n-04')).merged!.state, 'now')
    // What was ours was drawn while it was the one. Nobody draws it anew, and it is still compared with.
    eq((await host.query('select sha from atelier_next.tracks')).rows, [{ sha: drawnOnce }])
    await host.query("delete from atelier_next.entries where chapter='9NMG'")
    await host.query("delete from atelier_next.chapters where id='9NMG'")
    await host.query('delete from atelier_next.tracks')
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })
  for (const command of ['played', 'failed', 'count', 'count 0']) {
    await t.test(command + ': the same number, a different file', async (t) => {
      const id = await decide(await file('8B', 'r-02', 1), true)
      t.after(async () => {
        await host.query('delete from atelier_desk.submissions where id=$1', [id])
      })
      const dir = join(empty(), 'x')
      await waiting(mine, dir)
      const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as Record<string, string>[]
      const old = list.find((item) => item.编号 === id)!['SHA-256']
      eq(old, hash(faster('8B', 'r-02', 1)))

      // The sender replaces it before the results for the exported file come in.
      const why = '第 2 间房对不上'
      await failed(mine, id, why, true)
      const text = faster('8B', 'r-02', 2)
      const form = {
        kind: 'tas',
        text,
        by: 'Player C',
        how: '早 2 帧起跳',
        how_en: 'Jumps two frames earlier',
        rev: (await row(id)).rev,
      }
      eq((await ask('Lin', `submissions/${id}`, form, 'PUT')).status, 200)
      const current = hash(text)
      eq((await row(id)).sha, current)
      assert.notEqual(current, old)
      if (command.startsWith('count')) {
        const event = JSON.stringify({ at: day(4), what: 'passed', sim: 'paper-1' })
        await host.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [id, event])
      } else await decide(id, true)

      const tell = (sha: string, write: boolean) => {
        if (command === 'played') return played(mine, [id], write, sha)
        if (command === 'failed') return failed(mine, id, why, write, sha)
        if (command === 'count 0') return useless(mine, id, write, sha)
        const c = { id, rooms: ['r-02'], frames: 1, into: '官方版', on: '官方版', sha }
        return count(host, c, write, repo.fetch)
      }
      await quiet(async () => {
        const changed = new RegExp(`^${id} 现在的文件是 ${current.slice(0, 12)}，不是 ${old.slice(0, 12)}`)
        await refused(tell(old, true), changed)
        await refused(tell(old.slice(0, 12), false), changed)
        await refused(tell(current.slice(0, 11), true), /SHA-256/)
        eq((await tell(current.slice(0, 12), false)).at(-1), NOT_YET)
        if (command === 'played') await refused(played(mine, [id, one], true, current), /一条/)
      })
      const before = (await row(id)).rev
      await tell(current, true)
      eq((await row(id)).rev, before + 1)
    })
  }

  await t.test('nobody else sees it before it is counted', async () => {
    const id = await file('8B', 'r-02', 2)
    const event = JSON.stringify({ at: day(4), what: 'passed', sim: 'paper-1' })
    const c = { id, rooms: ['r-02'], frames: 1, into: '官方版', on: '官方版' }
    await refused(count(host, c, true, repo.fetch), /还没审，还不能算$/)
    await host.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [id, event])
    const own = async () => (await ask<SentPage>('Lin', `submissions/${id}.json`)).answer
    const waits = await own()
    eq(
      [waits.stage, waits.simulated!.is, waits.pending, waits.entry!.pending],
      ['waiting', 'passed', true, true],
    )
    eq((await ask('Kai', id + '.json')).status, 404)
    const dir = join(empty(), 'x')
    await waiting(mine, dir)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as { 编号: string; 待算: boolean }[]
    eq(
      list.filter((x) => x.编号 === id).map((x) => x.待算),
      [true],
    )
    const saved = await row(id)
    eq((await count(host, c, true, repo.fetch)).at(-1), '写好了。')
    const { answer: p } = await ask<Page>('Kai', id + '.json')
    eq([p.frames, p.pending, p.download!.replayed, p.merged!.state], [1, undefined, 'simulator', 'not_yet'])
    eq(
      (await own()).log.map((e) => e.what),
      ['sent', 'passed', 'counted', 'listed'],
    )
    // Another one that is no faster in ours goes back.
    await host.query('update atelier_desk.submissions set stage=$2,listed=null,log=$3 where id=$1', [id, 'waiting', JSON.stringify(saved.log)]) // prettier-ignore
    eq((await useless(mine, id, true)).at(-1), '退回了。')
    const back = await own()
    eq([back.stage, back.reason], ['returned', '收录版里这一间已经一样快，或者更快，并进来不省帧'])
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('one that puts a room of ours back, on its way into our file', async () => {
    const file = (less: number[]) => timed(FIVE.map(([room, [l, ...more]], n) => [room, [l.replace(/^\d+/, (k) => String(+k - (less[n] ?? 0))), ...more]])) // prettier-ignore
    const [id4, four] = ['6c-r-01-r-02-r-03-r-04', 'r-01、r-02、r-03、r-04']
    const texts = Object.fromEntries(['4c-r-01', id4].map((id) => [id, { how: '四间一起' }]))
    const first = file([1, 1, 1, 1])
    const mines = [{ room: four, frames: 4, single: 'single/6C_r-01_r-02_r-03_r-04_4f.tas', text: first }]
    eq(await sync([...ours('r-01'), { chapter: '6C', text: first, changes: mines }], { texts }), [[id4], []])
    // The fourth room is given back for two frames in the first.
    const text = file([3, 1, 1])
    const id = await decide(await send({ kind: 'tas', text, how: '第四间换回去' }), true)
    const { entry } = (await row(id)).d
    eq([entry.rooms, entry.frames, entry.on.sha], [['r-01', 'r-04'], 1, hash(first)])
    await played(mine, [id], true)
    // Put on the official file it is one room: the other one is like that there.
    const theirs = { frames: 1, single: 'single/6C_r-01_1f.tas', text: file([3]), sent: id }
    const into = (room: string, before = [first]) =>
      sync([...ours('r-01'), { chapter: '6C', text, changes: [...mines, { room, ...theirs }] }], { texts }, before, true) // prettier-ignore
    await refused(into('r-01'), new RegExp(`和交来的对不上，${id} 是 6C r-01、r-04 -1f`))
    eq(await into('r-01、r-04'), [[], []])
    await into('r-01、r-04')
    eq(changes, 0, 'nothing more to write')
    const { answer: index } = await ask<Index>('Kai', 'index.json')
    eq(
      index.entries.filter((e) => e.chapter === '6C').map((e) => [e.id, e.frames, e.official.state]),
      [
        [id4, 4, 'unchanged'],
        [id, 1, 'unchanged'],
      ],
    )
    eq(index.chapters['6C'].faster_by, 5)
    const { compare } = (await ask<Page>('Kai', id4 + '.json')).answer
    const [official, new_, collected] = ['官方版（现在的）', '这处的改法', '收录版']
    eq(
      compare.map((c) => c.versions.map((v) => v.name).filter((n) => n !== '旧版')),
      [
        [official, new_, collected],
        [official, collected],
        [official, collected],
        [official, new_],
      ],
    )
    // The file they went on with can be drawn in both of their rooms, and there it is ours as we found it.
    const old = hash(first).slice(0, 12)
    const { compare: theirsToo } = (await ask<Page>('Kai', id + '.json')).answer
    const routed = (c: RoomWays, id = c.against) => c.versions.find((v) => v.id === id)!.route?.split('-')[0]
    eq(theirsToo.map((c) => routed(c)), [old, old]) // prettier-ignore
    eq([routed(compare[0], 'new'), routed(compare[3], 'new')], [old, old])
    eq(await sync(ours('r-01')), [[], [id4]])
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('a whole file that was made without ours, and is ours now', async () => {
    const file = (less: [room: number, line: number, by: number][]) =>
      timed(
        FIVE.map(([room, l], n) => [
          room,
          l.map((x, i) =>
            x.replace(/^\d+/, (k) => String(+k - (less.find((y) => y[0] === n && y[1] === i)?.[2] ?? 0))),
          ),
        ]),
      )
    const [id3, three] = ['6c-r-01-r-02-r-03', 'r-01、r-02、r-03']
    const texts = { '4c-r-01': { how: '早 1 帧起跳' }, [id3]: { how: '三间一起' } }
    const first = file([[0, 0, 1], [1, 0, 1], [2, 0, 1]]) // prettier-ignore
    const mines = [{ room: three, frames: 3, single: 'single/6C_r-01_r-02_r-03_3f.tas', text: first }]
    eq(await sync([...ours('r-01'), { chapter: '6C', text: first, changes: mines }], { texts }), [[id3], []])
    // Theirs is made on the official one: another line of r-01, and r-04. The other two are official there.
    const text = file([[0, 1, 2], [3, 0, 5]]) // prettier-ignore
    const id = await decide(await send({ kind: 'tas', text, how: '第一间和第四间' }), true)
    const { entry } = (await row(id)).d
    eq([entry.rooms, entry.frames, entry.on], [['r-01', 'r-04'], 7, undefined])
    const all = ['r-01', 'r-02', 'r-03', 'r-04']
    await count(host, { id, rooms: all, frames: 4, into: hash(first), on: 'official' }, true, repo.fetch)
    await played(mine, [id], true)
    const states = async () => {
      const pages = await Promise.all([id, id3].map((id) => ask<Page>('Kai', id + '.json')))
      return pages.map(({ answer }) => answer.merged)
    }
    const total = times(split(timed(FIVE)))['章节计时']!.frames
    eq(await states(), [{ state: 'not_yet', frames: total - 7, was: total - 3, ours: total - 3 }, { state: 'now', ours: total - 3 }]) // prettier-ignore
    const theirs = { room: all.join('、'), frames: 4, single: 'single/6C_r-01_r-04_7f.tas', text }
    const into = (more: object, other = text) =>
      sync([...ours('r-01'), { chapter: '6C', text: other, changes: [...mines, { ...theirs, ...more }] }], { texts }, [first], true) // prettier-ignore
    // Only for what a visitor sent in, and only where our file plays it their way.
    await refused(into({}), /^6C：/)
    await refused(into({ sent: id }, file([[0, 1, 2], [2, 1, 1], [3, 0, 4]])), /^6C：/) // prettier-ignore
    eq(await into({ sent: id }), [[], []])
    await into({ sent: id })
    eq(changes, 0, 'nothing more to write')
    const { answer: index } = await ask<Index>('Kai', 'index.json')
    eq(index.chapters['6C'].faster_by, 7)
    eq(await states(), [{ state: 'now', frames: total - 7, was: total - 3, ours: total - 7 }, { state: 'before', ours: total - 7 }]) // prettier-ignore
    const { answer: page } = await ask<Page>('Kai', id + '.json')
    eq([page.rooms, page.compare.map((c) => c.room)], [all, ['r-01', 'r-04']])
    // On the page of ours it is still our own way that is told, and in the first room theirs is beside it.
    const told = ['new', 'ours']
    const names = (p: Page) =>
      p.compare.map((c) => c.versions.filter((v) => told.includes(v.id)).map((v) => v.name))
    const { answer: old } = await ask<Page>('Kai', id3 + '.json')
    eq(names(old), [['这处的改法', '收录版'], ['这处的改法'], ['这处的改法']])
    eq(names(page), [['收录版'], ['收录版']])
    // Somebody goes on from it, in one room of theirs and in one that they had left alone. That does not bring ours back.
    const next = file([[0, 1, 3], [1, 1, 1], [3, 0, 5]]) // prettier-ignore
    const later = await decide(await send({ kind: 'tas', text: next, how: '前两间再快两帧' }), true)
    const { entry: went } = (await row(later)).d
    eq([went.rooms, went.frames, went.on.sha], [['r-01', 'r-02'], 2, hash(text)])
    await played(mine, [later], true)
    const more = {
      room: 'r-01、r-02',
      frames: 2,
      single: 'single/6C_r-01_r-02_2f.tas',
      text: next,
      sent: later,
    }
    const list = [...mines, { ...theirs, sent: id }, more]
    eq(await sync([...ours('r-01'), { chapter: '6C', text: next, changes: list }], { texts }, [first, text], true), [[], []]) // prettier-ignore
    const now = total - 9
    eq(await states(), [{ state: 'now', frames: total - 7, was: total - 3, ours: now }, { state: 'before', ours: now }]) // prettier-ignore
    const [mineOfThree, theirsOfFour] = (await Promise.all([id3, id].map((id) => ask<Page>('Kai', id + '.json')))).map((p) => names(p.answer)) // prettier-ignore
    eq(mineOfThree, [['这处的改法', '收录版'], ['这处的改法', '收录版'], ['这处的改法']])
    eq(theirsOfFour, [['这处的改法', '收录版'], ['收录版']])
    // The next one puts a room back to how it was before the last, for more in another one, and one more goes on there.
    const [back, files, places] = [[] as string[], [first, text, next], [...list]]
    for (const less of [2, 3]) {
      const file5 = file([[0, 1, 2], [1, 1, 1], [3, 0, 5], [4, 0, less]]) // prettier-ignore
      const one = await decide(await send({ kind: 'tas', text: file5, how: '第五间再快一点' }), true)
      const { entry: e } = (await row(one)).d
      eq([e.rooms, e.frames, e.on.sha], [less === 2 ? ['r-01', 'r-05'] : ['r-05'], 1, hash(files.at(-1)!)])
      await played(mine, [one], true)
      const place = {
        room: e.rooms.join('、'),
        frames: 1,
        single: `single/6C_${less}.tas`,
        text: file5,
        sent: one,
      }
      places.push(place)
      await sync([...ours('r-01'), { chapter: '6C', text: file5, changes: places }], { texts }, files, true)
      files.push(file5)
      back.push(one)
      eq((await states()).map((m) => m!.state), ['now', 'before']) // prettier-ignore
    }
    eq(await sync(ours('r-01')), [[], [id3]])
    await host.query('delete from atelier_desk.submissions where id=any($1)', [[id, later, ...back]])
  })

  await t.test('one that is several changes, each of which works without the others', async () => {
    const file = (less: [room: number, line: number, by: number][]) =>
      timed(
        NINE.map(([room, l], n) => [
          room,
          l.map((x, i) =>
            x.replace(/^\d+/, (k) => String(+k - (less.find((y) => y[0] === n && y[1] === i)?.[2] ?? 0))),
          ),
        ]),
      )
    const total = times(split(timed(NINE)))['章节计时']!.frames
    const [idOwn, two] = ['8c-r-02-r-03', 'r-02、r-03']
    const texts = { '4c-r-01': { how: '早 1 帧起跳' }, [idOwn]: { how: '两间一起' } }
    const first = file([[1, 0, 1], [2, 0, 1]]) // prettier-ignore
    const mines = [{ room: two, frames: 2, single: 'single/8C_r-02_r-03_2f.tas', text: first }]
    eq(await sync([...ours('r-01'), { chapter: '8C', text: first, changes: mines }], { texts }), [
      [idOwn],
      [],
    ])

    // Theirs is made on the official one. Our r-02 is played in another way there, and our r-03 is the official one.
    const text = file([[0, 0, 3], [1, 1, 3], [3, 0, 1]]) // prettier-ignore
    const how = '第一间、第二间和第四间'
    const id = await decide(await send({ kind: 'tas', text, how }), true)
    const all = ['r-01', 'r-02', 'r-03', 'r-04']
    await count(host, { id, rooms: all, frames: 5, into: hash(first), on: 'official' }, true, repo.fetch)
    await played(mine, [id], true)
    const theirs = { single: 'single/8C_r-01_5f.tas', text, sent: id }
    const list = (changes: Mine['changes'], text6 = text): Mine[] => [
      ...ours('r-01'),
      { chapter: '8C', text: text6, changes: [...mines, ...changes] },
    ]
    eq(await sync(list([{ room: all.join('、'), frames: 5, ...theirs }]), { texts }, [first], true), [[], []])
    const shown = async () => {
      const { answer: i } = await ask<Index>('Kai', 'index.json')
      const here = i.entries.filter((e) => e.chapter === '8C' && e.id !== idOwn)
      return { index: i, here: here.map((e): [string, number] => [e.id, e.frames]) }
    }
    const news = async () => (await ask<Updates>('Kai', 'updates.json')).answer.batches
    const of = async () => (await ask<PersonPage>('Kai', 'people/Lin.json')).answer
    const [was, before, person] = [await shown(), await news(), await of()]
    eq(was.here, [[id, 5]])

    // Whoever plays the files finds out that it is three.
    const three: Mine['changes'] = [
      { room: 'r-01', frames: 3, single: 'single/8C_r-01_3f.tas', text: file([[0, 0, 3]]), sent: id, nth: 1 },
      { room: 'r-02、r-03', frames: 1, single: 'single/8C_r-02_1f.tas', text: file([[1, 1, 3]]), sent: id, nth: 2 }, // prettier-ignore
      { room: 'r-04', frames: 1, single: 'single/8C_r-04_1f.tas', text: file([[3, 0, 1]]), sent: id, nth: 3 },
    ]
    const ids = [1, 2, 3].map((n) => `${id}-${n}`)
    eq(await sync(list(three), { texts }, [first], true), [ids, []])
    await sync(list(three), { texts }, [first], true)
    eq(changes, 0, 'nothing more to write')
    const is = await shown()
    eq(is.here, [[ids[0], 3], [ids[1], 1], [ids[2], 1]]) // prettier-ignore
    // Nothing is counted twice, and what was sent in is still told the way it came.
    eq(is.index.chapters, was.index.chapters)
    eq(is.index.count, was.index.count + 2)
    eq(is.index.wholes!.map((w) => [w.id, w.frames, w.pieces]), [[id, 5, ids]]) // prettier-ignore
    eq(await news(), before)
    const now = await of()
    eq([now.saved, now.adopted, now.done], [person.saved, person.adopted, person.done + 2])
    eq(now.entries.filter((e) => e.startsWith(id)).sort(), ids)

    const page = async (id: string) => (await ask<Page>('Kai', id + '.json')).answer
    const [whole, one, second] = [await page(id), await page(ids[0]), await page(ids[1])]
    eq([whole.pieces, whole.how, whole.frames, whole.sent_with], [ids, how, 5, undefined])
    eq(whole.merged, { state: 'now', frames: total - 7, was: total - 2, ours: total - 7 })
    eq(
      whole.compare.flatMap((c) => c.others),
      [idOwn],
    )
    eq(one.sent_with, { whole: id, nth: 1, of: 3 })
    eq([one.sender, one.person, one.by, one.uploaded], [whole.sender, whole.person, whole.by, whole.uploaded])
    eq([one.how, one.status, one.merged], ['和另外 2 条一起交的，说明在总的那一页', 'verified', { state: 'now', ours: total - 7 }]) // prettier-ignore
    eq([one.download!.frames, one.download!.replayed, one.changes!.length], [total - 3, 'game', 1])
    eq([second.rooms, second.compare.map((c) => c.room)], [['r-02', 'r-03'], ['r-02']])
    // Ours in these two rooms is still known to be gone.
    eq((await page(idOwn)).merged!.state, 'before')
    const { answer: h } = await ask<HistoryPage>('Kai', 'history/8c.json')
    eq(
      h.entries.map((e) => e.id).filter((e) => e !== idOwn),
      [id],
      'for whoever sends in the same once more it is what was sent in',
    )

    // When something is off, it stays whole.
    const off = async (changes: Mine['changes'], why: RegExp) => {
      const said: string[] = []
      eq((await sync(list(changes), { texts }, [first], true, undefined, said))[0], [])
      eq((await shown()).here, [[id, 5]])
      assert.match(said.find((s) => s.startsWith(id)) ?? '', why)
      await sync(list(three), { texts }, [first], true)
      eq((await shown()).here, is.here)
    }
    const swap = (n: number, more: object) => three.map((c, i) => (i === n ? { ...c, ...more } : c))
    await off(swap(1, { nth: 4 }), /先不拆，照旧按整条放：第几条要从 1 起连着编，这里是 1、3、4$/)
    await off(swap(1, { room: 'r-02、r-03、r-05' }), /r-05 不在交来的那一份里$/)
    await off(swap(0, { room: 'r-01、r-03' }), /r-03 有两条都写了$/)
    await off(swap(2, { text: file([[3, 0, 1], [4, 0, 1]]) }), /第 3 条（r-04）的单处文件里，r-05 也和官方版不一样$/) // prettier-ignore
    // One of them was put into ours, and not into the official file.
    const onOurs = file([[0, 0, 3], [1, 0, 1], [2, 0, 1]]) // prettier-ignore
    await off(swap(0, { text: onOurs }), /第 1 条（r-01）的单处文件里，r-02、r-03 也和官方版不一样$/)
    await sync(list(swap(0, { text: onOurs, under: first })), { texts }, [first], true)
    const other = await page(ids[0])
    eq([other.made_on!.frames, other.download!.frames, other.frames], [total - 2, total - 5, 3])
    eq(other.changes!.map((c) => c.room), ['r-01']) // prettier-ignore

    // The official version did one of them too: it stays as it was, and the others go on.
    const past = swap(2, { state: '官方已有：上游 0000000', text: '' })
    eq(await sync(list(past, file([[0, 0, 3], [1, 1, 3]])), { texts }, [first], true), [[], []]) // prettier-ignore
    eq((await shown()).here, is.here)
    await sync(list(three), { texts }, [first], true)
    // What it saves is counted once more.
    const last = await row(id)
    await host.query(`update atelier_desk.submissions set d=jsonb_set(d,'{entry,frames}','6') where id=$1`, [id]) // prettier-ignore
    await later()
    eq((await shown()).here, [[id, 6]], 'and it was not taken apart anew yet')
    await host.query('update atelier_desk.submissions set d=$2 where id=$1', [id, last.d])
    await later()

    // Taken back it is gone as a whole.
    await ask('Lin', `submissions/${id}/withdraw`, { rev: (await row(id)).rev })
    eq([(await shown()).here, (await shown()).index.wholes], [[], undefined])
    for (const gone of [id, ...ids]) eq((await ask('Kai', gone + '.json')).status, 404)
    const [, gone] = await sync(ours('r-01'))
    eq(gone.sort(), [...ids, idOwn].sort())
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('one from before the official file went on in another room', async () => {
    const theirs = faster('7C', 'r-01', 2, repo.commits[0].sha)
    const id = await decide(await send({ kind: 'tas', text: theirs, how: '早 2 帧起跳' }), true)
    await played(mine, [id], true)
    const { entry } = (await row(id)).d
    eq([entry.rooms, entry.frames, entry.base.commit], [['r-01'], 2, repo.commits[0].sha])
    const changes = [{ room: 'r-01', frames: 2, single: 'single/7C_r-01_2f.tas', text: theirs, sent: id }]
    eq(await sync([...ours('r-01'), { chapter: '7C', text: faster('7C', 'r-01', 2), changes }]), [[], []])
    const { entries, chapters } = (await ask<Index>('Kai', 'index.json')).answer
    eq(
      entries.filter((e) => e.chapter === '7C').map((e) => [e.id, e.rooms, e.frames, e.status]),
      [[id, ['r-01'], 2, 'verified']],
    )
    eq(chapters['7C'].faster_by, 2)
    eq((await row(id)).d.entry, entry, 'and nothing of theirs is written')
    await sync(ours('r-01'))
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('failed: off the list and back, with the reason', async () => {
    const why = '第 3 间房\n对不上'
    await quiet(async () => {
      await refused(failed(mine, one, '  不行  ', true), /原因要 4 到 500 个字，这里是 2 个/)
      await refused(failed(mine, one, '长'.repeat(501), true), /这里是 501 个/)
      for (const id of [lead, unread, back, gone, '2b-r-02-nope'])
        await refused(failed(mine, id, why, true), new RegExp(id))
      eq((await failed(mine, one, why, false)).slice(2), ['  原因：第 3 间房 对不上', NOT_YET])
      eq(run('failed', one, '没有', '引号', '--online', '--write').status, 1)
    })
    // One that was played before, and one that never was.
    for (const id of [one, await decide(unread, true)]) {
      const [was, before] = [await row(id), await rev()]
      await host.query(`insert into atelier_desk.drawn(sha,id,d,pieces) values (left($1,12),$2,'{}','{}')`, [was.sha, id]) // prettier-ignore
      eq(run('failed', id, why, '--online', '--write').said.at(-1), '退回了。')
      eq((await host.query('select from atelier_desk.drawn')).rowCount, 0)
      const is = await row(id)
      const { at, ...event } = is.log.at(-1)
      eq(event, { what: 'failed', reason: '第 3 间房 对不上' })
      const now = { stage: 'returned', played: false, listed: null, rev: was.rev + 1 }
      eq(is, { ...was, ...now, log: [...was.log, is.log.at(-1)] })
      eq(await rev(), before + 1)
      eq((await ask('Kai', id + '.json')).status, 404)
      const { answer } = await ask<SentPage>('Lin', `submissions/${id}.json`)
      eq([answer.stage, answer.reason, answer.can.edit], ['returned', '第 3 间房 对不上', true])
    }
  })

  await t.test('failed by mistake: back on the list, and nothing about it has changed', async () => {
    const was = await row(one)
    eq([was.stage, was.log.at(-1).what], ['returned', 'failed'])
    const listed = await decide(await file('3C', 'r-01', 1), true)
    const refusedBy = await decide(await file('3C', 'r-02', 1), false)
    const waits = await file('3C', 'r-03', 1)
    await quiet(async () => {
      await refused(relist(mine, '2b-r-02-nope', true), /^交来的里没有 2b-r-02-nope$/)
      await refused(relist(mine, listed, true), / 就在列表里，不用放回来$/)
      await refused(relist(mine, waits, true), / 还没审，不用放回来$/)
      await refused(relist(mine, gone, true), / 撤回了，不用放回来$/)
      await refused(relist(mine, refusedBy, true), /，是管理员退的，不放回来$/)
      const said = await relist(mine, one, false)
      eq([said[0], said.at(-1)], ['放回列表，待实机：', NOT_YET])
      assert.match(said[1], new RegExp(`${one}：2B .*，-\\d+f，Lin 交的，SHA-256 ${was.sha.slice(0, 12)}$`))
      assert.match(said[2], /^  \d{4}-\d\d-\d\d \d\d:\d\d:\d\d 退回的，原因写的是：第 3 间房 对不上$/)
      eq(run('relist', one, listed, '--online', '--write').status, 1)
    })
    const before = await rev()
    eq(run('relist', one, '--online', '--write').said.at(-1), '放回来了。')
    const is = await row(one)
    const { at, ...event } = is.log.at(-1)
    eq(event, { what: 'restored' })
    // When it was sent, by whom, the file and all that was written: the same.
    const now = { stage: 'listed', played: false, listed: is.listed, rev: was.rev + 1 }
    eq(is, { ...was, ...now, log: [...was.log, is.log.at(-1)] })
    assert.ok(Date.now() - +is.listed < 60_000)
    eq(await rev(), before + 1)
    eq((await ask<Page>('Kai', one + '.json')).answer.status, 'unverified')
    const own = async () => {
      const { items } = (await ask<{ items: Sent[] }>('Lin', 'submissions.json')).answer
      const { stage, reason, restored } = items.find((e) => e.id === one)!
      const page = (await ask<SentPage>('Lin', `submissions/${one}.json`)).answer
      eq([page.stage, page.reason, page.restored], [stage, reason, restored])
      return [stage, reason, restored]
    }
    eq(await own(), ['listed', undefined, true])
    // It waits for the real game like any other.
    const dir = join(empty(), 'x')
    await waiting(mine, dir)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as { 编号: string }[]
    assert.ok(list.some((e) => e.编号 === one))
    await quiet(() => refused(relist(mine, one, true), /就在列表里/))
    // Off again for a reason, and back: that one counts. Sent again since, it is another file.
    await failed(mine, one, '这回真的没对上', true)
    eq(await own(), ['returned', '这回真的没对上', undefined])
    await relist(mine, one, true)
    await played(mine, [one], true)
    eq(await own(), ['listed', undefined, undefined], 'nobody has to know any more')
    await failed(mine, one, '第 3 间房 对不上', true)
    // Somebody else was let in with the same keys in the meantime.
    const theirs = `insert into atelier_desk.submissions(id,owner,kind,stage,chapter,listed,d,sha,body)
      select '2b-r-01-same','Kai',kind,'listed',chapter,now(),d,sha,body from atelier_desk.submissions where id=$1`
    await host.query(theirs, [one])
    await quiet(() => refused(relist(mine, one, true), / 和列表里的 2b-r-01-same 按键一样，不放回来$/))
    for (const id of ['2b-r-01-same', listed, refusedBy, waits])
      await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })

  await t.test('the account can do no more than that', async () => {
    const no = (q: string) => assert.rejects(mine.query(q), /permission denied|must be owner/, q)
    await quiet(async () => {
      await no(`insert into atelier_desk.submissions(id,owner,kind,chapter,d)
        values ('2b-r-02-mine','Lin','lead','2B','{}')`)
      await no("insert into atelier_desk.state(mode) values ('open')")
      await no("insert into atelier_desk.drawn(sha,id,d,pieces) select 'aaaaaaaaaaaa',id,'{}','{}' from atelier_desk.submissions limit 1") // prettier-ignore
      await no("update atelier_desk.drawn set d='{}'")
      for (const table of ['state', 'submissions'])
        for (const verb of ['delete from', 'truncate', 'drop table'])
          await no(`${verb} atelier_desk.${table}`)
      const open = ['stage', 'played', 'rev', 'listed', 'log']
      const { fields } = await mine.query('select * from atelier_desk.submissions limit 0')
      for (const { name } of fields.filter((f) => !open.includes(f.name)))
        await no(`update atelier_desk.submissions set ${name}=${name}`)
      await no('update atelier_desk.state set singleton=true')
      await no('create table atelier_desk.more(id text)')
      await no('alter table atelier_desk.submissions disable row level security')
    })
  })

  await t.test('a sync never touches it, not even with --remove', async () => {
    const before = await kept()
    eq(await sync(ours('r-02')), [['4c-r-02'], ['4c-r-01']])
    eq(await sync([]), [[], ['4c-r-02']])
    eq(await kept(), before)
  })

  await t.test('a backup has it too, and puts back only what it is asked for', async () => {
    const rows = async () => (await kept()).map((table) => table.map((r) => r.row))
    const syncs = async () =>
      (await host.query('select count(*)::int as n from atelier_next.syncs')).rows[0].n
    const said: string[] = []
    const was = await rows()
    const others = () =>
      Promise.all(
        ['names', 'keepers', 'asks'].map(
          async (t) => (await mine.query(`select row_to_json(t) as row from atelier_desk.${t} t`)).rows,
        ),
      )
    await host.query(`insert into atelier_desk.names values ('Kai','Kai');
      insert into atelier_desk.keepers values ('Admin');
      insert into atelier_desk.asks(id,account,why) values ('ask_1','Kai','想帮忙')`)
    const wereOthers = await others()
    const dir = await keep(mine, empty(), (s) => said.push(s), 55722)
    eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
    eq(said.slice(said.indexOf('新表：') + 11, -3), [
      '  ✓ 总开关：线上 1，备份 1，恢复后 1',
      '  ✓ 交来的东西：线上 7，备份 7，恢复后 7',
      '  ✓ 署名是谁的：线上 1，备份 1，恢复后 1',
      '  ✓ 站长：线上 1，备份 1，恢复后 1',
      '  ✓ 当管理员的申请：线上 1，备份 1，恢复后 1',
      '  ✓ 旧版归档：线上 0，备份 0，恢复后 0',
    ])
    const files = ['asks', 'keepers', 'names', 'state', 'submissions'].map((t) => t + '.jsonl.gz')
    eq(readdirSync(join(dir, 'desk')).sort(), files)

    // Life goes on: something new, something withdrawn, the switch, and a sync.
    await file('2B', 'r-02', 4)
    await ask('Lin', `submissions/${two}/withdraw`, { rev: (await row(two)).rev })
    await turn(mine, 'paused', true)
    await mine.query("insert into atelier_next.syncs(d) values ('{}')")
    const [later, n] = [await kept(), await syncs()]
    await putBack(mine, dir)
    eq([await kept(), await syncs()], [later, n - 1], 'the new tables, and nothing of this')

    await quiet(() => assert.rejects(putBack(mine, dir, 'desk'), /permission denied/))
    const { said: nothing, error, status } = run('restore', dir, '--desk', '--online', '--write')
    assert.match(error, /^没有写：--desk 只能用在这台电脑上的库/)
    eq([nothing, status, await kept()], [[''], 1, later])
    await mine.query("insert into atelier_next.syncs(d) values ('{}')")
    const before = await rev()
    await host.query("delete from atelier_desk.names; update atelier_desk.asks set why='别的'")
    const back = ['  总开关：1', '  交来的东西：7']
    const more = ['  署名是谁的：1', '  站长：1', '  当管理员的申请：1']
    eq(await putBack(host, dir, 'desk'), [...back, ...more])
    eq([await rows(), await rev(), await syncs()], [was, before + 1, n])
    eq(await others(), wereOthers)

    // One that lost a file is not taken. One made before there were these three did not say what it has, and
    // leaves them alone.
    for (const t of ['asks', 'names', 'keepers']) rmSync(join(dir, 'desk', t + '.jsonl.gz'))
    await assert.rejects(putBack(host, dir, 'desk'), /不完整，或者后来改过：desk\/asks/)
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ format: 'atelier.backup/1', files: [] }))
    await host.query('delete from atelier_desk.names')
    eq(await putBack(host, dir, 'desk'), back)
    eq((await others()).map((all) => all.length), [0, 1, 1]) // prettier-ignore
  })

  await t.test('a database that has none of this yet, and gets it after the account', async () => {
    await host.query('drop schema atelier_desk cascade')
    const none = /^库里还没有交稿的表。先跑 migrations\/003-desk\.sql$/
    const dir = join(empty(), 'x')
    await refused(desk(mine), none)
    await refused(turn(mine, 'open', true), none)
    await refused(waiting(mine, dir), none)
    await refused(played(mine, [one], true), none)
    await refused(failed(mine, one, '对不上时间', true), none)
    const { said, error, status } = run('desk', '--online')
    eq([said.length, error.split('\n').length, status], [1, 1, 1])
    assert.match(error, /^没有写：库里还没有交稿的表/)

    const told: string[] = []
    const old = await keep(mine, empty(), (s) => told.push(s), 55723)
    eq([told.filter((s) => s.includes('✗')), existsSync(join(old, 'desk'))], [[], false])
    assert.ok(
      told.includes('  线上还没有放这些的表，跳过：总开关、交来的东西、署名是谁的、站长、当管理员的申请。'),
    )
    assert.match(run('restore', old, '--desk').error, /这份备份里没有交来的东西/)

    await host.query(migration('003-desk.sql'))
    // Between the two the site has some of its tables, and a backup takes those.
    const half = await keep(mine, empty(), () => {}, 55724)
    eq(readdirSync(join(half, 'desk')).sort(), ['state.jsonl.gz', 'submissions.jsonl.gz'])
    await host.query(migration('005-people.sql'))
    eq((await turn(mine, 'open', true)).at(-1), '拨好了。')
    const again = await decide(await file('2B', 'r-01', 1), true)
    eq((await waiting(mine, dir))[0], `导出了 1 份，在 ${dir}`)
    eq((await played(mine, [again], true)).at(-1), '标好了。')
    eq((await failed(mine, again, '对不上时间', true)).at(-1), '退回了。')
  })
})
