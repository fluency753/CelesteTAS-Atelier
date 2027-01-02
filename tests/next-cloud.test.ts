// Files that are played in the cloud as soon as they are sent in, on a simulator made of paper: what is let in at
// once, what it is worth in ours, what waits and why, and that nothing is written down when nobody can tell.
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { FilePage, Index, Page, Piece } from '../next/api.js'
import { baseline } from '../next/baselines.js'
import { clock, fingerprints, flat, rooms, split, times } from '../next/core.js'
import type { Sent, SentPage } from '../next/desk.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { count } from '../scripts/next-desk.js'
import { CAPS, config, judge } from '../scripts/next-judge.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { awake } from '../server/later.js'
import { A_DAY, DRAWING, LOST, cloudOf, put } from '../server/next-cloud.js'
import type { Older, Ours } from '../server/next-data.js'
import { undraw } from '../server/next-drawn.js'
import { cut, type Track } from '../server/next-routes.js'
import { CHAPTERS, saveOfficial } from '../server/next-official.js'
import { DB, pool } from '../server/store.js'
import { cloud, drawnBy, type Drawing } from './next-cloud.js'
import { ROOMS, at, change, route, tas, timed, world } from './next-world.js'
import { put as putRow } from './rows.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const paper = fileURLToPath(new URL('paper', import.meta.url))
const python = spawnSync(
  process.platform === 'win32' ? 'python' : 'python3',
  ['-c', 'import sys;print(sys.executable)'],
  { encoding: 'utf8' },
).stdout.trim()
const folder = mkdtempSync(join(tmpdir(), 'atelier-cloud-test-'))
writeFileSync(
  join(folder, 'judge.json'),
  JSON.stringify({
    ...{ version: 'paper-1', python, program: python, package: paper, cutter: join(paper, 'whole_tas.py') },
    ...{ finder: paper, starts: paper, maps: paper },
  }),
)
const caps = { ...CAPS, memory: 600e6, seconds: 3, wait: 120_000 }
const KEY = 'zqsecret-of-the-cloud'
const sky = await cloud(config(folder), KEY, { caps })

/* ---------- the official files, and ours ---------- */
const repo = world()
const official = (id: string) => repo.at(repo.head, baseline(id)!.path)!
const order = (chapter: string, what: string) => official(chapter).replace(/\n\n/, `\n#paper ${what}\n\n`)
repo.commit('Uncut', { '7C.tas': order('7C', 'uncut') }, at(3))
repo.commit('Scene', { '9.tas': order('9', 'cutscene r-03') }, at(3))
/** 5A reads a part of 5S, and has four rooms of its own. */
{
  const more = ROOMS['5A'].slice(1)
  const put = tas(more, 0).replace(/\nChapterTime.*\n/, '') + '\nRead,5S,Start,End'
  const long = more.flatMap(([, lines]) => lines).reduce((n, l) => n + parseInt(l), 0)
  repo.commit('More rooms', { '5A.tas': change(official('5A').replace('Read,5S,Start,End', put), [], -long) }, at(3)) // prettier-ignore
}
/** A file that is about a berry, the heart and the cassette, one about the golden berry, one that goes back to the map
 *  once it has the cassette, one that nobody can play to its end, and the one without the big glitch. */
{
  const two = (id: string) => timed(ROOMS['1A'].slice(0, 2).map(([, l], i) => [`${id}-0${i}`, l]))
  repo.commit('Two rooms', { '1SHC.tas': two('t'), '9S.tas': two('m'), '9NMG.tas': two('n') }, at(3))
  const say = (id: string, ...what: string[]) => ({
    [baseline(id)!.path]: official(id).replace(
      /\n(?=.*Time: )/,
      `\n${what.map((w) => `#paper ${w}\n`).join('')}`,
    ),
  })
  repo.commit('Other kinds', {
    ...say('3HC', 'berry strawberry r-02 4', 'heart', 'cassette'),
    ...say('3AG', 'berry golden r-02 9'),
    ...say('1SHC', 'cassette', 'return_to_map t-01'),
    ...say('9S', 'unsupported m-00'),
  }, at(3)) // prettier-ignore
}
const frames = (text: string) => Object.values(times(split(text)))[0]!.frames
/** A file with one line of a room some frames shorter, and what the simulator is to do with it. */
function faster(text: string, room: string, by: number, { nth = 0, paper = '', claim = by } = {}) {
  const all = split(text)
  const line = all[all.indexOf('#lvl_' + room) + 1 + nth].trim()
  const out = change(text, [[line, [line.replace(/^\d+/, (n) => String(+n - by))]]], claim)
  return paper ? out.replace(`#lvl_${room}\n`, `#lvl_${room}\n#paper ${paper}\n`) : out
}

const env = await local(55745)
const db = env.db.pool
after(async () => {
  await sky.close()
  await env.stop()
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})
await people(env.db)
const seeds = await repo.record()
for (const id in seeds.chapters) await saveOfficial(db, id, seeds.chapters[id])
await db.query('update atelier_next.state set checked=now(),head=$1', [repo.head])
await db.query("update atelier_desk.state set mode='open'")
/** What is ours of a chapter, the newest first. `claims`: frames it says it saves and does not. */
async function ours(chapter: string, texts: string[] = [], claims = 0) {
  const { now } = seeds.chapters[chapter]
  const files = texts.map((text): Ours => {
    const own = rooms(flat(split(text), Object.fromEntries(now.reads.map((r) => [r, split(repo.at(repo.head, r)!)])), chapter + '.tas')) // prettier-ignore
    const n = frames(text) - claims
    return {
      ...{
        name: chapter + '.tas',
        sha: hash(text),
        timing: now.kind,
        by: 'X',
        sig: '',
        frames: n,
        time: clock(n),
      },
      ...{ rooms: fingerprints(own), reads: now.reads, game: true },
      base: { commit: now.commit, date: at(1), text: now.text, sig: now.sig },
    }
  })
  for (const [i, text] of texts.entries())
    await db.query('insert into atelier_next.files(sha,chapter,name,body) values($1,$2,$3,$4) on conflict do nothing', [files[i].sha, chapter, files[i].name, Buffer.from(text)]) // prettier-ignore
  const [first, ...rest] = files
  const older = rest.map(({ rooms, ...f }): Older => ({ ...f, keys: rooms, rooms: [], at: at(2) }))
  const d = { id: chapter, ours: first ? [first] : [], older, tested: { sig: '' }, commands: [] }
  await db.query('insert into atelier_next.chapters(id,d) values ($1,$2) on conflict(id) do update set d=$2', [chapter, JSON.stringify(d)]) // prettier-ignore
  await db.query('update atelier_next.state set rev=rev+1')
}

/* ---------- the site, with the cloud and without ---------- */
const ORIGIN = 'http://localhost:5180'
/** Here nothing is played before somebody asks for it. By itself: see the end. */
const idle = () => {}
const app = makeApp(env.db, ORIGIN, users, repo.fetch, { url: sky.url, key: KEY }, idle)
const plain = makeApp(env.db, ORIGIN, users, repo.fetch, undefined)
type Who = { cookie?: string; token?: string }
async function signIn(id: string): Promise<Who> {
  const init = { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ id }) } // prettier-ignore
  const res = await app.request('/api/auth/local', init)
  return { cookie: res.headers.getSetCookie()[0].split(';')[0] }
}
const [Lin, Kai, Admin] = [await signIn('Lin'), await signIn('Kai'), await signIn('Admin')]
async function ask<T>(who: Who, path: string, body?: object, method = body ? 'POST' : 'GET', site = app) {
  const res = await site.request('/api/next/' + path, {
    method,
    headers: {
      ...(who.cookie && { cookie: who.cookie, origin: ORIGIN }),
      ...(who.token && { authorization: 'Bearer ' + who.token }),
      'content-type': 'application/json',
    },
    body: body && JSON.stringify(body),
  })
  return { status: res.status, answer: (await res.json().catch(() => null)) as T }
}
const form = (text: string) => ({
  kind: 'tas',
  by: 'Player C',
  how: '早几帧就起跳',
  how_en: 'Jumps a frame earlier',
  text,
})
async function send(text: string, who = Lin) {
  const { status, answer } = await ask<{ id: string; rev: number }>(who, 'submissions', form(text))
  eq(status, 201, JSON.stringify(answer))
  return answer.id
}
const again = (id: string, rev: number, text: string, who = Lin) =>
  ask(who, 'submissions/' + id, { ...form(text), rev }, 'PUT')
