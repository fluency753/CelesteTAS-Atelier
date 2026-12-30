// Files of visitors on a simulator made of paper (tests/paper): what is let in, what is not and why, what the
// fence around it holds, and that nothing of this computer gets out. The real one is not in this repository.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Index, Page } from '../next/api.js'
import { clock, fingerprints, flat, rooms, split, times } from '../next/core.js'
import { simulatedOf, type Event, type Mine, type SentPage } from '../next/desk.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused } from '../scripts/next-build.js'
import { failed, played, waiting } from '../scripts/next-desk.js'
import { CAPS, config, judge, kept, knownOf, lay, play } from '../scripts/next-judge.js'
import { accountSql } from '../scripts/next-online.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { fromFile } from '../server/next-check.js'
import { CHAPTERS, saveOfficial } from '../server/next-official.js'
import { said as inEnglish } from '../server/next-words.js'
import { asSent, retime, told, verdict, withTime, type Ran, type Verdict } from '../server/next-verdict.js'
import { DB, pool } from '../server/store.js'
import { at, change, world } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const paper = fileURLToPath(new URL('paper', import.meta.url))
const python = spawnSync(
  process.platform === 'win32' ? 'python' : 'python3',
  ['-c', 'import sys;print(sys.executable)'],
  {
    encoding: 'utf8',
  },
).stdout.trim()
/** Some builds of Python end at once when there is no memory left, before anybody can say why. */
const greedy = `import resource
resource.setrlimit(resource.RLIMIT_AS, (600_000_000,) * 2)
held = []
try:
    while True: held.append(bytearray(50_000_000))
except MemoryError: held = print(1)`
const catches = process.platform === 'win32' || spawnSync(python, ['-c', greedy]).stdout.length > 0
const FULL = catches ? 'memory' : 'silent'
const folder = mkdtempSync(join(tmpdir(), 'atelier-judge-test-'))
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
const setup = (version = 'paper-1') => {
  mkdirSync(folder, { recursive: true })
  const all = { version, python, program: python, package: paper, cutter: join(paper, 'whole_tas.py') }
  writeFileSync(
    join(folder, 'judge.json'),
    JSON.stringify({ ...all, finder: paper, starts: paper, maps: paper }),
  )
  return config(folder)
}
const c = setup()
/** Small enough to be over soon. */
const caps = { ...CAPS, memory: 600e6, seconds: 3, wait: 120_000 }