const tenMinutesLater = () => db.query("delete from atelier.quotas where id like 'judge-soon:%'")
async function played(id: string, who = Lin) {
  await tenMinutesLater()
  const { status, answer } = await ask<Sent>(who, `submissions/${id}/judge`, {})
  eq(status, 200, JSON.stringify(answer))
  return answer
}
const row = async (id: string) =>
  (await db.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
const steps = async (id: string) => (await row(id)).log.map((e: { what: string }) => e.what)
const isPublic = async (id: string) => (await ask({}, id + '.json')).status === 200
/** How much of the day is used up. */
const used = async () =>
  +(await db.query("select coalesce(sum(used),0) as n from atelier.quotas where id like 'judge-ms:%'"))
    .rows[0].n
beforeEach(async () => {
  await db.query('delete from atelier_desk.submissions')
  await db.query('delete from atelier.quotas')
  for (const id of CHAPTERS) await ours(id)
  Object.assign(sky, { asked: [], first: undefined, key: KEY, drawn: [], draw: undefined })
})

/* ---------- let in at once ---------- */
test('made on the official file, where nothing is ours: in the list with the next answer', async () => {
  const text = faster(official('2B'), 'r-02', 2)
  const id = await send(text)
  const before = await row(id)
  const said = await played(id)
  eq(
    [said.stage, said.rooms, said.frames, said.pending, said.simulated],
    ['listed', ['r-02'], 2, undefined, { is: 'passed', sim: 'cloud-paper' }],
  )
  // The file, and the official one it was made from. No name, no number, nothing else.
  eq(sky.asked, [{ chapter: '2B', tas: text, base: official('2B') }])
  const { d, log, rev, stage, played: ran } = await row(id)
  const { into, ...entry } = d.entry
  eq([entry, into], [before.d.entry, { frames: frames(official('2B')) }])
  eq([await steps(id), log.at(-1).sim, rev, stage, ran], [['sent', 'counted', 'listed'], 'cloud-paper', 2, 'listed', false]) // prettier-ignore
  const { answer: page } = await ask<Page>({}, id + '.json')
  eq([page.status, page.download!.replayed, page.merged!.state], ['unverified', 'simulator', 'not_yet'])
  assert.ok((await used()) > 0)
  // What is known already is told, and nobody is asked again.
  eq((await played(id)).stage, 'listed')
  eq(sky.asked.length, 1)
})
test('made on ours: that is what ours becomes, so it is played once', async () => {
  const mine = faster(official('2B'), 'r-01', 3)
  await ours('2B', [mine])
  const id = await send(faster(mine, 'r-02', 2))
  eq((await played(id)).frames, 2)
  eq([sky.asked.length, sky.asked[0].base], [1, official('2B')])
  const { entry } = (await row(id)).d
  const into = { sha: hash(mine), frames: frames(mine) }
  eq([entry.rooms, entry.into, entry.on.sha], [['r-02'], into, hash(mine)])
})
test('made on another file, in rooms that ours has as they were: put into ours and played once more', async () => {
  const older = faster(official('2B'), 'r-01', 3)
  const mine = faster(older, 'r-03', 1)
  await ours('2B', [mine, older])
  for (const [from, who] of [
    [official('2B'), Lin],
    [older, Kai],
  ] as const) {
    sky.asked = []
    const id = await send(faster(from, 'r-02', from === older ? 4 : 2), who)
    const by = from === older ? 4 : 2
    eq((await played(id, who)).frames, by)
    eq(sky.asked.length, 2)
    // Ours, with that line of theirs.
    eq(keysOf(sky.asked[1].tas), keysOf(faster(mine, 'r-02', by)))
    eq(sky.asked[1].base, official('2B'))
    const { entry } = (await row(id)).d
    eq([entry.rooms, entry.into], [['r-02'], { sha: hash(mine), frames: frames(mine) }])
    eq(entry.on?.sha, from === older ? hash(older) : undefined)
  }
})
test('made on an official file that got faster elsewhere since, and nothing is ours', async () => {
  const [first] = repo.commits
  const text = faster(first.all['1A.tas'], 'r-03', 2)
  const id = await send(text)
  eq((await played(id)).frames, 2)
  eq(sky.asked.map((q) => q.base), [first.all['1A.tas'], official('1A')]) // prettier-ignore
  eq(keysOf(sky.asked[1].tas), keysOf(faster(official('1A'), 'r-03', 2)))
  eq((await row(id)).d.entry.into, { frames: frames(official('1A')) })
})
const keysOf = (text: string) => fingerprints(rooms(flat(split(text))))
test('a chapter that reads a part of another file', async () => {
  const text = faster(official('5A'), 'a-01', 1)
  const id = await send(text)
  eq((await played(id)).stage, 'listed')
  const reads = { '5S.tas': official('5S') }
  eq(sky.asked, [{ chapter: '5A', tas: text, base: official('5A'), reads }])
  // On ours, which reads it too.
  sky.asked = []
  await ours('5A', [faster(official('5A'), 'a-01', 2)])
  const other = await send(faster(official('5A'), 'z-01', 1), Kai)
  eq((await played(other, Kai)).stage, 'listed')
  eq(sky.asked.map((q) => q.reads), [reads, reads]) // prettier-ignore
  // In the part itself: which file that change goes into is not for the site to say.
  sky.asked = []
  const s = official('5S').replace(/^#(?:Start|End)\n/gm, '').trim() // prettier-ignore
  const open = official('5A').replace('Read,5S,Start,End\n', s + '\n')
  const inside = await send(faster(open, 's-01', 1), Kai)
  eq([(await played(inside, Kai)).simulated!.is, (await row(inside)).stage], ['passed', 'waiting'])
  eq(sky.asked.length, 1)
})
test('a part that reads the chapter itself: that one is not sent a third time', async () => {
  const lines = split(official('2B'))
  const reads = { '2S.tas': ['#Start', 'Read,2B,lvl_r-02'], '2B.tas': lines }
  const q = { chapter: '2B', lines, official: { path: '2B.tas', lines, reads } }
  assert.ok((await put({ url: sky.url, key: KEY }, q, AbortSignal.timeout(60_000))).played)
  eq(Object.keys(sky.asked[0].reads!), ['2S.tas'])
})
test('a better one of the same person takes the place of the first', async () => {
  const first = await send(faster(official('2B'), 'r-02', 1))
  await played(first)
  const better = await send(faster(official('2B'), 'r-02', 3))
  eq((await played(better)).stage, 'listed')
  eq([(await row(first)).stage, (await row(first)).log.at(-1).to], ['withdrawn', better])
  eq((await ask<Index>({}, 'index.json?quick=1')).answer.moved, { [first]: better })
})

/* ---------- its picture ---------- */
const draw = async (id: string, who = Lin) =>
  (await ask<{ drawn: boolean }>(who, `submissions/${id}/draw`, {})).answer.drawn
/** Where the page says that the way through a room is, as visitors see it. */
const routeIn = async (id: string, room: string) => {
  const { compare } = (await ask<Page>({}, id + '.json')).answer
  return compare.find((r) => r.room === room)!.versions.find((v) => v.id === 'new')!.route
}
const drawnRows = async () => (await db.query('select sha from atelier_desk.drawn')).rows.length
test('let in, its rooms are drawn, and gone with it', async () => {
  sky.draw = (q) => ({ body: drawnBy(q) })
  await db.query('insert into atelier_next.maps(chapter,room,sha,body) values ($1,$2,$3,$4)', [
    ...['2B', 'r-02', 'a'.repeat(12)],
    gzipSync(JSON.stringify({ name: 'r-02', x: 0, y: 0, w: 320, h: 184, solids: [], ents: [] })),
  ])
  const text = faster(official('2B'), 'r-02', 2)
  const id = await send(text)
  // Nothing of one that still waits.
  eq([await draw(id), sky.drawn], [false, []])
  await played(id)
  eq(await routeIn(id, 'r-02'), undefined)
  const [before, { rev }] = [await used(), (await ask<Index>({}, 'index.json?quick=1')).answer]
  eq(await draw(id), true)
  eq(sky.drawn, [{ chapter: '2B', tas: text, rooms: ['r-02'] }])
  eq([(await used()) - before, (await ask<Index>({}, 'index.json?quick=1')).answer.rev], [20, rev + 1])
  const at = await routeIn(id, 'r-02')
  assert.match(at!, new RegExp(`^${hash(text).slice(0, 12)}-[0-9a-f]{6}/0$`))
  const page = (await ask<Page>({}, id + '.json')).answer
  eq(page.compare.map((r) => [r.room, r.map]), [['r-02', 'a'.repeat(12)]]) // prettier-ignore
  const seen = await app.request(`/api/next/routes/${at}.json`)
  const piece = (await seen.json()) as Piece
  // The same as cut out of a route through all of it.
  const whole = cut(
    route('2B', text, {}, '章节计时') as unknown as Track,
    flat(split(text), {}, '2B.tas'),
    new Map(),
  )
  eq(piece, JSON.parse(JSON.stringify(whole.visits[1].body)))
  eq(
    [seen.status, seen.headers.get('Cache-Control')],
    [200, 'public, max-age=0, s-maxage=60, stale-if-error=86400'],
  )
  eq((await app.request(`/api/next/routes/${at!.replace('/0', '/1')}.json`)).status, 404)
  // Once is enough, and only for whoever sent it.
  eq([await draw(id), sky.drawn.length], [true, 1])
  eq((await ask(Kai, `submissions/${id}/draw`, {})).status, 404)
  await db.query("update atelier_desk.state set mode='off'")
  eq((await app.request(`/api/next/routes/${at}.json`)).status, 404)
  await db.query("update atelier_desk.state set mode='open'")
  eq((await ask(Lin, `submissions/${id}/withdraw`, { rev: 2 })).status, 200)
  eq([(await app.request(`/api/next/routes/${at}.json`)).status, await drawnRows()], [404, 0])

  // An administrator sends one back. Its owner can put another file there.
  const other = await send(faster(official('2B'), 'r-02', 3))
  await played(other)
  eq([await draw(other), await drawnRows()], [true, 1])
  const no = { rev: 2, accept: false, reason: '再看一眼这里' }
  eq((await ask(Admin, `submissions/${other}/decision`, no)).status, 200)
  eq([await drawnRows(), await draw(other)], [0, false])
  await db.query('delete from atelier_next.maps')
})
test('the keys of a lead are drawn once somebody let it in, up to where she dies', async () => {
  sky.draw = (q) => ({ body: drawnBy(q, ['r-01', 5]) })
  // It names two rooms and changes the second, where she never comes.
  const text = faster(official('7A'), 'r-02', 1)
  const lead = {
    kind: 'lead',
    chapter: '7A',
    rooms: ['r-01', 'r-02'],
    how: '早 1 帧出房',
    how_en: 'Leaves a frame earlier',
    by: 'X',
  }
  const give = async (more: object, who = Lin) => {
    const { status, answer } = await ask<{ id: string }>(who, 'submissions', { ...lead, ...more })
    eq(status, 201, JSON.stringify(answer))
    return answer.id
  }
  const accept = async (id: string) =>
    eq((await ask(Admin, `submissions/${id}/decision`, { rev: 1, accept: true })).status, 200)
  const id = await give({ text })
  eq([await draw(id), await draw(id, Admin), sky.drawn], [false, false, []])
  await accept(id)
  const before = await used()
  eq(await draw(id), true)
  eq(sky.drawn, [{ chapter: '7A', tas: text, rooms: ['r-01', 'r-02'], lead: true }])
  eq([sky.asked.length, (await used()) - before, await drawnRows()], [0, 20, 1])
  const { compare } = (await ask<Page>({}, id + '.json')).answer
  const its = compare.map((r) => {
    const { route, unreached } = r.versions.find((v) => v.id === 'new')!
    return [r.room, !!route, unreached]
  })
  eq(its, [
    ['r-01', true, undefined],
    ['r-02', false, true],
  ])
  const seen = await app.request(`/api/next/routes/${await routeIn(id, 'r-01')}.json`)
  eq(((await seen.json()) as Piece).over, 'died')
  // One whose picture did not come can be asked for again, by whoever sent it or an administrator.
  await db.query('delete from atelier_desk.drawn')
  eq((await ask(Kai, `submissions/${id}/draw`, {})).status, 404)
  eq([await draw(id, Admin), await draw(id), sky.drawn.length], [true, true, 2])
  eq((await ask(Lin, `submissions/${id}/withdraw`, { rev: 2 })).status, 200)
  eq(await drawnRows(), 0)

  // Nothing to draw, or nothing that the program knows how to start.
  const none = [
    await give({ rooms: ['r-01'], how: '只写了几句话，没有按键' }),
    await give({ chapter: '9S', rooms: ['m-00'], text: less('9S', 1), how: '收集里早 1 帧' }),
  ]
  for (const id of none) {
    await accept(id)
    eq(await draw(id), false)
  }
  eq(sky.drawn.length, 2)
  // It is in the list all the same when that does not work, or when the program does not know leads yet.
  const other = await give({ text: faster(official('7A'), 'r-02', 2), how: '早 2 帧出房' })
  await accept(other)
  const server = { ms: 900, waited_ms: 0 }
  for (const answer of [(q: Drawing) => drawnBy(q), () => ({ ok: false, failed: 'missed', server })]) {
    sky.draw = (q) => ({ body: answer(q) })
    eq(await draw(other), false)
  }
  eq([(await row(other)).stage, sky.drawn.length, await drawnRows()], ['listed', 4, 0])
  eq(await routeIn(other, 'r-02'), undefined)
})
test('what a sync brings is shown instead, and takes the other one away', async () => {
  sky.draw = (q) => ({ body: drawnBy(q) })
  const text = faster(official('2B'), 'r-02', 2)
  const id = await send(text)
  await played(id)
  await draw(id)
  const [sha, first] = [hash(text).slice(0, 12), await routeIn(id, 'r-02')]
  const d = { made: 'x', source: 'atelier', frames: 1, labels: { 'r-02': 0 }, rooms: ['r-02'], without: [] }
  await db.query('insert into atelier_next.tracks(sha,chapter,d) values ($1,$2,$3)', [sha, '2B', d])
  await db.query('insert into atelier_next.track_rooms(sha,n,body) values ($1,0,$2)', [sha, gzipSync('{"synced":1}')]) // prettier-ignore
  const now = await routeIn(id, 'r-02')
  assert.notEqual(now, first)
  const seen = await app.request(`/api/next/routes/${now}.json`)
  eq([await seen.json(), /immutable/.test(seen.headers.get('Cache-Control')!)], [{ synced: 1 }, true])
  await undraw(db)
  eq([await drawnRows(), await draw(id), sky.drawn.length], [0, true, 1])
  await db.query('delete from atelier_next.tracks where sha=$1', [sha])
})
test('a chapter that reads another file is drawn with that written out', async () => {
  sky.draw = (q) => ({ body: drawnBy(q) })
  const id = await send(faster(official('5A'), 'a-01', 1))
  await played(id)
  eq(await draw(id), true)
  const [{ tas, rooms: want }] = sky.drawn
  assert.doesNotMatch(tas, /^Read/m)
  eq([want, keysOf(tas)], [['a-01'], fingerprints(rooms(flat(split(faster(official('5A'), 'a-01', 1)), { '5S.tas': split(official('5S')) }, '5A.tas')))]) // prettier-ignore
})
test('without a picture the file is in the list all the same', async () => {
  const id = await send(faster(official('2B'), 'r-02', 2))
  await played(id)
  const before = await used()
  const tries = () => db.query("delete from atelier.quotas where id like 'draw-try:%'")
  const good = (q: Drawing) => drawnBy(q)
  const bad: [what: string, answer: typeof sky.draw, took: number][] = [
    ['there is no such program yet', undefined, 0],
    ['it is broken', () => ({ status: 500 }), DRAWING.lost],
    ['nobody understands it', () => ({ body: { ok: true, route: { 格式: 'celeste-route/1' } } }), DRAWING.lost],
    ['it took too long', () => ({ body: { ok: false, failed: 'time', server: { ms: 20_010, waited_ms: 10 } } }), 20_000],
    ['the route of another file', (q) => ({ body: good({ ...q, tas: q.tas.replace(/^ *(\d+)/m, '9') }) }), 20],
    ['not one of the rooms', (q) => ({ body: good({ ...q, rooms: [] }) }), 20],
    ['half of it is not there', (q) => ({ body: { ...good(q), route: { 格式: 'celeste-route/2' } } }), 20],
  ] // prettier-ignore
  let sum = before
  for (const [what, answer, took] of bad) {
    sky.draw = answer
    eq([await draw(id), (await used()) - sum], [false, took], what)
    sum += took
    await tries()
    if (sum > 40_000) {
      await db.query('delete from atelier.quotas')
      sum = 0
    }
  }
  // Twice, and then it waits for the sync.
  sky.draw = () => ({ status: 500 })
  sky.drawn = []
  await db.query('delete from atelier.quotas')
  for (let i = 0; i < 3; i++) eq(await draw(id), false)
  eq(sky.drawn.length, 2)
  // It leaves room for one more file to be played.
  await db.query('delete from atelier.quotas')
  sky.draw = (q) => ({ body: drawnBy(q) })
  await spends(A_DAY - LOST - DRAWING.lost + 1)
  sky.drawn = []
  eq([await draw(id), sky.drawn.length], [false, 0])
  await db.query('delete from atelier.quotas')
  await spends(A_DAY - LOST - DRAWING.lost)
  eq([await draw(id), (await row(id)).stage], [true, 'listed'])
})
/** That much of the day is used up. */
const spends = (ms: number) => new DB(db).quota('cloud', 'judge-ms', A_DAY, 86400, ms)
test('a program gets the picture with the answer', async () => {
  sky.draw = (q) => ({ body: drawnBy(q) })
  const secret = uid('at')
  await putRow(env.db, 'agents', { id: 'g_2', name: 'Tool', type: 'ai', owner: 'Lin', scopes: ['candidate:write'] }) // prettier-ignore
  await putRow(env.db, 'tokens', { id: hash(secret), owner: 'Lin', agent: 'g_2', expires: new Date(Date.now() + 864e5).toISOString() }) // prettier-ignore
  const tool = { token: secret }
  const { answer } = await ask<{ id: string }>(tool, 'submissions', form(faster(official('2B'), 'r-02', 2)))
  eq((await ask<Sent>(tool, `submissions/${answer.id}/judge`, {})).answer.stage, 'listed')
  eq([sky.drawn.length, await drawnRows()], [1, 1])
})

/* ---------- files of other kinds ---------- */
/** One of them with its first line of keys that much shorter, and without what is in these lines. */
function less(id: string, by: number, ...without: string[]) {
  const line = split(official(id)).find((l) => /^\s*\d+(,|$)/.test(l))!
  const text = change(
    official(id),
    [[line.trim(), [line.trim().replace(/^\d+/, (n) => String(+n - by))]]],
    by,
  )
  return without.reduce((t, l) => t.replace(`#paper ${l}\n`, ''), text)
}
test('a file about collecting: everything it reads is written out, and it goes to the page of that file', async () => {
  const text = less('3HC', 2)
  const id = await send(text)
  const said = await played(id)
  eq([said.stage, said.chapter, said.rooms, said.frames], ['listed', '3HC', ['h-01'], 2])
  const [{ tas, base, chapter, ...rest }] = sky.asked
  eq([sky.asked.length, chapter, rest], [1, '3HC', {}])
  for (const [sent, own] of [[tas, text], [base!, official('3HC')]]) {
    assert.doesNotMatch(sent, /Read,/)
    const reads = { '3A.tas': split(official('3A')) }
    eq(keysOf(sent), fingerprints(rooms(flat(split(own), reads, '3HC.tas'))))
    // The time that is written in the other file is not one of this one.
    eq(sent.match(/Time: .*/g), own.match(/Time: .*/g))
  } // prettier-ignore
  const { entry } = (await row(id)).d
  eq([entry.into, entry.download.needs], [{ frames: 300 }, ['3A.tas']])
  const { answer: index } = await ask<Index>({}, 'index.json?quick=1')
  eq([index.entries.some((e) => e.id === id), index.other_kinds!.map((e) => e.id)], [false, [id]])
  const { answer: page } = await ask<FilePage>({}, 'official/3hc.json')
  eq([page.ours!.state, page.ours!.waiting, page.ours!.done], ['changes_waiting', [id], []])
  eq((await ask<Page>({}, id + '.json')).answer.status, 'unverified')
})
test('whoever takes less along is faster, and is not let in', async () => {
  const why = async (text: string) => {
    const id = await send(text)
    const { stage, simulated } = await played(id)
    eq([stage, simulated!.is, await isPublic(id)], ['waiting', 'failed', false])
    return simulated!.reason
  }
  const [berry, heart, cassette] = ['berry strawberry r-02 4', 'heart', 'cassette']
  eq(await why(less('3HC', 2, berry)), '少拿了 r-02 的草莓')
  eq(await why(less('3HC', 3, berry, cassette, heart)), '少拿了 r-02 的草莓、磁带、水晶之心')
  // Another berry is not that one. More than that is no reason.
  const other = less('3HC', 4).replace(berry, 'berry strawberry r-02 5')
  eq(await why(other), '少拿了 r-02 的草莓')
  const more = await send(less('3HC', 5).replace(`#paper ${heart}\n`, `#paper ${heart}\n#paper gem 2\n`))
  eq((await played(more)).stage, 'listed')
  // The golden one, which is lost with a death as well.
  eq(await why(less('3AG', 2, 'berry golden r-02 9')), '少拿了 r-02 的金草莓')
  const dies = less('3AG', 3).replace('#paper berry', '#paper die r-02 5\n#paper berry')
  eq(await why(dies), '死在 r-02，进房后第 5 帧')
  eq((await played(await send(less('3AG', 1)))).stage, 'listed')
  // Back to the map with all of it, from the room where the official one goes. A chapter does not end like that.
  eq(await why(less('1SHC', 1).replace('map t-01', 'map t-00')), '按键放完了，没到结尾，停在 t-00')
  eq((await played(await send(less('1SHC', 2)))).stage, 'listed')
})
test('a file that has what was found in the chapters: what it takes with that is on the site', async () => {
  /** How it went in the real game, with these in it. */
  const went = async (run: object, ...has: string[]) => {
    const d = { id: '3HC', run: { at: at(4), ...run }, with: has, not: [] }
    await db.query('insert into atelier_next.chapters(id,d) values ($1,$2) on conflict(id) do update set d=$2', ['3HC', JSON.stringify(d)]) // prettier-ignore
    await db.query('update atelier_next.state set rev=rev+1')
  }
  // 3A got faster, and in 3HC there is still the time from before that.
  const mine = await send(faster(official('3A'), 'r-02', 1), Kai)
  eq((await played(mine, Kai)).stage, 'listed')
  await went({ frames: 297, official: 298 }, mine)
  const text = less('3HC', 2).replace(clock(298) + '(298)', clock(296) + '(296)')
  const id = await send(text)
  const said = await played(id)
  eq([said.stage, said.frames], ['listed', 2])
  const { entry } = (await row(id)).d
  eq([entry.base.frames, entry.into], [298, { frames: 297 }])
  // The same room as one that is in there: how much is left of that, somebody else has to count.
  const [first, second] = ['r-01', 'r-02'].map((r) => official('3A').split(`#lvl_${r}\n`)[1].split('#lvl_')[0]) // prettier-ignore
  const shorter = second.replace(/^ *(\d+)/, (_, n) => String(+n - 2))
  const open = official('3HC')
    .replace('Read,3A,lvl_r-01,lvl_r-03', `#lvl_r-01\n${first}#lvl_r-02\n${shorter}`)
    .replace(clock(300) + '(300)', clock(296) + '(296)')
  const both = await send(open)
  eq([(await played(both)).simulated!.is, await steps(both)], ['passed', ['sent', 'passed']])
  eq((await row(both)).stage, 'waiting')
  await db.query("delete from atelier_next.chapters where id='3HC'")
})
test('no simulator can tell whether the big glitch is in it: it holds, and an administrator lets it in', async () => {
  const [one, two] = [await send(less('9NMG', 2)), await send(less('9NMG', 1), Kai)]
  const said = await played(one)
  const reason = '放得到底，快 2 帧；用没用大漏洞要管理员看'
  const reason_en =
    'it plays to the end, 2 frames faster; an administrator has to see whether it uses the big glitch'
  eq([said.stage, said.simulated], ['waiting', { is: 'unsure', reason, reason_en, sim: 'cloud-paper' }])
  eq([await steps(one), await isPublic(one)], [['sent', 'tried'], false])
  // The other simulator leaves that one alone, and says the same about one that it plays itself.
  const lines: string[] = []
  const run = () => judge(db, { folder, write: true, say: (s) => lines.push(s), fetcher: repo.fetch, caps })
  await run()
  await run()
  const line = `  ${two}：${reason.replace('2', '1')}。记下原因了，留在待审。`
  eq([lines, await steps(two), await isPublic(two)], [[line, '没有新稿。'], ['sent', 'tried'], false])
  // Nobody can count it into the list either.
  const c = { id: one, frames: 2, rooms: ['n-00'], into: '222', on: 'official' }
  await assert.rejects(count(db, c, true, repo.fetch), /还不能算/)
  eq((await ask(Admin, `submissions/${one}/decision`, { rev: 1, accept: true })).status, 200)
  eq([(await row(one)).stage, await isPublic(one)], ['listed', true])
})
test('nobody says what she got, or the official one is not played to its end: the other simulator has a look', async () => {
  const part = {
    ...{ start: 'a', stop: 'complete', detail: '', room: 'z', over: true, deaths: [], leaves: 0, rest: '' },
    ...{ file: 300, chapter: 300 },
  }
  const run = (by: number) => ({ of: 1, parts: [{ ...part, file: 300 - by }] })
  const body = {
    ...{ ok: true, runs: { official: run(0), sent: run(2) } },
    ...{ server: { ms: 9, waited_ms: 1 }, version: { commit: 'x' } },
  }
  sky.first = () => ({ body })
  const id = await send(less('3HC', 2))
  eq([(await played(id)).simulated, await steps(id)], [undefined, ['sent']])
  sky.first = undefined
  const far = await send(less('9S', 1))
  eq([(await played(far)).simulated, await steps(far)], [undefined, ['sent']])
  // That one says so, and an administrator decides.
  await judge(db, { folder, write: true, say: () => {}, fetcher: repo.fetch, caps })
  eq((await row(id)).stage, 'listed')
  const { is, reason } = (await ask<SentPage>(Lin, `submissions/${far}.json`)).answer.simulated!
  eq([is, reason], ['unsure', '官方版的这一份，模拟器自己也放不到底，没法比'])
})

/* ---------- it holds, and somebody else has to count ---------- */
test('what it saves in ours is not plain to see: it waits, and the other simulator goes on from there', async () => {
  const held = async (id: string, questions: number, why: string) => {
    const said = await played(id)
    eq([said.stage, said.simulated!.is, said.pending], ['waiting', 'passed', true], why)
    eq([await steps(id), sky.asked.length, await isPublic(id)], [['sent', 'passed'], questions, false], why)
    sky.asked = []
  }
  // Ours plays that room in another way.
  await ours('2B', [faster(official('2B'), 'r-02', 1)])
  await held(await send(faster(official('2B'), 'r-02', 2)), 1, 'the same room')
  // It dies there, or saves nothing.
  await ours('3B', [faster(official('3B'), 'r-01', 1, { paper: 'die r-03 4' })])
  await held(await send(faster(official('3B'), 'r-02', 2)), 2, 'dies in ours')
  await ours('4B', [faster(official('4B'), 'r-01', 1)], 2)
  await held(await send(faster(official('4B'), 'r-02', 2)), 2, 'no faster')
  // Nobody answers the second time.
  await ours('6B', [faster(official('6B'), 'r-01', 1)])
  sky.first = () => (sky.asked.length > 1 ? { status: 500 } : undefined)
  await held(await send(faster(official('6B'), 'r-02', 2)), 2, 'no answer')
  sky.first = undefined

  const said: string[] = []
  await judge(db, { folder, write: true, hold: true, say: (s) => said.push(s), fetcher: repo.fetch, caps })
  eq(said.map((s) => s.replace(/^.*?：/, '')), Array(4).fill('通过，从头放到尾，没死，计时对得上。等着算快几帧，先不公开。')) // prettier-ignore
})
test('ours became another file while it was played', async () => {
  await ours('2B', [faster(official('2B'), 'r-01', 1)])
  const id = await send(faster(official('2B'), 'r-02', 2))
  sky.first = async () => {
    if (sky.asked.length > 1) await ours('2B', [faster(official('2B'), 'r-01', 2)])
  }
  eq((await played(id)).simulated!.is, 'passed')
  eq(await steps(id), ['sent', 'passed'])
})

/* ---------- it does not hold ---------- */
test('what is wrong with a file is told at once, and it can be put right at once', async () => {
  const wrong = {
    'die r-02 7': ['failed', '死在 r-02，进房后第 7 帧', 'dies in r-02, on frame 7 of the room'],
    'done r-02': [
      'failed',
      '按键放完了，没到结尾，停在 r-02',
      'the inputs are used up before the end, in r-02',
    ],
    leave: [
      'unsure',
      '保存并退出的次数比官方版多，社区不收这样省的帧，要管理员看',
      'it saves and quits more often than the official version. The community does not take frames saved that way, so an administrator has to look',
    ],
    'unsupported r-02': [
      'unsure',
      '放到 r-02，后面的内容模拟器还放不了',
      'it plays up to r-02, the simulator cannot play what comes after that yet',
    ],
  }
  let id = ''
  for (const [paper, [is, reason, reason_en]] of Object.entries(wrong)) {
    await db.query('delete from atelier_desk.submissions')
    id = await send(faster(official('2B'), 'r-02', 2, { paper }))
    const said = await played(id)
    eq([said.stage, said.simulated], ['waiting', { is, reason, reason_en, sim: 'cloud-paper' }], paper)
    eq([await steps(id), (await row(id)).rev, await isPublic(id)], [['sent', 'tried'], 1, false])
  }
  await db.query('delete from atelier_desk.submissions')
  id = await send(faster(official('2B'), 'r-02', -2, { claim: 3 }))
  const off = {
    ...{ is: 'failed', reason: '文件里写的是快 3 帧，放出来慢 2 帧', sim: 'cloud-paper' },
    reason_en: 'the file says 3 frames faster, but played it is 2 frames slower',
  }
  eq((await played(id)).simulated, off)
  // Asked again it says the same. The other simulator leaves it alone too.
  const n = sky.asked.length
  eq((await played(id)).simulated, off)
  const said: string[] = []
  await judge(db, { folder, write: true, hold: true, say: (s) => said.push(s), fetcher: repo.fetch, caps })
  eq([sky.asked.length, said], [n, ['没有新稿。']])
  eq((await again(id, 1, faster(official('2B'), 'r-02', 2))).status, 200)
  eq((await ask<SentPage>(Lin, `submissions/${id}.json`)).answer.simulated, undefined)
  eq((await played(id)).stage, 'listed')
})
test('one that was made on ours is told only what is new', async () => {
  const mine = faster(official('2B'), 'r-01', 3)
  await ours('2B', [mine])
  const id = await send(faster(mine, 'r-02', -1, { claim: 2 }))
  eq((await played(id)).simulated!.reason, '文件里写的是快 2 帧，放出来慢 1 帧')
})
test('only the time in it is wrong: it goes on with the right one', async () => {
  const mine = faster(official('2B'), 'r-01', 3)
  const cases = [
    { text: faster(official('2B'), 'r-02', 2, { claim: 3 }), ours: [], frames: 2 },
    { text: faster(mine, 'r-02', 2, { claim: 1 }), ours: [mine], frames: 2 },
    // Ours plays that room in another way: what it saves there is counted elsewhere.
    { text: faster(official('2B'), 'r-01', 2, { claim: 1 }), ours: [mine], frames: 2, waits: true },
  ]
  for (const { text, ours: files, frames: saves, waits } of cases) {
    await db.query('delete from atelier_desk.submissions')
    await ours('2B', files)
    const id = await send(text)
    const was = await row(id)
    const said = await played(id)
    const right = frames(text) + was.d.entry.frames - saves
    const url = `${ORIGIN}/api/next/submissions/${id}/sent.tas`
    eq([said.stage, said.frames, said.retimed, said.reason], [waits ? 'waiting' : 'listed', saves, { was: frames(text), is: right, url }, undefined]) // prettier-ignore
    eq(await steps(id), ['sent', 'retimed', ...(waits ? ['passed'] : ['counted', 'listed'])])
    const now = await row(id)
    const fixed = text.replace(/ChapterTime: .*\)/, `ChapterTime: ${clock(right)}(${right})`)
    eq([gunzipSync(now.body).toString(), now.sha, now.rev, said.rev], [fixed, hash(fixed), waits ? 2 : 3, now.rev]) // prettier-ignore
    eq([now.d.entry.id, now.d.entry.how, now.d.sender, now.d.entry.download.sha], [id, was.d.entry.how, was.d.sender, now.sha]) // prettier-ignore
    eq([now.d.entry.after, !!now.d.entry.into], [was.d.entry.after, !waits])
    const sent = await app.request(`/api/next/submissions/${id}/sent.tas`, { headers: { cookie: Lin.cookie! } }) // prettier-ignore
    eq([await sent.text(), sent.headers.get('x-sha256')], [text, hash(text)])
    // The other simulator finds a file like any other.
    if (!waits) continue
    const lines: string[] = []
    await judge(db, { folder, write: true, hold: true, say: (s) => lines.push(s), fetcher: repo.fetch, caps })
    eq(lines, [`  ${id}：通过，从头放到尾，没死，计时对得上。等着算快几帧，先不公开。`])
    eq((await row(id)).body, now.body)
  }
  // Somebody has to look at these anyway, so they stay as they came.
  await ours('2B')
  for (const text of [
    faster(official('2B'), 'r-02', 2, { claim: 1, paper: 'leave' }),
    faster(official('9NMG'), 'n-01', 2, { claim: 1 }),
  ]) {
    await db.query('delete from atelier_desk.submissions')
    const id = await send(text)
    const was = await row(id)
    eq((await played(id)).simulated!.reason, '文件里写的是快 1 帧，放出来快 2 帧')
    const { log, ...now } = await row(id)
    eq([now, log.length], [(({ log, ...r }) => r)(was), 2])
  }
})
test('the last scene of the last chapter is for somebody to look at', async () => {
  const id = await send(faster(official('9'), 'r-03', 1, { paper: 'after 3,R' }))
  eq((await played(id)).simulated!.reason, '结尾那一段的按键和官方版不一样，模拟器放不了那一段，要管理员看')
})

/* ---------- nobody can tell ---------- */
test('without an answer nothing is written down, and twice is enough', async (t) => {
  const real = AbortSignal.timeout
  let soon = false
  t.mock.method(AbortSignal, 'timeout', (ms: number) => real(soon ? 400 : ms))
  const bad: [what: string, answer: typeof sky.first, took: number][] = [
    ['it is broken', () => ({ status: 500 }), LOST],
    ['it says something else', () => ({ body: { ok: true } }), LOST],
    ['it says nothing in time', () => new Promise(() => {}), LOST],
    ['too slow', () => ({ body: { ok: false, failed: 'time', server: { ms: 41_000, waited_ms: 1000 } } }), 40_000],
    ['not cut', () => ({ body: { ok: false, failed: 'cut', server: { ms: 30.2, waited_ms: 0 } } }), 31],
  ] // prettier-ignore
  for (const [what, answer, took] of bad) {
    await db.query('delete from atelier_desk.submissions')
    await db.query('delete from atelier.quotas')
    const id = await send(faster(official('2B'), 'r-02', 2))
    const before = await row(id)
    Object.assign(sky, { asked: [], first: answer })
    soon = what.includes('in time')
    for (const n of [1, 2, 2]) {
      const said = await played(id)
      eq([said.stage, said.simulated, sky.asked.length], ['waiting', undefined, n], what)
    }
    soon = false
    eq([await row(id), await used()], [before, 2 * took], what)
    // Sent once more it is another file.
    sky.first = undefined
    eq((await again(id, 1, faster(official('2B'), 'r-02', 3))).status, 200)
    eq((await played(id)).stage, 'listed', what)
  }
})
test('turned away at the door, or not there at all', async () => {
  const id = await send(faster(official('2B'), 'r-02', 2))
  sky.key = 'another one'
  eq((await played(id)).simulated, undefined)
  eq([sky.asked.length, await used()], [0, 0], 'it was not played, so that costs nothing')
  sky.key = KEY
  eq((await played(id)).stage, 'listed')

  const nowhere = makeApp(env.db, ORIGIN, users, repo.fetch, { url: 'http://127.0.0.1:9/x', key: KEY }, idle)
  const other = await send(faster(official('3B'), 'r-02', 2))
  const { status, answer } = await ask<Sent>(Lin, `submissions/${other}/judge`, {}, 'POST', nowhere)
  eq([status, answer.stage, answer.simulated], [200, 'waiting', undefined])
})
test('a file that is not to blame waits for the other simulator', async () => {
  const uncut = await send(faster(official('7C'), 'r-01', 1))
  eq((await played(uncut)).simulated, undefined)
  // It is stored as something that it is not.
  const changed = await send(faster(official('2B'), 'r-02', 2))
  await db.query(`update atelier_desk.submissions set d=jsonb_set(d,'{entry,frames}','5') where id=$1`, [changed]) // prettier-ignore
  const before = sky.asked.length
  eq((await played(changed)).simulated, undefined)
  eq([sky.asked.length, await steps(changed)], [before, ['sent']])
  // GitHub does not answer.
  const id = await send(faster(official('3B'), 'r-02', 2))
  repo.down = true
  eq((await played(id)).simulated, undefined)
  repo.down = false
  eq((await played(id)).stage, 'listed')
})
test('so much a day, for everybody together', async () => {
  const [a, b, c] = [await send(faster(official('2B'), 'r-02', 2)), await send(faster(official('3B'), 'r-02', 2)), await send(faster(official('4B'), 'r-02', 2), Kai)] // prettier-ignore
  // The one that goes over it still counts. After that nobody is asked, however often, and no turn is used up.
  sky.first = () => ({ body: { ok: false, failed: 'time', server: { ms: A_DAY + 1, waited_ms: 0 } } })
  eq((await played(a)).simulated, undefined)
  sky.first = undefined
  eq(await used(), A_DAY + 1)
  for (let i = 0; i < 3; i++) eq((await played(b)).simulated, undefined)
  eq((await played(c, Kai)).simulated, undefined)
  eq(sky.asked.length, 1)
  await db.query("delete from atelier.quotas where id like 'judge-ms:%'")
  eq((await played(b)).stage, 'listed')
  // The second question goes through the same gate.
  await ours('6B', [faster(official('6B'), 'r-01', 1)])
  const d = await send(faster(official('6B'), 'r-02', 2))
  sky.asked = []
  sky.first = async () => {
    await db.query("update atelier.quotas set used=$1 where id like 'judge-ms:%'", [A_DAY])
  }
  eq([(await played(d)).simulated!.is, sky.asked.length], ['passed', 1])
  assert.ok((await used()) < A_DAY, 'what was taken for the second one is given back')
})
test('five in the same moment: three are played, and the count is what they took', async () => {
  const chapters = ['2B', '3B', '4B', '6B', '7B']
  const who = (i: number) => (i % 2 ? Kai : Lin)
  const ids = await Promise.all(chapters.map((c, i) => send(faster(official(c), 'r-02', 2), who(i))))
  // Nobody is answered before three have asked and the other two were turned away.
  let go = () => {}
  const all = new Promise<void>((done) => (go = done))
  let n = 0
  const one = () => ++n === 5 && go()
  sky.first = async () => {
    one()
    await all
    return { body: { ok: false, failed: 'time', server: { ms: 30_000, waited_ms: 0 } } }
  }
  const said = await Promise.all(ids.map((id, i) => played(id, who(i)).finally(one)))
  eq([sky.asked.length, await used()], [3, 3 * 30_000])
  for (const s of said) eq([s.stage, s.simulated], ['waiting', undefined])

  // What is left is less than one can take, so these two still wait. Nor was that one of their two turns.
  const others = chapters.flatMap((c, i) => (sky.asked.some((q) => q.chapter === c) ? [] : [i]))
  eq(others.length, 2)
  sky.first = undefined
  for (const i of others) eq((await played(ids[i], who(i))).stage, 'waiting')
  eq([sky.asked.length, await used()], [3, 3 * 30_000])
  await db.query("update atelier.quotas set used=0 where id like 'judge-ms:%'")
  for (const i of others) eq((await played(ids[i], who(i))).stage, 'listed')
})

/* ---------- at the same time ---------- */
test('what changes while it is played', async () => {
  const during = async (what: (id: string) => Promise<unknown>) => {
    await db.query('delete from atelier_desk.submissions')
    const id = await send(faster(official('2B'), 'r-02', 2))
    let once = true
    sky.first = async () => {
      if (once) await what(id)
      once = false
    }
    return { id, said: await played(id) }
  }
  // Sent once more: that is another file, and it gets its own turn.
  const one = await during((id) => again(id, 1, faster(official('2B'), 'r-02', 3)))
  eq([one.said.rev, one.said.stage, one.said.simulated], [2, 'waiting', undefined])
  eq(await steps(one.id), ['sent', 'sent'])
  eq([(await played(one.id)).frames, (await row(one.id)).stage], [3, 'listed'])
  // Taken back.
  const two = await during((id) => ask(Lin, `submissions/${id}/withdraw`, { rev: 1 }))
  eq([two.said.stage, (await row(two.id)).body], ['withdrawn', null])
  // Somebody else was quicker.
  const event = { at: at(4), what: 'tried', sim: 'paper-1', reason: '半路死了' }
  const three = await during((id) =>
    db.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [
      id,
      JSON.stringify(event),
    ]),
  )
  eq([three.said.simulated!.sim, await steps(three.id)], ['paper-1', ['sent', 'tried']])
  // An administrator let in the same keys of somebody else.
  const four = await during(async () => {
    const id = await send(faster(official('2B'), 'r-02', 2), Kai)
    eq((await ask(Admin, `submissions/${id}/decision`, { rev: 1, accept: true })).status, 200)
  })
  eq([four.said.stage, await steps(four.id)], ['waiting', ['sent']])
})
test('asked twice at once it is played once', async () => {
  const id = await send(faster(official('2B'), 'r-02', 2))
  const said = await Promise.all([played(id), played(id), played(id)])
  eq([said.map((s) => s.stage), sky.asked.length], [['listed', 'listed', 'listed'], 1])
})
test('one connection to the database is enough, and it is free while a file is played', async () => {
  process.env.VERCEL = '1'
  const single = new DB(pool(env.url))
  try {
    const small = makeApp(single, 'https://atelier.example', undefined, repo.fetch, sky, idle)
    const secret = uid('at')
    await putRow(env.db, 'agents', { id: 'g_1', name: 'Tool', type: 'ai', owner: 'Lin', scopes: ['candidate:write'] }) // prettier-ignore
    await putRow(env.db, 'tokens', { id: hash(secret), owner: 'Lin', agent: 'g_1', expires: new Date(Date.now() + 864e5).toISOString() }) // prettier-ignore
    const tool = { token: secret }
    const { answer } = await ask<{ id: string }>(tool, 'submissions', form(faster(official('2B'), 'r-02', 2)), 'POST', small) // prettier-ignore
    let free = 0
    sky.first = async () => {
      free = (await ask({}, 'index.json?quick=1', undefined, 'GET', small)).status
    }
    const { status, answer: said } = await ask<Sent>(tool, `submissions/${answer.id}/judge`, undefined, 'POST', small) // prettier-ignore
    eq([status, said.stage, said.agent, free], [200, 'listed', 'Tool', 200])
  } finally {
    delete process.env.VERCEL
    await single.pool.end()
  }
})

/* ---------- by itself ---------- */
/** The site as it is in public, on one of the computers it runs on: `going` is what goes on after the answer. */
function quick(waits = false) {
  const going: Promise<void>[] = []
  const later = (work: () => Promise<void>) => {
    const one = work()
    going.push(one)
    return waits ? one : undefined
  }
  const site = makeApp(env.db, ORIGIN, users, repo.fetch, { url: sky.url, key: KEY }, later)
  const sendTo = (text: string, who = Lin, method = 'POST', path = 'submissions', more = {}) =>
    ask<{ id: string }>(who, path, { ...form(text), ...more }, method, site)
  return { site, going, done: () => Promise.all(going), sendTo }
}
/** Nobody is said to be at anything any more. */
const idleNow = async () =>
  (await db.query("select from atelier.quotas where id like 'cloud-now:%' and used<>0")).rowCount === 0
test('what a program sends in is played and drawn, also when it never comes back', async () => {
  const secret = uid('at')
  await putRow(env.db, 'agents', { id: 'g_2', name: 'Tool', type: 'ai', owner: 'Lin', scopes: ['candidate:write'] }) // prettier-ignore
  await putRow(env.db, 'tokens', { id: hash(secret), owner: 'Lin', agent: 'g_2', expires: new Date(Date.now() + 864e5).toISOString() }) // prettier-ignore
  sky.draw = (q) => ({ body: drawnBy(q) })
  let go = () => {}
  const held = new Promise<void>((done) => (go = done))
  sky.first = () => held
  const { sendTo, done, going } = quick()
  const { status, answer } = await sendTo(faster(official('2B'), 'r-02', 2), { token: secret })
  // The answer does not wait for it.
  eq([status, (await row(answer.id)).stage, going.length], [201, 'waiting', 1])
  go()
  await done()
  eq([(await row(answer.id)).stage, await steps(answer.id)], ['listed', ['sent', 'counted', 'listed']])
  eq([sky.asked.length, sky.drawn.length, await drawnRows(), await idleNow()], [1, 1, 1, true])
  // Whoever asks afterwards is told what is known.
  eq((await played(answer.id)).stage, 'listed')
  eq(sky.asked.length, 1)
})
test('whoever asks in the meantime waits for it, also on another computer', async () => {
  let go = () => {}
  const held = new Promise<void>((done) => (go = done))
  sky.first = () => held
  const { site, sendTo, done } = quick()
  const { id } = (await sendTo(faster(official('2B'), 'r-02', 2))).answer
  while (!sky.asked.length) await new Promise((done) => setTimeout(done, 10))
  const both = [ask<Sent>(Lin, `submissions/${id}/judge`, {}, 'POST', site), ask<Sent>(Lin, `submissions/${id}/judge`, {})] // prettier-ignore
  await new Promise((done) => setTimeout(done, 300))
  go()
  for (const { answer } of await Promise.all(both)) eq(answer.stage, 'listed')
  await done()
  eq([sky.asked.length, await idleNow()], [1, true])
})
test('sent once more it is played once more, and a lead is not played, only drawn', async () => {
  const { site, sendTo, done, going } = quick()
  const dead = faster(official('2B'), 'r-02', 2, { paper: 'die r-02 4' })
  const { id } = (await sendTo(dead)).answer
  await done()
  eq([(await row(id)).stage, (await row(id)).log.at(-1).reason], ['waiting', '死在 r-02，进房后第 4 帧'])
  eq((await sendTo(faster(official('2B'), 'r-02', 2), Lin, 'PUT', 'submissions/' + id, { rev: 1 })).status, 200) // prettier-ignore
  await done()
  eq([(await row(id)).stage, sky.asked.length, going.length], ['listed', 2, 2])
  const lead = {
    kind: 'lead',
    chapter: '3A',
    rooms: ['r-02'],
    how: '再高一点就够到了',
    how_en: 'A little higher and she gets there',
  }
  sky.draw = (q) => ({ body: drawnBy(q, ['r-02', 5]) })
  const two = await sendTo(faster(official('3A'), 'r-02', 1), Lin, 'POST', 'submissions', lead)
  eq([two.status, going.length, sky.asked.length], [201, 2, 2])
  // Its keys are drawn as soon as somebody lets it in. That one does not wait for it.
  const say = (accept: boolean, rev: number) =>
    ask(Admin, `submissions/${two.answer.id}/decision`, { rev, accept, reason: '再看一眼这里' }, 'POST', site)
  eq([(await say(true, 1)).status, going.length], [200, 3])
  await done()
  eq([sky.asked.length, sky.drawn.at(-1)!.lead, await drawnRows(), await idleNow()], [2, true, 1, true])
  eq([(await say(false, 2)).status, going.length, await drawnRows()], [200, 3, 0])
})
test('nobody answers, or it goes wrong here: it is sent in all the same, and waits', async (t) => {
  const { sendTo, done } = quick()
  sky.first = () => ({ status: 500 })
  const one = await sendTo(faster(official('2B'), 'r-02', 2))
  await done()
  eq([one.status, await steps(one.answer.id), sky.asked.length, await idleNow()], [201, ['sent'], 1, true])
  // The page comes right after that and is told so. Nobody is asked again before some time has gone by.
  sky.first = undefined
  const { answer } = await ask<Sent>(Lin, `submissions/${one.answer.id}/judge`, {})
  eq([answer.stage, answer.simulated, sky.asked.length], ['waiting', undefined, 1])
  eq((await played(one.answer.id)).stage, 'listed')
  const said: unknown[][] = []
  t.mock.method(console, 'error', (...all: unknown[]) => void said.push(all))
  const query = db.query.bind(db) as (...all: unknown[]) => unknown
  const broken = t.mock.method(db, 'query', (...all: unknown[]) => {
    if (/cloud-now/.test(String(all[1]))) throw new TypeError('zqwritten')
    return query(...all)
  })
  const two = await sendTo(faster(official('3B'), 'r-02', 2))
  await done()
  broken.mock.restore()
  eq([two.status, await steps(two.answer.id)], [201, ['sent']])
  eq(said, [['Atelier judge', { id: two.answer.id, what: 'TypeError' }]])
  eq((await played(two.answer.id)).stage, 'listed')
})
test('the host is told what still goes on, and where it cannot be told the answer waits', async (t) => {
  const at = Symbol.for('@vercel/request-context')
  const all = globalThis as unknown as Record<symbol, unknown>
  t.after(() => void delete all[at])
  const told: Promise<void>[] = []
  const { later } = awake(async () => {})
  let ended = 0
  const work = async () => {
    await new Promise((done) => setTimeout(done, 20))
    ended++
  }
  all[at] = { get: () => ({ waitUntil: (going: Promise<void>) => void told.push(going) }) }
  eq([await later(work), ended, told.length], [undefined, 0, 1])
  await told[0]
  for (const [i, host] of [undefined, {}, { get: () => undefined }, { get: () => ({}) }].entries()) {
    all[at] = host
    await later(work)
    eq([ended, told.length], [2 + i, 1])
  }
  const { sendTo } = quick(true)
  const { answer } = await sendTo(faster(official('2B'), 'r-02', 2))
  eq((await row(answer.id)).stage, 'listed')
})