/* ---------- what is said about it ---------- */
type Parts = Extract<Ran, { of: number }>['parts']
const part = (more: Partial<Parts[number]> = {}): Parts[number] => ({
  start: 'a',
  stop: 'complete',
  detail: 'Completed',
  room: 'end',
  over: true,
  file: 1000,
  chapter: 900,
  deaths: [],
  leaves: 0,
  rest: '',
  ...more, // prettier-ignore
})
const ran = (...parts: Parts): Ran => ({ of: parts.length, parts, got: [] })
test('a file against the official one', () => {
  const o = ran(part())
  const is = (sent: Ran, says = 3, official = o, kind: '章节计时' | '文件计时' = '章节计时') =>
    verdict('2B', official, sent, says, kind)
  const passed: Verdict = { is: 'passed' }
  eq(is(ran(part({ chapter: 897 }))), passed)
  // Another number is written there, and it is faster all the same: that can be put right.
  eq(is(ran(part({ chapter: 897 })), 2), { is: 'mistimed', says: 2, saves: 3 })
  eq(is(ran(part({ chapter: 897 })), 4), { is: 'mistimed', says: 4, saves: 3 })
  // Not when it is no faster than what it was made on, or when somebody has to look at it anyway.
  eq(is(ran(part({ chapter: 901 }))), { is: 'off', says: 3, saves: -1 })
  eq(is(ran(part({ chapter: 900 }))), { is: 'off', says: 3, saves: 0 })
  eq(is(ran(part({ chapter: 896, leaves: 1 }))), { is: 'off', says: 3, saves: 4 })
  const on = (chapter: number) => verdict('2B', o, ran(part({ chapter })), 7, '章节计时', 5)
  eq([on(894), on(895)], [{ is: 'mistimed', says: 2, saves: 1 }, { is: 'off', says: 2, saves: 0 }]) // prettier-ignore
  // The clock that is written in the file is the one that counts.
  eq(is(ran(part({ file: 997 })), 3, o, '文件计时'), passed)
  eq(is(ran(part({ chapter: 897 })), 3, o, '文件计时'), { is: 'off', says: 3, saves: 0 })
  // Dying: not at all, or where the official one does it too.
  eq(is(ran(part({ chapter: 897, deaths: [['b-01', 7]] }))), { is: 'dead', room: 'b-01', frame: 7 })
  const dies = ran(part({ deaths: [['c-02', 40]] }))
  eq(is(ran(part({ chapter: 897, deaths: [['c-02', 38]] })), 3, dies), passed)
  eq(is(ran(part({ chapter: 897 })), 3, dies), passed, 'without it, and still faster')
  const twice = ran(part({ chapter: 897, deaths: [['b-01', 7], ['c-02', 38]] })) // prettier-ignore
  eq(is(twice, 3, dies), { is: 'dead', room: 'b-01', frame: 7 })
  // How it ends.
  const over = { over: false, chapter: 897 }
  eq(is(ran(part({ ...over, stop: 'done', detail: '', room: 'r-02' }))), { is: 'unfinished', room: 'r-02' })
  const map = part({ stop: 'return_to_map', detail: 'GiveUp', chapter: 100, room: 'r-01' })
  eq(is(ran(map), 800), { is: 'unfinished', room: 'r-01' }, 'leaving early is not faster')
  eq(is(ran(part({ ...over, stop: 'unsupported', detail: 'x', room: 'r-02' }))), unsure('beyond', 'r-02'))
  eq(is({ of: 2, parts: [part({ chapter: 897 })] }), unsure('beyond', 'end'))
  const scene = { over: false, stop: 'cutscene', detail: 'ch9_end_golden', room: 'z' }
  eq(
    is(ran(part({ ...scene, chapter: 897 })), 3, ran(part(scene))),
    passed,
    'both stand before the same scene',
  )
  eq(is(ran(part({ ...scene, room: 'y' })), 3, ran(part(scene))), unsure('beyond', 'y'))
  eq(is(ran(part({ ...scene, chapter: 897, rest: 'x' })), 3, ran(part(scene))), unsure('scene'))
  // Before any other scene both have a part of the chapter left that nobody saw.
  const half = { ...scene, detail: 'x' }
  eq(is(ran(part({ ...half, chapter: 897 })), 3, ran(part(half))), unsure('official'))
  // In as many parts as the official one, from the same places.
  const two = ran(map, part({ start: 'b' }))
  eq(is(ran(map, part({ start: 'b', chapter: 897 })), 3, two), passed)
  eq(is(ran(map, part({ start: 'c', chapter: 897 })), 3, two), unsure('parts'))
  eq(is(ran(part({ chapter: 97 })), 903, two), unsure('parts'))
  // Leaving once more than the official one is a trick that the community does not take.
  const left = ran(part({ leaves: 1 }))
  eq(is(ran(part({ chapter: 897, leaves: 2 })), 3, left), unsure('leaves'))
  for (const leaves of [0, 1]) eq(is(ran(part({ chapter: 897, leaves })), 3, left), passed)
  // One of the two was not played.
  for (const failed of ['cut', 'play', 'memory', 'time'] as const) eq(is({ failed }), unsure(failed))
  eq(is({ failed: 'silent' }), unsure('play'))
  eq(is(ran(part({ chapter: 897 })), 3, { failed: 'cut' }), unsure('official'))
  eq(is(ran(part({ chapter: 897 })), 3, ran(part({ stop: 'done', over: false }))), unsure('official'))
})
test('another time in the last line that tells one, and every other byte as it was', () => {
  const is = (text: string, kind: '章节计时' | '文件计时', n: number, then: string | undefined) =>
    eq(withTime(text, kind, n), then)
  is('1,R\nFileTime: 0:17.000(1000)', '文件计时', 999, '1,R\nFileTime: 0:16.983(999)')
  is('1\r\n #chaptertime :0:01.020 (60) x\r\n\r\n', '章节计时', 59, '1\r\n #chaptertime :0:01.003 (59) x\r\n\r\n') // prettier-ignore
  // Those of other kinds, one half way, and one of a part that is written out further up stay.
  const many = 'FileTime: 0:00.170(10)\nMidwayFileTime: 0:00.051(3)\nFileTime: 0:00.340(20)\n#ChapterTime: 0:00.323(19)\nMidwayFileTime: 0:00.051(3)\n' // prettier-ignore
  is(many, '文件计时', 18, many.replace('0:00.340(20)', '0:00.306(18)'))
  is(many, '章节计时', 18, many.replace('0:00.323(19)', '0:00.306(18)'))
  is('1,R\nFileTime: 0:17.000(1000)', '章节计时', 5, undefined)
})
const unsure = (why: string, room?: string) => ({ is: 'unsure', why, room })
test('a file of another kind has to do what that one is there for', () => {
  type Is = Extract<Ran, { of: number }>
  const o: Is = {
    ...{ of: 1, parts: [part()] },
    got: [['strawberry', 's-1', 4], ['strawberry', 's-1', 5], ['cassette']],
  } // prettier-ignore
  const faster: Is = { ...o, parts: [part({ chapter: 897 })] }
  const is = (id: string, more: Partial<Is>, official: Ran = o) =>
    verdict(id, official, { ...faster, ...more }, 3, '章节计时')
  const passed: Verdict = { is: 'passed' }
  eq(is('3SH', {}), passed)
  const [first, second, tape] = o.got!
  eq(is('3SH', { got: [tape, second] }), { is: 'missing', what: [first] })
  eq(is('3AG', { got: [] }), { is: 'missing', what: [first, second, tape] })
  eq(told(is('3AG', { got: [] })), '少拿了 s-1 的草莓 2 颗、磁带')
  const many = Array.from({ length: 9 }, (_, i): [string, string, number] => ['strawberry', 's-' + i, i])
  eq(told({ is: 'missing', what: many }), '少拿了 s-0 的草莓、s-1 的草莓、s-2 的草莓、s-3 的草莓、s-4 的草莓、s-5 的草莓 等，一共 9 样') // prettier-ignore
  eq(
    told({
      is: 'missing',
      what: [
        ['<b>x</b>', '<i>'],
        ['moon', 'a b c'],
      ],
    }),
    '少拿了 东西、月莓',
  )
  // It is told before the time, which can be wrong as well.
  eq(is('3SH', { got: [], parts: [part({ chapter: 700 })] }).is, 'missing')
  // In the chapters only the time counts. Without the big glitch or without a dash it is not about berries either.
  for (const id of ['3A', '1D']) eq(is(id, { got: [] }), passed, id)
  // No simulator can tell whether that one uses the big glitch. Everything else is told as ever.
  const nmg = is('9NMG', { got: [] })
  eq(nmg, { is: 'unsure', why: 'glitch', saves: 3 })
  eq(told(nmg), '放得到底，快 3 帧；用没用大漏洞要管理员看')
  eq(told(verdict('9NMG', o, faster, 3, '章节计时', 1)), '放得到底，快 2 帧；用没用大漏洞要管理员看')
  eq(is('9NMG', { parts: [part({ chapter: 898 })] }), { is: 'off', says: 3, saves: 2 })
  eq(is('9NMG', { parts: [part({ chapter: 897, deaths: [['n-1', 2]] })] }).is, 'dead')
  eq(is('9NMG', { parts: [part({ chapter: 897, leaves: 1 })] }), unsure('leaves'))
  // Nobody said it.
  const unsaid = { is: 'unsure', why: 'unsaid', room: undefined }
  for (const none of [is('3SH', { got: undefined }), is('3SH', {}, { ...o, got: undefined })])
    eq(none, unsaid)
  eq(is('3A', { got: undefined }), passed)
  // Many of them go back to the map as soon as they have it, and have to do so from the same room.
  const map = (more: object = {}) => ({ parts: [part({ stop: 'return_to_map', detail: 'GiveUp', ...more })] })
  const back: Is = { ...o, ...map() }
  eq(is('3SH', map({ chapter: 897 }), back), passed)
  eq(is('3SH', { ...map({ chapter: 897 }), got: [tape] }, back).is, 'missing')
  eq(is('3SH', map({ chapter: 500, room: 's-1' }), back), { is: 'unfinished', room: 's-1' })
  eq(is('3SH', { parts: [part({ chapter: 897, stop: 'done', over: false })] }, back).is, 'unfinished')
  eq(is('3SH', { parts: [part({ chapter: 897 })] }, back).is, 'unsure', 'to the end instead')
  eq(is('3A', map({ chapter: 897 }), back), { is: 'unsure', why: 'official', room: undefined })
  // She can die in the frame in which she takes the tape, and it is hers: faster than the way back. Not when that
  // costs something, not when it does not get there, and not in a chapter.
  const once: [string, number][] = [['s-1', 299]]
  const dies = is('3SH', { parts: [part({ chapter: 897, deaths: once })] })
  eq(dies, { is: 'passed', died: ['s-1'] })
  eq(told(dies, { ...o, parts: [part({ chapter: 897, deaths: once })] }), '比官方版多死 1 次，在 s-1，东西一样不少，计时对得上') // prettier-ignore
  eq(is('3SH', map({ chapter: 897, deaths: once }), back), { is: 'passed', died: ['s-1'] })
  eq(is('3SH', { parts: [part({ chapter: 897, deaths: once })], got: [tape] }).is, 'missing')
  eq(is('3SH', { parts: [part({ chapter: 897, deaths: once })], got: undefined }), unsure('unsaid'))
  eq(is('3SH', { parts: [part({ chapter: 897, deaths: once, leaves: 1 })] }), unsure('leaves'))
  const dead = { is: 'dead', room: 's-1', frame: 299 }
  eq(is('3SH', map({ chapter: 897, deaths: once, room: 's-1' }), back), dead)
  for (const id of ['3A', '3AG', '1D'])
    eq(is(id, { parts: [part({ chapter: 897, deaths: once })] }), dead, id)
  // Kept states behind the first scene, and at a checkpoint. The time of the file has what was before.
  const from = (id: string, kind: '章节计时' | '文件计时', a: string, b: string) => {
    const at = (start: string, n: number): Is => ({
      of: 1,
      parts: [part({ start, file: n, chapter: n })],
      got: [],
    })
    return verdict(id, at(a, 900), at(b, 897), 3, kind).is
  }
  eq(from('6HC', '文件计时', '6HC.json', '6A.json'), 'passed')
  eq(from('6HC', '章节计时', '6HC.json', '6A.json'), 'unsure')
  eq(from('6A', '文件计时', '6HC.json', '6A.json'), 'unsure')
  eq(from('6HC', '文件计时', 'checkpoints/6A_04.json', 'checkpoints/6A_00.json'), 'unsure')
})
test('what is said about it has nothing in it that a program printed', () => {
  eq(told({ is: 'dead', room: 'b-03', frame: 12 }), '死在 b-03，进房后第 12 帧')
  eq(told({ is: 'off', says: 3, saves: -1 }), '文件里写的是快 3 帧，放出来慢 1 帧')
  eq(told({ is: 'off', says: 3, saves: 0 }), '文件里写的是快 3 帧，放出来一样快')
  for (const room of ['D:\\x\\y', '/srv/x', '<b>', 'a'.repeat(99), '']) {
    const all: Verdict[] = [
      { is: 'dead', room, frame: 1 },
      { is: 'unfinished', room },
      { is: 'unsure', why: 'beyond', room },
    ]
    for (const v of all) assert.match(told(v), /^[\u4e00-\u9fff，]+$/, room)
  }
})
test('a folder with these files, and nothing beside it', () => {
  const dir = join(folder, 'lay', 'in')
  lay(dir, { '1A.tas': ['1,R'], 'x/2A.tas': ['2,L', '3'] })
  eq(
    [readFileSync(join(dir, '1A.tas'), 'utf8'), readFileSync(join(dir, 'x', '2A.tas'), 'utf8')],
    ['1,R', '2,L\n3'],
  )
  for (const path of ['../out.tas', 'x/../../out.tas', join(folder, 'out.tas'), '.', ''])
    assert.throws(() => lay(dir, { [path]: ['1,R'] }), Refused, path)
  eq(readdirSync(join(folder, 'lay')), ['in'])
})
test('where things are: said, and there', () => {
  const at = join(folder, 'other')
  assert.throws(() => config(at), /没有 .*judge\.json/)
  mkdirSync(at)
  const put = (more: object) => writeFileSync(join(at, 'judge.json'), JSON.stringify({ ...c, ...more }))
  put({ maps: join(at, 'nowhere') })
  assert.throws(() => config(at), /地图（文件夹）不在/)
  for (const more of [{ version: '' }, { version: 'a b' }, { starts: 3 }, { extra: 1 }]) {
    put(more)
    assert.throws(() => config(at), Refused, JSON.stringify(more))
  }
  put({})
  eq(config(at).version, 'paper-1')
})