/* ---------- who may ask, and what is said about it ---------- */
test('only whoever sent it can ask', async () => {
  const id = await send(faster(official('2B'), 'r-02', 2))
  const status = async (who: Who, one = id) => (await ask(who, `submissions/${one}/judge`, {})).status
  eq([await status({}), await status(Kai), await status(Admin), await status(Lin, '2b-r-02-unone')], [401, 404, 404, 404]) // prettier-ignore
  const away = await app.request(`/api/next/submissions/${id}/judge`, { method: 'POST', headers: { cookie: Lin.cookie! } }) // prettier-ignore
  eq(away.status, 403, 'not from a page of another site')
  // A lead is not played, also when there is a file with it.
  const lead = {
    kind: 'lead',
    chapter: '3A',
    rooms: ['r-02'],
    how: '再高一点就够到了',
    how_en: 'A little higher and she gets there',
    by: 'X',
  }
  const text = faster(official('3A'), 'r-02', 1)
  for (const more of [{}, { how: '再高一点，按键附在后面', text }]) {
    const { answer } = await ask<{ id: string }>(Lin, 'submissions', { ...lead, ...more })
    eq((await played(answer.id)).stage, 'waiting')
  }
  eq(sky.asked.length, 0)
  await db.query("update atelier_desk.state set mode='paused'")
  eq((await played(id)).stage, 'listed', 'what is there already is still played')
  await db.query("update atelier_desk.state set mode='off'")
  eq(await status(Lin), 404)
  await db.query("update atelier_desk.state set mode='open'")
})
test('neither the secret nor the file is in the log or in an answer', async (t) => {
  const said: string[] = []
  for (const way of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, way, (...all: unknown[]) => void said.push(all.map((x) => inspect(x)).join(' ')))
  // As in public, where these are written down.
  const site = makeApp(env.db, 'https://atelier.example', undefined, repo.fetch, sky, idle)
  const cookie = Lin.cookie!
  const headers = { cookie, origin: 'https://atelier.example', 'content-type': 'application/json' }
  const post = async (path: string, body: object) => {
    const res = await site.request('/api/next/' + path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
    return res.text()
  }
  const mark = '#zqwritten by somebody'
  const text = faster(official('2B'), 'r-02', 2).replace('#lvl_r-03\n', `#lvl_r-03\n${mark}\n`)
  const { id } = JSON.parse(await post('submissions', form(text)))
  sky.first = () => ({ status: 500 })
  const answers = [await post(`submissions/${id}/judge`, {})]
  sky.first = undefined
  await tenMinutesLater()
  answers.push(await post(`submissions/${id}/judge`, {}))
  eq(said.length, 2, said.join('\n'))
  assert.match(said[0], new RegExp(`^'Atelier judge' \\{ id: '${id}', what: 'status 500', ms: ${LOST} \\}$`))
  assert.match(said[1], new RegExp(`^'Atelier judge' \\{ id: '${id}', what: 'played', ms: \\d+ \\}$`))
  for (const secret of [KEY, 'zqwritten', sky.url])
    for (const one of [...said, ...answers]) assert.ok(!one.includes(secret), one)
  const { rows } = await db.query('select id,log,d from atelier_desk.submissions')
  assert.ok(!JSON.stringify(rows).includes(KEY))
})

/* ---------- without the two settings ---------- */
test('one of the two settings is missing: the site is what it is without all this', async () => {
  eq(cloudOf({}), undefined)
  eq(cloudOf({ JUDGE_URL: sky.url }), undefined)
  eq(cloudOf({ JUDGE_URL: sky.url, JUDGE_KEY: ' ' }), undefined)
  eq(cloudOf({ JUDGE_URL: ` ${sky.url}\n`, JUDGE_KEY: KEY + '\r\n' }), { url: sky.url, key: KEY })
  const id = await send(faster(official('2B'), 'r-02', 2))
  eq((await ask(Lin, `submissions/${id}/judge`, {}, 'POST', plain)).status, 404)
  const [with_, without] = await Promise.all(
    [app, plain].map(async (site) => {
      const texts = ['/join.txt', '/join.zh.txt', '/openapi.json'].map(async (p) =>
        (await site.request(p)).text(),
      )
      const { answer } = await ask<Index>({}, 'index.json?quick=1', undefined, 'GET', site)
      return { texts: await Promise.all(texts), at_once: answer.at_once, about: answer.about }
    }),
  )
  eq([with_.at_once, without.at_once], [true, undefined])
  for (const text of [...without.texts, without.about]) assert.doesNotMatch(text, /\/judge|at_once/)
  for (const text of with_.texts) assert.match(text, /\/judge/)
  assert.doesNotMatch(with_.texts.join(), /takes minutes|几分钟/)
  // The description still has every address there is.
  const spec = JSON.parse(with_.texts[2]) as { paths: Record<string, object> }
  assert.ok('post' in spec.paths['/submissions/{id}/judge'])
  eq((await row(id)).stage, 'waiting')
})
test('the time the public site has for one answer is written down, and long enough', () => {
  const { functions } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'))
  assert.ok(functions['api/index.ts'].maxDuration >= 80)
})