/* ---------- the fence ---------- */
const lines = (...more: string[]) => ['#lvl_r-01', '  10,R', '#lvl_r-02', ...more, '  20,L']
test('a file is played, and what was said about it stays here', async () => {
  const heard: string[] = []
  const run = (tas: string[], reads = {}) =>
    play(c, '1A.tas', { ...reads, '1A.tas': tas }, (s) => heard.push(s), caps)
  const none = hash('[]').slice(0, 16)
  const fine = part({ start: '1A.json', room: 'r-02', file: 118, chapter: 30, rest: none })
  eq(await run(lines()), ran(fine))
  const reads = { 'S.tas': ['#A', '  5', '#B'] }
  eq(
    await run(lines('Read,S,A,B', 'Repeat 3', '  2,J', 'EndRepeat'), reads),
    ran({ ...fine, file: 129, chapter: 41 }),
  )
  eq(await run(lines('#paper die r-02 7')), ran({ ...fine, deaths: [['r-02', 7]] }))
  // What is left when it stops: the same for the same keys, however they are written.
  const left = async (...after: string[]) => {
    const r = await run(lines(...after.map((s) => '#paper after ' + s)))
    return 'failed' in r ? '' : r.parts[0].rest
  }
  const some = await left('3,R,J', '2')
  eq([await left('1,J,R', '2,R,J', '2'), await left('3,R,J', '1', '1')], [some, some])
  for (const other of [['3,R,J'], ['3,R,J', '3'], ['3,R', '2']]) assert.notEqual(await left(...other), some)
  eq(heard, [])
  for (const [order, failed, said] of [
    ['uncut', 'cut', /cannot cut this/],
    ['raise', 'play', /cannot open .*sim\.py/],
    ['eat', FULL, catches ? /MemoryError/ : /./],
    ['spin', 'time', /^$/],
    ['crash', 'silent', /没有回答/],
  ] as const) {
    heard.length = 0
    const start = Date.now()
    eq(await run(lines('#paper ' + order)), { failed }, order)
    assert.match(heard.join('\n'), said, order)
    // Three seconds of the processor take long when the computer is busy, but it is not the clock that ends it.
    assert.ok(Date.now() - start < 110_000, order)
  }
  // Past every check: what the program that cuts it cannot take, or cannot find.
  for (const tas of [[''], ['\u0000\u0001\ufffd'], lines('Read,../../secret,A,B'), lines('Repeat 9')])
    eq(await run(tas), { failed: 'cut' }, tas.join())
  eq(await run(lines('Repeat 100000000', '  1', 'EndRepeat')), { failed: 'memory' })
})
test('one that hangs is ended, with everything it started', async () => {
  const start = Date.now()
  eq(await play(c, '1A.tas', { '1A.tas': lines('#paper hang') }, () => {}, { ...caps, wait: 2500 }), {
    failed: 'time',
  })
  assert.ok(Date.now() - start < 60_000)
})
test('official files are fetched once', async () => {
  const asked: string[] = []
  const get = kept(join(folder, 'official-test'), async (url) => {
    asked.push(url)
    return new Response(url.endsWith('gone.tas') ? 'no' : 'text of ' + url, { status: url.endsWith('gone.tas') ? 404 : 200 }) // prettier-ignore
  })
  const url = (path: string) => `https://raw.githubusercontent.com/a/b/${'0a'.repeat(20)}/${path}`
  for (let i = 0; i < 2; i++)
    eq(await (await get(url('0%20-%20Any%25.tas'))).text(), 'text of ' + url('0%20-%20Any%25.tas'))
  eq(asked.length, 1)
  for (let i = 0; i < 2; i++) eq((await get(url('gone.tas'))).status, 404)
  eq(asked.length, 3, 'what is not there may come')
  await get(url('..%2F..%2F..%2Fx.tas'))
  await get(url('../%2e%2e/y.tas'))
  eq(readdirSync(join(folder, 'official-test')), ['0a'.repeat(20)], 'and nothing leads out of the folder')
  await get('https://github.com/a/b.git/info/refs')
  eq(asked.length, 6)
})

/* ---------- the whole way ---------- */
const repo = world()
const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!
const order = (chapter: string, what: string) => official(chapter).replace(/\n\n/, `\n#paper ${what}\n\n`)
/** One that dies on purpose, one that ends before a scene, and one that cannot be played here. */
repo.commit('Die', { '6B.tas': order('6B', 'die r-02 3') }, at(3))
repo.commit('Scene', { '9.tas': order('9', 'cutscene r-03') }, at(3))
repo.commit('Broken', { '8C.tas': order('8C', 'raise') }, at(3))
repo.commit('Uncut', { '7C.tas': order('7C', 'uncut') }, at(3))
/** The official file with one line of a room some frames shorter, and what the simulator is to do with it. */
function faster(
  chapter: string,
  room: number,
  by: number,
  { nth = 0, paper = '', claim = by, text = official(chapter) } = {},
) {
  const all = split(text)
  const line = all[all.indexOf(`#lvl_r-0${room}`) + 1 + nth].trim()
  const out = change(text, [[line, [line.replace(/^\d+/, (n) => String(+n - by))]]], claim)
  return paper ? out.replace(`#lvl_r-0${room}\n`, `#lvl_r-0${room}\n#paper ${paper}\n`) : out
}

test('files that wait', async (t) => {
  const env = await local(55741)
  await env.pg.createDatabase('hosted')
  const url = (user: string, password: string) =>
    env.url.replace(/\/\/.*@/, `//${user}:${password}@`).replace(/postgres$/, 'hosted')
  const root = pool(env.url.replace(/postgres$/, 'hosted'))
  await root.query(`create role host with login createrole bypassrls password 'host';
    grant create on database hosted to host`)
  await root.end()
  const host = pool(url('host', 'host'))
  /** The account of this computer, which may do no more than it has to. */
  const mine = pool(url('atelier_sync', 'secret'))
  t.after(async () => {
    await Promise.all([mine.end(), host.end()])
    await env.stop()
  })
  for (const file of ['001.sql', '002-next.sql', '003-desk.sql'])
    await host.query(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  await people(new DB(host))
  await host.query(accountSql('secret'))
  const seeds = await repo.record()
  for (const id of CHAPTERS) {
    await saveOfficial(host, id, seeds.chapters[id])
    const ours = { id, ours: [], tested: { sig: '' }, commands: [] }
    await host.query('insert into atelier_next.chapters(id,d) values ($1,$2)', [id, JSON.stringify(ours)])
  }
  await host.query('update atelier_next.state set checked=now(),head=$1', [repo.head])
  await host.query("update atelier_desk.state set mode='open'")

  const origin = 'http://localhost:5174'
  const app = makeApp(new DB(host), origin, users, repo.fetch)
  const cookies = new Map<string, string>()
  const ask = async <T>(who: string, path: string, body?: object, method = body ? 'POST' : 'GET') => {
    const res = await app.request(path[0] === '/' ? path : '/api/next/' + path, {
      method,
      headers: { origin, 'content-type': 'application/json', cookie: cookies.get(who) ?? '' },
      body: body && JSON.stringify(body),
    })
    if (path[0] === '/') cookies.set(who, res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')) // prettier-ignore
    const answer = (res.status < 300 || res.status > 399 ? await res.json() : {}) as T
    return { status: res.status, answer, to: res.headers.get('location') }
  }
  for (const id of ['Lin', 'Kai', 'Admin']) eq((await ask(id, '/api/auth/local', { id })).status, 200)
  const send = async (text: string, who = 'Lin') => {
    const form = { kind: 'tas', by: 'Player C', how: '早几帧就起跳', how_en: 'Jumps a frame earlier', text }
    const { status, answer } = await ask<{ id: string }>(who, 'submissions', form)
    eq(status, 201, JSON.stringify(answer))
    return answer.id
  }
  const row = async (id: string) =>
    (await host.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
  const rev = async () => (await host.query('select rev from atelier_next.state')).rows[0].rev as number
  const run = async (more: Partial<Parameters<typeof judge>[1]> = {}) => {
    const said: string[] = []
    const all = { folder, write: true, say: (s: string) => said.push(s), fetcher: repo.fetch, caps, ...more }
    await judge(mine, all)
    return said
  }
  const page = async (id: string, who = 'Lin') => (await ask<SentPage>(who, `submissions/${id}.json`)).answer
  const listed = async () =>
    (await ask<Index>('', 'index.json?quick=1')).answer.entries.map((e) => e.id).sort()
  const put = (id: string, stage: string, more = '') =>
    host.query(`update atelier_desk.submissions set stage=$2,listed=${stage === 'listed' ? 'now()' : 'null'}${more} where id=$1`, [id, stage]) // prettier-ignore

  await t.test('nothing waits: one row is read, and nothing else', async () => {
    const asked: string[] = []
    const watched = { connect: async () => {
      const sql = await mine.connect()
      return { query: (q: string, v?: unknown[]) => (asked.push(q), sql.query(q, v)), release: () => sql.release() }
    } } as unknown as typeof mine // prettier-ignore
    const said: string[] = []
    await judge(watched, { folder, write: true, say: (s) => said.push(s), fetcher: repo.fetch })
    eq([said, asked.length], [['没有新稿。'], 1])
  })

  const good = await send(faster('2B', 1, 2))
  const dead = await send(faster('2C', 2, 1, { paper: 'die r-02 7' }))
  const short = await send(faster('3B', 2, 1, { paper: 'done r-02' }))
  const less = await send(faster('3C', 2, -1, { claim: 2 }))
  const more = await send(faster('4B', 2, 2, { claim: 1, paper: 'leave' }))
  const trick = await send(faster('5C', 2, 1, { paper: 'leave' }))
  const hungry = await send(faster('4C', 2, 1, { paper: 'eat' }))
  const purpose = await send(faster('6B', 3, 1))
  const scene = await send(faster('9', 1, 1), 'Kai')
  const uncut = await send(faster('7C', 1, 1), 'Kai')
  const lead = (await ask<{ id: string }>('Kai', 'submissions', { kind: 'lead', chapter: '3A', rooms: ['r-02'], how: '再高一点就够到了', how_en: 'A little higher and she gets there', by: 'X' })).answer.id // prettier-ignore
  const reasons = {
    [dead]: ['failed', '死在 r-02，进房后第 7 帧'],
    [short]: ['failed', '按键放完了，没到结尾，停在 r-02'],
    [less]: ['failed', '文件里写的是快 2 帧，放出来慢 1 帧'],
    [more]: ['failed', '文件里写的是快 1 帧，放出来快 2 帧'],
    [hungry]: ['unsure', told({ is: 'unsure', why: catches ? 'memory' : 'play' })],
    [trick]: ['unsure', '保存并退出的次数比官方版多，社区不收这样省的帧，要管理员看'],
    [uncut]: ['unsure', '官方版的这一份，模拟器自己也放不到底，没法比'],
  }
  await t.test('without --write it only says what would happen', async () => {
    const before = (await host.query('select * from atelier_desk.submissions order by id')).rows
    const said = await run({ write: false })
    eq(said.length, 11)
    assert.ok(said.includes(`  ${good}：通过，从头放到尾，没死，计时对得上。会进列表`), said.join('\n'))
    eq((await host.query('select * from atelier_desk.submissions order by id')).rows, before)
  })
  await t.test('the good ones are let in, the others wait with a reason', async () => {
    const was = await rev()
    const said = await run()
    eq(said.length, 10, said.join('\n'))
    eq(said[0], `  ${good}：通过，从头放到尾，没死，计时对得上。进列表了，待实机。`)
    eq(await listed(), [good, purpose, scene].sort())
    eq(await rev(), was + 3, 'what does not show does not count')
    for (const id of [good, purpose, scene]) {
      const { stage, played, rev, log, listed } = await row(id)
      const { at, ...event } = log.at(-1)
      eq(
        [stage, played, rev, event, !!listed],
        ['listed', false, 2, { what: 'listed', sim: 'paper-1' }, true],
      )
      assert.match(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    }
    for (const [id, [is, reason]] of Object.entries(reasons)) {
      const { stage, rev, log } = await row(id)
      eq([stage, rev, log.length], ['waiting', 1, 2], id)
      eq(simulatedOf(log), { is, reason, sim: 'paper-1' }, id)
      const who = id === uncut ? 'Kai' : 'Lin'
      for (const reader of [who, 'Admin'])
        eq((await page(id, reader)).simulated, {
          is,
          reason,
          reason_en: inEnglish(reason as string),
          sim: 'paper-1',
        })
      eq((await ask(who === 'Lin' ? 'Kai' : 'Lin', `submissions/${id}.json`)).status, 404)
      eq((await ask('', id + '.json')).status, 404)
    }
    eq((await row(lead)).log.length, 1, 'a lead has nothing to play')
    const shown = (await ask<Page>('', good + '.json')).answer
    eq([shown.status, shown.download!.replayed, shown.sender], ['unverified', 'simulator', 'Lin'])
    const list = (await ask<Mine>('Lin', 'submissions.json')).answer.items
    eq(list.find((e) => e.id === dead)!.simulated!.reason, reasons[dead][1])
  })
  await t.test('nothing of this computer is in the database or in an answer', async () => {
    const all = JSON.stringify((await host.query('select id,log,d from atelier_desk.submissions')).rows)
    const answers = await Promise.all(Object.keys(reasons).map((id) => page(id, 'Admin')))
    for (const secret of [folder, paper, tmpdir(), 'MemoryError', 'Traceback', 'sim.py', 'whole_tas', python])
      for (const text of [all, JSON.stringify(answers)])
        assert.ok(!text.includes(secret) && !text.includes(JSON.stringify(secret).slice(1, -1)), secret)
    assert.match(
      readFileSync(join(folder, 'judge.log'), 'utf8'),
      new RegExp(`${hungry}\n[^]*(MemoryError|没有回答)`),
    )
  })
  await t.test('once is enough, until it is sent again or the simulator is another one', async () => {
    eq(await run(), ['没有新稿。'])
    const put = {
      kind: 'tas',
      by: 'Player C',
      how: '早几帧就起跳',
      how_en: 'Jumps a frame earlier',
      text: faster('2C', 2, 1),
      rev: 1,
    }
    eq((await ask('Lin', 'submissions/' + dead, put, 'PUT')).status, 200)
    eq((await page(dead)).simulated, undefined)
    eq(await run(), [`  ${dead}：通过，从头放到尾，没死，计时对得上。进列表了，待实机。`])
    setup('paper-2')
    eq((await run()).length, 6)
    eq((await row(short)).log.length, 3)
    eq(simulatedOf((await row(short)).log)!.sim, 'paper-2')
    eq(await run(), ['没有新稿。'])
  })
  await t.test(
    'only the time in it is wrong: the right one is put there, and nothing else changes',
    async () => {
      const whole = (id: string) => ask<SentPage>('Lin', `submissions/${id}.json`)
      const get = async (who: string, path: string) => {
        const res = await app.request('/api/next/submissions/' + path, {
          headers: { cookie: cookies.get(who)! },
        })
        return [res.status, res.ok && (await res.text()), res.headers.get('content-disposition')] as const
      }
      const owner = () => pool(url('host', 'host'))
      // It says one frame too few, with the line ends of Windows and something behind the time.
      const text = faster('2A', 2, 3, { claim: 1 }).replace(/\n/g, '\r\n') + '# the end'
      const [said, is] = [times(split(text)), 1].map((x) => (typeof x === 'number' ? x : x['章节计时']!.frames)) // prettier-ignore
      const right = said - 2
      const fixed = text.replace(/ChapterTime: .*\)/, `ChapterTime: ${clock(right)}(${right})`)
      eq([is, text === fixed], [1, false])
      const id = await send(text)
      const was = await row(id)
      const line = `  ${id}：通过，末行计时原来写的 ${said}，放出来是 ${right}，`
      const before = (await host.query('select * from atelier_desk.submissions order by id')).rows
      eq((await run({ write: false, hold: true, owner }))[0], line + '会改过来。会等着算快几帧')
      eq((await host.query('select * from atelier_desk.submissions order by id')).rows, before)
      // The account of this computer may not do that.
      await assert.rejects(run({ hold: true }), /有 1 份没核完/)
      eq(await row(id), was)
      eq(await run({ hold: true, owner }), [line + '改过来了。等着算快几帧，先不公开。'])

      const now = await row(id)
      const { entry, ...rest } = now.d
      const { entry: old, ...kept } = was.d
      eq({ ...rest, bytes: 0 }, { ...kept, bytes: 0 })
      const { frames, download, ...same } = entry
      eq(same, (({ frames, download, ...e }) => e)(old))
      eq([old.frames, frames, download.frames, download.time, download.sha], [1, 3, right, clock(right), hash(fixed)]) // prettier-ignore
      eq([gunzipSync(now.body).toString(), now.sha, now.rev, now.stage, now.sent], [fixed, hash(fixed), 2, 'waiting', was.sent]) // prettier-ignore
      const time = { was: said, is: right, sha: hash(text) }
      const at = now.log.at(-1).at
      eq(now.log, [...was.log, { at, what: 'retimed', sim: 'paper-2', time }, { at, what: 'passed', sim: 'paper-2' }]) // prettier-ignore

      // Whoever sent it reads that, and still has the file. Nothing was sent back.
      const { answer: page } = await whole(id)
      const link = `${origin}/api/next/submissions/${id}/sent.tas`
      eq([page.retimed, page.reason, page.simulated!.is, page.text], [{ was: said, is: right, url: link }, undefined, 'passed', fixed]) // prettier-ignore
      eq([page.entry!.download!.replayed, page.entry!.pending], ['simulator', true])
      const { items } = (await ask<Mine>('Lin', 'submissions.json')).answer
      eq(items.find((e) => e.id === id)!.retimed!.is, right)
      for (const who of ['Lin', 'Admin']) {
        eq(await get(who, id + '/sent.tas'), [200, text, 'attachment; filename="2A_r-02_1f.tas"'])
        eq(await get(who, id + '/file.tas'), [200, fixed, 'attachment; filename="2A_r-02_3f.tas"'])
      }
      eq([(await get('Kai', id + '/sent.tas'))[0], (await get('Kai', id + '/file.tas'))[0]], [404, 404])
      // The page that was open before that does not write over it.
      const form = { kind: 'tas', by: 'C', how: '早几帧就起跳', how_en: 'Jumps a frame earlier', text }
      eq((await ask('Lin', 'submissions/' + id, { ...form, rev: 1 }, 'PUT')).status, 409)

      // Whoever runs it in the real game knows it from the list.
      const to = join(folder, 'waiting-' + id)
      await waiting(mine, to)
      const list: any[] = JSON.parse(readFileSync(join(to, '清单.json'), 'utf8'))
      const one = list.find((e) => e.编号 === id)
      assert.ok(list.length > 1 && list.every((e) => e === one || e.改过计时 === null))
      eq([one.改过计时, one.计时.帧], [{ 原来: said, 改成: right, 'SHA-256': hash(text) }, right])
      assert.match(
        readFileSync(join(to, '清单.txt'), 'utf8'),
        new RegExp(`，原来写的 ${said}，照模拟器改的\n`),
      )

      // Once more, by another simulator that takes one frame more: what was sent stays what was sent.
      const known = { ...(await knownOf(host, repo.fetch)), on: null }
      const made = await fromFile(fixed, { chapter: '2A' }, known)
      const second = (await retime(now, { made }, { says: 3, saves: 2 }, known))!
      eq(second.time, { was: said, is: right + 1, sha: hash(text) })
      const log = [...now.log, { at, what: 'retimed', sim: 'paper-3', time: second.time }]
      eq(asSent(second.body, '章节计时', log).toString(), text)
      eq(
        await retime(now, { made }, { says: 3, saves: 0 }, known),
        undefined,
        'the site does not take that one',
      )
      // Sent once more, that is all over.
      eq((await ask('Lin', 'submissions/' + id, { ...form, text: fixed, rev: 2 }, 'PUT')).status, 200)
      eq([(await whole(id)).answer.retimed, (await get('Lin', id + '/sent.tas'))[1]], [undefined, fixed])
      eq(await run({ hold: true, owner }), [`  ${id}：通过，从头放到尾，没死，计时对得上。等着算快几帧，先不公开。`]) // prettier-ignore
      await put(id, 'withdrawn')
    },
  )
  await t.test('one that the cloud did not let through is played here when somebody names it', async () => {
    const owner = () => pool(url('host', 'host'))
    const id = await send(faster('2A', 2, 3, { claim: 1 }))
    const no = [{ at: at(1), what: 'tried', reason: '文件里写的是快 1 帧，放出来快 3 帧', sim: 'cloud-x' }]
    await host.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [id, JSON.stringify(no)]) // prettier-ignore
    eq(await run({ owner }), ['没有新稿。'])
    await assert.rejects(run({ owner, only: [id, '2a-nope'] }), /^Error: 待审的文件里没有 2a-nope$/)
    const [said] = await run({ owner, only: [id] })
    assert.match(said, /改过来了。进列表了，待实机。$/)
    const { stage, rev: n, log, d } = await row(id)
    eq([stage, n, log.map((e: Event) => e.what)], ['listed', 2, ['sent', 'tried', 'retimed', 'listed']])
    // It is public with the right time, and what it said is for its sender alone.
    const { answer: shown } = await ask<Page>('', id + '.json')
    eq([shown.frames, shown.download!.frames, shown.download!.replayed], [3, d.entry.download.frames, 'simulator']) // prettier-ignore
    assert.ok(!/retimed|sent\.tas/.test(JSON.stringify(shown)))
    // Taken back, nothing of it is left.
    eq((await ask('Lin', `submissions/${id}/withdraw`, { rev: 2 })).status, 200)
    const gone = await row(id)
    eq([gone.body, gone.sha, JSON.stringify(gone.log).includes('sha')], [null, null, false])
    eq((await page(id)).retimed, undefined)
    eq((await ask('Lin', `submissions/${id}/sent.tas`)).status, 404)
  })
  await t.test('a reviewer still decides, on either side', async () => {
    const say = { rev: 1, accept: true }
    eq((await ask('Admin', `submissions/${short}/decision`, say)).status, 200)
    eq(
      (await ask<Page>('', short + '.json')).answer.download!.replayed,
      null,
      'the simulator did not let it in',
    )
    const no = { rev: 2, accept: false, reason: '不够清楚' }
    eq((await ask('Admin', `submissions/${purpose}/decision`, no)).status, 200)
    eq([(await page(purpose)).stage, (await page(purpose)).reason], ['returned', '不够清楚'])
    eq((await ask('', purpose + '.json')).status, 404)
  })
  await t.test('what the database says about a file is not believed', async () => {
    const id = await send(faster('5B', 1, 1), 'Kai')
    const { d, body, sha } = await row(id)
    const set = async (text: string | Buffer | null, more: object = {}, sum?: string) => {
      const file = typeof text === 'string' ? gzipSync(text) : text
      const own = sum ?? (typeof text === 'string' ? hash(text) : sha)
      const log = JSON.stringify([{ at: at(1), what: 'sent' }])
      await host.query(
        `update atelier_desk.submissions set body=$2,sha=$3,d=$4,log=$5,stage='waiting',listed=null where id=$1`,
        [id, file, own, JSON.stringify({ ...d, entry: { ...d.entry, ...more } }), log],
      )
      const start = Date.now()
      const said = await run()
      assert.ok(Date.now() - start < 15_000)
      eq((await row(id)).stage, 'waiting', said.join())
      return simulatedOf((await row(id)).log as Event[])
    }
    const text = faster('5B', 1, 1)
    const label = '#lvl_r-02\n'
    const refused = (reason: RegExp, got?: { is: string; reason?: string }) => {
      eq(got!.is, 'failed')
      assert.match(got!.reason!, reason)
    }
    const kept = { is: 'unsure', reason: '网站记下来的和文件对不上', sim: 'paper-2' }
    // The four that must never cost more than a moment.
    refused(
      /^第 \d+ 行“Repeat,100000000”。这样的行不收/,
      await set(text.replace(label, label + 'Repeat,100000000\n   1\nEndRepeat\n')),
    )
    refused(
      /^第 \d+ 行“Read,\.\.\/\.\.\/\.\.\/secret,1”/,
      await set(text.replace(label, 'Read,../../../secret,1\n' + label)),
    )
    refused(/^和 5B 的哪一版官方文件都差太多/, await set(''))
    refused(/有看不见的字符/, await set('\u0000\u0007\ufffd\u0001'.repeat(500)))
    refused(
      /^Repeat 展开以后太长了/,
      await set(text.replace(label, `${'Repeat 99\n'.repeat(4)}   1\n${'EndRepeat\n'.repeat(4)}${label}`)),
    )
    // What is not the file it was, or not what the site made of it.
    eq(await set(null), kept)
    eq(await set(Buffer.from('no gzip')), kept)
    eq(await set(text, {}, hash('another')), kept)
    eq(await set('\n'.repeat(5e7)), kept, 'small in the database, and large once it is unpacked')
    eq(await set(text, { frames: 5 }), kept)
    eq(await set(text, { rooms: ['r-03'] }), kept)
    eq(await set(text, { after: [['r-01', '0'.repeat(12)]] }), kept)
    // And what others have by now.
    await host.query('update atelier_desk.submissions set body=$2,sha=$3,d=$4 where id=$1', [
      id,
      body,
      sha,
      d,
    ])
    eq((await run()).length, 1)
    await put(id, 'withdrawn')
  })
  await t.test('a broken official file waits without blocking another chapter', async () => {
    const id = await send(faster('8C', 1, 1), 'Kai')
    const other = await send(faster('8B', 1, 1), 'Kai')
    // Even when the clock has not moved, the broken one must come first.
    await host.query("update atelier_desk.submissions set sent=sent-interval '1 second' where id=$1", [id])
    const before = await row(id)
    const untouched = await row(other)
    repo.down = true
    try {
      await assert.rejects(run({ only: [other] }), Refused)
    } finally {
      repo.down = false
    }
    eq(await row(other), untouched)

    // A retry must still report the broken chapter, without judging the good one twice.
    const broken = /连 8C 的官方版都放不了，是模拟器这边的事/
    await assert.rejects(run(), broken)
    const first = await row(other)
    eq(await row(id), before)
    await assert.rejects(run(), broken)
    eq(await row(id), before)
    eq(await row(other), first)
    await put(id, 'withdrawn')
    eq([first.stage, first.rev, first.log.map((e: Event) => e.what)], ['listed', 2, ['sent', 'listed']])
  })
  await t.test(
    'changed while it was played, an account that is blocked, two at once, and the switch',
    async () => {
      const id = await send(faster('8B', 2, 1), 'Kai')
      const say = async (line: string) => assert.match(line, /刚刚变过，下次再核/)
      const slow = async (link: string) => {
        await host.query('update atelier_desk.submissions set rev=rev+1 where id=$1', [id])
        return repo.fetch(link)
      }
      const other = mkdtempSync(join(folder, 'other-'))
      writeFileSync(join(other, 'judge.json'), readFileSync(join(folder, 'judge.json')))
      await run({ say, fetcher: slow, folder: other })
      eq([(await row(id)).stage, (await row(id)).log.length], ['waiting', 1])

      const block = (is: boolean) =>
        host.query(`update atelier.accounts set d=jsonb_set(d,'{suspended}',$1) where id='Kai'`, [String(is)])
      await block(true)
      eq(await run(), ['没有新稿。'])
      await block(false)
      const held = await mine.connect()
      await held.query("select pg_advisory_lock(hashtextextended('desk judge',0))")
      eq(await run(), ['上一次还没核完，这次先不核。'])
      await held.query("select pg_advisory_unlock(hashtextextended('desk judge',0))")
      held.release()
      await host.query("update atelier_desk.state set mode='off'")
      eq(await run(), ['总开关关着，不核。'])
      await host.query("update atelier_desk.state set mode='paused'")
      eq((await run()).length, 1, 'what is there already is still looked at')
      await host.query("update atelier_desk.state set mode='open'")
      eq((await row(id)).stage, 'listed')
    },
  )

  await t.test('a better one of the same person takes its place, and gives it back', async () => {
    const stages = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await row(id)).stage))
    const first = await send(faster('1B', 1, 1))
    await run()
    // In the same room, but not at the same spot. Then of somebody else. Then slower.
    const [beside, theirs] = [
      await send(faster('1B', 1, 3, { nth: 5 })),
      await send(faster('1B', 1, 2), 'Kai'),
    ]
    await run()
    eq(await stages(first, beside, theirs), ['listed', 'listed', 'listed'])
    const better = await send(faster('1B', 1, 4))
    const was = await row(first)
    const said = await run()
    eq(said.at(-1), `  ${first}：同一个人的 ${better} 在同一处省得更多，收起来了，旧网址跳过去。`)
    eq(await stages(first, beside, theirs, better), ['withdrawn', 'listed', 'listed', 'listed'])
    eq(await run(), ['没有新稿。'])
    // Old addresses, for programs and for pages.
    const old = await ask('', first + '.json')
    eq([old.status, old.to], [302, `/api/next/${better}.json`])
    eq((await ask<Index>('', 'index.json?quick=1')).answer.moved, { [first]: better })
    const own = await page(first)
    eq(
      [own.replaced_by, own.can, own.text],
      [better, { edit: false, withdraw: true, decide: false }, faster('1B', 1, 1)],
    )
    eq((await ask('Admin', `submissions/${first}.json`)).status, 404)
    // The better one did not run in the real game: the first is what it was.
    await failed(mine, better, '实机里没接上', true)
    const { log, rev: n, ...back } = await row(first)
    eq({ ...back, log: was.log, rev: was.rev }, was)
    eq([log.at(-1).what, n], ['back', was.rev + 2])
    eq((await ask<Index>('', 'index.json?quick=1')).answer.moved, undefined)
    eq((await ask<Page>('', first + '.json')).answer.download!.replayed, 'simulator')
  })
  await t.test('one that ran in the real game, or is in our file, waits for the better one', async () => {
    const first = await send(faster('1C', 1, 1))
    await run()
    await played(mine, [first], true)
    const better = await send(faster('1C', 1, 2))
    eq((await run()).length, 1)
    eq((await row(first)).stage, 'listed')
    const inOurs = (...sent: string[]) =>
      host.query(`update atelier_next.chapters set d=jsonb_set(d,'{ours}',$1) where id='1C'`, [JSON.stringify([{ sent }])]) // prettier-ignore
    await inOurs(first)
    await played(mine, [better], true)
    eq(await run(), ['没有新稿。'])
    await inOurs(better)
    eq((await run()).length, 1)
    eq((await row(first)).stage, 'withdrawn')
    eq((await row(first)).played, false)
    await inOurs()
    await host.query(`update atelier_next.chapters set d=jsonb_set(d,'{ours}','[]') where id='1C'`)
    // Taken back by its owner: the first is there again, played as it was.
    eq((await ask('Lin', `submissions/${better}/withdraw`, { rev: (await row(better)).rev })).status, 200)
    eq([(await row(first)).stage, (await row(first)).played], ['listed', true])
    eq((await ask<Page>('', first + '.json')).answer.status, 'verified')
  })
  await t.test('one after the other, and one that is deleted while it is put aside', async () => {
    const all = [await send(faster('3B', 1, 1), 'Kai'), await send(faster('3B', 1, 2), 'Kai')]
    await run()
    all.push(await send(faster('3B', 1, 3), 'Kai'))
    await run()
    const [a, b, c] = all
    const moved = async () => (await ask<Index>('', 'index.json?quick=1')).answer.moved
    eq(await moved(), { [a]: c, [b]: c })
    eq((await ask('Kai', `submissions/${b}/withdraw`, { rev: (await row(b)).rev })).status, 200)
    const gone = await row(b)
    eq([gone.stage, gone.body, gone.sha, (await page(b, 'Kai')).entry], ['withdrawn', null, null, null])
    eq(await moved(), { [a]: c, [b]: c })
    eq((await ask('Kai', `submissions/${c}/withdraw`, { rev: (await row(c)).rev })).status, 200)
    eq([(await row(a)).stage, (await row(b)).stage], ['withdrawn', 'withdrawn'])
    eq(await moved(), undefined)
  })
  await t.test('one that was made on our file: only what is new is told', async () => {
    const { commit, date, text: key } = (await row(good)).d.entry.base
    /** Our file, or one that was, with everything the site keeps of it. */
    const mineOf = async (text: string, name: string) => {
      const [body, sha] = [Buffer.from(text), hash(text)]
      await host.query('insert into atelier_next.files(sha,chapter,name,body) values($1,$2,$3,$4)', [sha, '2A', name, body]) // prettier-ignore
      const keys = fingerprints(rooms(flat(split(text))))
      const at = times(split(text))['章节计时']!
      return {
        ...at,
        sha,
        name,
        timing: '章节计时',
        reads: {},
        base: { commit, date, text: key },
        rooms: keys,
      }
    }
    const put = async (ours: object[], older: object[] = []) => {
      const more = JSON.stringify({ ours, older })
      await host.query("update atelier_next.chapters set d=d||$1 where id='2A'", [more])
      await host.query('update atelier_next.state set rev=rev+1')
    }
    const total = times(split(official('2A')))['章节计时']!.frames
    const [text, text2] = [faster('2A', 1, 3), faster('2A', 1, 4)]
    const first = await mineOf(text, '2A.tas')
    await put([first])
    const fine = await send(faster('2A', 2, 2, { text }))
    const wrong = await send(faster('2A', 3, -1, { text, claim: 2 }), 'Kai')
    eq((await row(fine)).d.entry.on.sha, first.sha)
    // Meanwhile ours is another file. They count from the one it was.
    const next = await mineOf(text2, '2A_next.tas')
    await put([next], [{ ...first, keys: first.rooms, rooms: [], at: '' }])
    eq(await run(), [
      `  ${fine}：通过，从头放到尾，没死，计时对得上。进列表了，待实机。`,
      `  ${wrong}：没通过，文件里写的是快 2 帧，放出来慢 1 帧。记下原因了，留在待审。`,
    ])
    const page = (await ask<Page>('', fine + '.json')).answer
    eq([page.rooms, page.frames, page.made_on!.frames], [['r-02'], 2, total - 3])
    // Something better in the same spot, on the file that is ours now. That has the room the way it was.
    const later = await send(faster('2A', 2, 4, { text: text2 }))
    // In a room that is not the same in the two it is something else.
    const third = await mineOf(faster('2A', 2, 5, { text: text2 }), '2A_third.tas')
    await put(
      [third],
      [next, first].map((f) => ({ ...f, keys: f.rooms, rooms: [], at: '' })),
    )
    const more = await send(faster('2A', 2, 6, { text: faster('2A', 2, 5, { text: text2 }) }))
    eq((await row(more)).d.entry.on.sha, third.sha)
    await run()
    const stages = await Promise.all([fine, later, more].map(async (id) => (await row(id)).stage))
    eq(stages, ['withdrawn', 'listed', 'listed'])
    // Nobody knows that file any more.
    const lost = await send(faster('2A', 3, 1, { text }))
    await put([next])
    eq(await run(), [`  ${lost}：没核成，网站记下来的和文件对不上。记下原因了，留在待审。`])
    await host.query('delete from atelier_desk.submissions where id=any($1)', [
      [fine, wrong, later, more, lost],
    ])
    await put([])
  })
  await t.test('held back until somebody has counted what it saves', async () => {
    const id = await send(faster('8A', 1, 1))
    eq(await run({ hold: true }), [`  ${id}：通过，从头放到尾，没死，计时对得上。等着算快几帧，先不公开。`])
    const { stage, log, rev } = await row(id)
    eq([stage, rev, log.at(-1).what, log.at(-1).sim], ['waiting', 1, 'passed', 'paper-2'])
    eq((await ask('', id + '.json')).status, 404)
    eq(await run({ hold: true }), ['没有新稿。'], 'once is enough')
    await host.query('delete from atelier_desk.submissions where id=$1', [id])
  })
  await t.test('whoever runs them in the real game sees which the simulator let in', async () => {
    const dir = join(folder, 'waiting')
    await waiting(mine, dir)
    const list = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8')) as {
      编号: string
      模拟器: string | null
    }[]
    const of = (id: string) => list.find((x) => x.编号 === id)!.模拟器
    eq([of(good), of(short)], ['paper-1', null])
    assert.match(readFileSync(join(dir, '清单.txt'), 'utf8'), /模拟器：从头放到尾过，版本 paper-1\n/)
  })
})
