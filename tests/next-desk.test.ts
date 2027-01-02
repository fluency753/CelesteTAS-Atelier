// Sending things in: the switch, what nobody else may see, who may do what, the way from a form to the list
// and back, and what is not taken. Written from next/desk.ts and the rules, not from the server.
import { after, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import type {
  ChapterPage,
  FilePage,
  HistoryPage,
  Index,
  Page,
  PersonPage,
  TextPage,
  Updates,
} from '../next/api.js'
import { clock, fingerprints, flat, frames, rooms, split } from '../next/core.js'
import {
  LIMITS,
  type Admin as AdminPage,
  type Me,
  type Mine as Own,
  type Mode,
  type Refusal,
  type Review,
  type Sent,
  type SentPage,
} from '../next/desk.js'
import { build, type Extra } from '../scripts/next-build.js'
import { people } from '../scripts/next-people.js'
import { proxy } from '../scripts/next-proxy.js'
import type { Chapter } from '../server/next-data.js'
import { load, missing, plan, write } from '../scripts/next-sync.js'
import { people as accounts, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { note as noted } from '../server/accounts.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { putAside } from '../server/next-desk.js'
import { CHAPTERS, type Now } from '../server/next-official.js'
import { DB, pool } from '../server/store.js'
import { EXTRA, ROOMS, at, change, folder, tas, world, type Mine } from './next-world.js'
import { put, rowsOf } from './rows.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const ORIGIN = 'http://localhost:5176'
const SITE = 'https://atelier.example'

/* ---------- the official repository, and files made from it ---------- */
const repo = world()
const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!
/** 4B starts with a command. */
const LOAD = 'console load 4b'
repo.commit('Load the chapter first', { '4B.tas': `${LOAD}\n   1\n\n${official('4B')}` }, at(3))
/** 7A is as long as the longest real one, with lines that come again and again. */
const LONG = Array.from({ length: 66 }, (_, r): [string, string[]] => [
  'l-' + r,
  Array.from({ length: 40 }, (_, i) =>
    i % 20 ? `${1 + ((r * 7 + i * 5) % 40)},${['R', 'L', 'R,J', 'R,X', 'L,K', 'R,U'][(r + i) % 6]}` : '1',
  ),
])
const timed = (parts: [string, string[]][]) =>
  tas(parts, frames(split(tas(parts, 0)).map((l, i) => [l, '', i + 1])).length)
/** The same keys, some frames shorter. */
const shorter = (l: string, by = 1) => `${parseInt(l) - by},${l.split(/,(.*)/)[1]}`
/** 7A with one line of each of these rooms that many frames shorter. */
const long = (rooms: Record<number, number>) =>
  timed(LONG.map(([id, l], r) => [id, rooms[r] ? [l[0], shorter(l[1], rooms[r]), ...l.slice(2)] : l]))
/** Before the last update l-20 and l-21 took a frame more each. */
const BEFORE = { 20: -1, 21: -1 }
repo.commit('Write the long one', { '7A.tas': long(BEFORE) }, at(3))
repo.commit('-2f 7A.tas from Cy', { '7A.tas': long({}) }, at(4))
/** 5A reads a part of 5S, and has four rooms of its own. */
const READS = 'Read,5S,Start,End'
{
  const [own, rest] = [official('5A').split(READS)[0], ROOMS['5A'].slice(1)]
  const lines = `${own}${tas(rest, 0).replace(/\nChapterTime.*\n/, '')}\n${READS}${official('5A').split(READS)[1]}`
  const count = frames(flat(split(lines), { '5S.tas': split(official('5S')) })).length
  repo.commit('More rooms', { '5A.tas': change(lines, [], 660 - count) }, at(3))
}
/** 4C has a loop in r-02. */
const LOOP = ['Repeat 3', '4,R,X', 'EndRepeat']
const looped = (loop = LOOP) =>
  timed(ROOMS['4C'].map(([id, l], r) => [id, r === 1 ? [...loop, ...l.slice(1)] : l]))
repo.commit('Loop', { '4C.tas': looped() }, at(3))
/** 3SHC goes on by itself in a room that begins in 3A. */
const RED =
  'Read,3A,lvl_r-01,lvl_r-03\n   7,R,K\n   9,L\n\n#lvl_s-01\n  40,R\n   1,R,J\nFileTime: 0:05.100(300)\n'
/** 6HC goes through many rooms, and whoever goes a better way changes many of them. */
const WIDE = Array.from({ length: 90 }, (_, r): [string, string[]] => [
  'm-' + r,
  Array.from(
    { length: 60 },
    (_, i) => `${2 + ((r * 5 + i * 3) % 37)},${['L', 'R,X', 'U', 'L,J'][(r + i) % 4]}`,
  ),
])
/** That many of its rooms a frame shorter, and in each of these so many lines with one more key. */
const wide = (many: number, lines = 0, was = WIDE) =>
  timed(
    was.map(([id, l], r) => [
      id,
      r < many ? [shorter(l[0]), ...l.slice(1).map((x, i) => (i < lines ? x + ',D' : x))] : l,
    ]),
  )
/** The second trip into a chapter, where nobody wrote down how long it takes. */
const TRIP = timed(['t-01', 't-02', 't-03'].map((r, i) => [r, [`${20 + i},R`, `${5 + i},L`]])).replace(
  /ChapterTime.*/,
  'MidwayChapterTime: 0:00.170(10)',
)
/** The one without a dash, but for the end of it. */
const NONE = timed([['d-01', ['20,R', '5,L,J']], ['d-02', ['21,R', '7,L']], ['d-03', ['22,R', '6,U,X']]]) // prettier-ignore
repo.commit('All of it', { '3SHC.tas': RED, '4SH1.tas': TRIP, '1D.tas': NONE, '6HC.tas': wide(0) }, at(3))
/** The frames of every other chapter that was made up: 75, 135 and 195 in its three rooms. */
const FRAMES = 405

const line = (chapter: string, room = 0) => ROOMS[chapter][room][1][0]
/** The official file with the first line of a room a little shorter. */
const faster = (chapter: string, room = 0, by = 1, text = official(chapter)) =>
  change(text, [[line(chapter, room), [shorter(line(chapter, room), by)]]], by)
/** 3C with a change in r-02, and these lines in that room too. */
const holding = (...lines: (string | string[])[]) =>
  faster('3C', 1).replace('#lvl_r-02\n', ['#lvl_r-02', ...lines.flat(), ''].join('\n'))

/* ---------- the site: two changes and a lead from a sync ---------- */
const env = await local(55731)
const peer = new DB(pool(env.url))
after(async () => {
  await peer.pool.end()
  await env.stop()
})
const db = env.db.pool
await accounts(env.db)
{
  const two = official('2B')
  const inA: [string, string[]] = [line('2B'), [shorter(line('2B'))]]
  const inB: [string, string[]] = [line('2B', 1), [shorter(line('2B', 1), 2)]]
  const mine: Mine = {
    chapter: '2B',
    text: change(two, [inA, inB], 3),
    changes: [
      { room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text: change(two, [inA], 1) },
      { room: 'r-02', frames: 2, single: 'single/2B_r-02_2f.tas', text: change(two, [inB], 2) },
    ],
  }
  const words = ['-3f 2B 0:01.000(1) -> 0:01.000(1)', '-1f [r-01]: 早 1 帧起跳', '-2f [r-02]: 少等 2 帧']
  const about = { how: '人再高一点就接得上', by: [EXTRA.uploader], gap: '高度差 0.5 像素', gap_size: 0.5 }
  const place = { id: '3a-r-02-lead', chapter: '3A', rooms: ['r-02'], frames: 1, at: repo.commits[0].sha }
  const extra: Extra = { ...EXTRA, leads: [{ ...place, ...about, tried: ['小改了一遍，没有。'] }] }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-desk-'))
  await folder(dir, repo, [mine], words, ['2B'])
  const seeds = await repo.record()
  const have = await load(db)
  const rows = await build(dir, extra, seeds.chapters, { entries: [], tracks: new Map() }, repo.textAt)
  await write(db, plan(rows, have, missing(have, seeds)), rows, have, seeds)
}
const app = makeApp(env.db, ORIGIN, users, repo.fetch)
/** The same site on another computer: it shares nothing with the first but the database. */
const other = makeApp(peer, ORIGIN, users, repo.fetch)
type Site = typeof app

/* ---------- people ---------- */
type Who = { name: string; id: string; cookie?: string; token?: string }
const NOBODY: Who = { name: 'nobody', id: '' }
const headersOf = ({ cookie, token }: Who): Record<string, string> => ({
  ...(cookie && { cookie }),
  ...(token && { authorization: 'Bearer ' + token }),
})
const JSONS = { 'content-type': 'application/json' }
const sessionOf = (res: Response) => res.headers.getSetCookie()[0].split(';')[0]
async function signIn(id: string): Promise<Who> {
  const init = { method: 'POST', headers: { ...JSONS, origin: ORIGIN }, body: JSON.stringify({ id }) }
  const res = await app.request('/api/auth/local', init)
  eq(res.status, 200)
  return { name: id, id, cookie: sessionOf(res) }
}
const Kai = await signIn('Kai')
const Mira = await signIn('Mira')
const Admin = await signIn('Admin')
const Admin2 = await signIn('Admin2')
let made = 0
const past = () => new Date(Date.now() - 1000).toISOString()
/** A new account with a session, put there directly. */
async function person(account: { name?: string; [key: string]: unknown } = {}, session: object = {}) {
  const id = 'p_' + ++made
  const secret = uid('s')
  const name = account.name ?? 'Person-' + made
  const expires = new Date(Date.now() + 86400e3).toISOString()
  await put(env.db, 'accounts', { id, role: 'contributor', admitted: true, ...account, name })
  await put(env.db, 'tokens', { id: hash(secret), owner: id, method: 'password', expires, ...session })
  return { name, id, cookie: 'atelier=' + secret, secret }
}
/** With a role that the old site had. It is nothing here. */
const Reviewer = await person({ name: 'Reviewer', role: 'moderator' })
const EVERY = ['candidate:write', 'review:write', 'attempt:write', 'discussion:write']
/** A program with a token of that account. The old site also gave out some that may do more. */
async function helper(who: Who, scopes = ['candidate:write']) {
  const name = 'Helper-' + ++made
  const secret = uid('at')
  const { id } = await put(env.db, 'agents', { name, type: 'ai', owner: who.id, scopes })
  const expires = new Date(Date.now() + 86400e3).toISOString()
  await put(env.db, 'tokens', { id: hash(secret), owner: who.id, agent: id, expires })
  return { name, id, token: secret }
}

/* ---------- asking ---------- */
async function ok<T>(answer: Response | Promise<Response>, status = 200) {
  const res = await answer
  const body = await res.text()
  assert.equal(res.status, status, `${res.status} instead of ${status}: ${body.slice(0, 400)}`)
  return JSON.parse(body) as T
}
let mode: Mode = 'off'
const loose = new Set<string>()
const statuses = new Set<number>()
/** Answers for one person must not be kept by anything in between, nor be read by another site. */
function note(what: string, res: Response) {
  const cache = res.headers.get('cache-control') ?? 'nothing'
  const open = res.headers.get('access-control-allow-origin')
  statuses.add(res.status)
  if (!/no-store/.test(cache) || /public|s-maxage/.test(cache) || open)
    loose.add(`${res.status} ${what.replace(/\/\d[a-z0-9-]+/, '/<id>')}: ${cache}, open to ${open}`)
}
/** Asks a private address, the way a page of the site does. */
async function send(
  who: Who,
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  { site = app, headers = {} }: { site?: Site; headers?: Record<string, string> } = {},
) {
  const res = await site.request('/api/next/' + path, {
    method,
    headers: {
      ...headersOf(who),
      ...(method !== 'GET' && who.cookie && { origin: ORIGIN }),
      ...(body !== undefined && JSONS),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  if (mode !== 'off' && (method !== 'GET' || READ.test(path))) note(`${method} ${path}`, res)
  return res
}
/** What there is to read. The others are only written to. */
const READ = /\.(json|tas)$|^login/
const get = async <T>(path: string, site = app) => ok<T>(site.request('/api/next/' + path))
const index = (site = app) => get<Index>('index.json?quick=1', site)

/** For these the page has the sentence itself. */
const KNOWN = ['SCOPE_DENIED', 'NOT_FOUND', 'RATE_LIMITED']
const silent = new Set<string>()
/** A refusal: its status, a code, and one sentence for the person. */
async function no(answer: Response | Promise<Response>, ...allowed: number[]) {
  const res = await answer
  const body = await res.text()
  const about = `${res.status} ${body.slice(0, 400)}`
  const fine = allowed.length ? allowed.includes(res.status) : res.status >= 400 && res.status < 500
  assert.ok(fine, `${allowed.join(' or ') || 'a refusal'} expected: ${about}`)
  const { code, details = {} } = (JSON.parse(body) as Refusal).error
  assert.match(code, /^[A-Z][A-Z_]+$/, about)
  const { say, field, ids } = details
  if (say === undefined) {
    if (!KNOWN.includes(code)) silent.add(`${res.status} ${code}`)
  } else {
    assert.match(say, /^[^\n]*[\u4e00-\u9fff]{2}[^\n]*$/, about)
    assert.doesNotMatch(say, /您|(?<!申)请(?!求)/, about)
  }
  return { status: res.status, code, say, field, ids, wait: res.headers.get('retry-after') }
}

/* ---------- what is sent ---------- */
const file = (text: string, more: object = {}) => ({
  kind: 'tas',
  text,
  how: '早 1 帧起跳，后面接续官方版',
  how_en: 'Jumps a frame earlier, official inputs from there on',
  by: 'Player C',
  ...more,
})
let leads = 0
const lead = (more: object = {}) => ({
  kind: 'lead',
  chapter: '2B',
  rooms: ['r-03'],
  how: `第 ${++leads} 种接法，差一点就接得上`,
  how_en: 'Another way to connect, a little short',
  by: 'Player C',
  ...more,
})
type One = { id: string; rev: number }
const give = async (who: Who, form: object) => ok<One>(send(who, 'submissions', form), 201)
const sent = async (who: Who, id: string) => ok<SentPage>(send(who, `submissions/${id}.json`))
const own = async (who: Who) => (await ok<Own>(send(who, 'submissions.json'))).items
const me = async (who: Who) => ok<Me>(send(who, 'me.json'))
const again = (who: Who, one: One, form: object, site = app) =>
  send(who, 'submissions/' + one.id, { ...form, rev: one.rev }, 'PUT', { site })
const withdraw = (who: Who, one: One, site = app) =>
  send(who, `submissions/${one.id}/withdraw`, { rev: one.rev }, 'POST', { site })
const decide = (who: Who, one: One, accept: boolean, reason?: string, site = app) =>
  send(who, `submissions/${one.id}/decision`, { rev: one.rev, accept, reason }, 'POST', { site })
/** As it is now, to be named in the next question. */
const now = async (id: string): Promise<One> => ({ id, rev: (await row(id)).rev })
/** Sent in and let onto the list. */
async function listed(who: Who, form: object) {
  const one = await give(who, form)
  await ok(decide(Admin, one, true))
  return now(one.id)
}
/** Every private address, with something that could be sent there. The first five are about one thing. */
const PRIVATE = (id = '2b-r-03-x1y2', rev = 1): [method: string, path: string, body?: object][] => [
  ['GET', `submissions/${id}.json`],
  ['GET', `submissions/${id}/file.tas`],
  ['GET', `submissions/${id}/sent.tas`],
  ['PUT', `submissions/${id}`, { ...file(faster('3B', 2)), rev }],
  ['POST', `submissions/${id}/withdraw`, { rev }],
  ['POST', `submissions/${id}/decision`, { rev, accept: true }],
  ['GET', 'submissions.json'],
  ['POST', 'submissions', lead()],
  ['GET', 'review.json'],
  ['POST', 'me', { name: 'Somebody' }],
  ['GET', 'tokens.json'],
  ['POST', 'tokens', { name: 'Opus', days: 30 }],
  ['POST', 'tokens/a_0123456789ab/revoke', {}],
  ['GET', 'admin.json'],
  ['POST', 'admin/Mira', { action: 'admit', reason: '老朋友，放宽一点', rev: 1 }],
  ['GET', 'me.json'],
  ['GET', 'login?to=submit'],
]

/* ---------- the database ---------- */
const TABLES = ['003-desk.sql', '005-people.sql', '006-drawn.sql']
  .map((file) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  .join('\n')
/** The way they were stored before both languages were asked for. */
const rowsWithoutEnglish = (id: string) =>
  db.query(
    "update atelier_desk.submissions set d=d #- '{entry,how_en}' #- '{entry,gap_en}' #- '{entry,tried_en}' where id=$1",
    [id],
  )
const row = async (id: string) =>
  (await db.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
const count = async () =>
  (await db.query('select count(*)::int as n from atelier_desk.submissions')).rows[0].n as number
/** Turns the switch and does nothing else. */
async function turn(to: Mode) {
  await db.query('update atelier_desk.state set mode=$1', [to])
  mode = to
}
/** What whoever ran it in the real game notes down. */
async function play(id: string) {
  await db.query('update atelier_desk.submissions set played=true where id=$1', [id])
  await db.query('update atelier_next.state set rev=rev+1')
}
/** Forgets how often somebody asked in the last minutes, not what was sent today. */
const calm = () =>
  db.query("delete from atelier.quotas where id not like '%:'||floor(extract(epoch from now())/86400)::text")
/** Nothing sent, nothing counted. */
async function clean(to: Mode = 'open') {
  await db.query('delete from atelier_desk.submissions')
  await db.query('delete from atelier.quotas')
  await db.query('update atelier_next.state set rev=rev+1')
  await turn(to)
}
/** Every row of these tables as text. Not the counters: they are there to be counted up. */
async function rows(...schemas: string[]): Promise<Record<string, string>> {
  const names = await db.query(
    `select schemaname||'.'||tablename as t from pg_tables
     where schemaname=any($1) and tablename not in ('quotas','errors') order by 1`,
    [schemas],
  )
  const all = await Promise.all(
    names.rows.map(({ t }) => db.query(`select x::text as line from ${t} x order by 1`)),
  )
  return Object.fromEntries(names.rows.map(({ t }, i) => [t, all[i].rows.map((r) => r.line).join('\n')]))
}
/** The names of the tables that are not what they were. */
const changed = (a: Record<string, string>, b: Record<string, string>) =>
  Object.keys({ ...a, ...b }).filter((t) => a[t] !== b[t])
const EVERYTHING = ['atelier', 'atelier_next', 'atelier_desk']

/* ---------- what the site shows to anybody ---------- */
type Seen = { status: number; head: string; body: string }
/** An answer without the number each request gets. */
async function seen(answer: Response | Promise<Response>): Promise<Seen> {
  const res = await answer
  const head = [...res.headers].filter(([k]) => k !== 'x-request-id').map((h) => h.join(': '))
  const body = (await res.text()).replace(/,"request_id":"[^"]*"/, '')
  return { status: res.status, head: head.join('\n'), body }
}
const LISTS = [
  'index.json',
  'index.json?quick=1',
  'updates.json',
  'rooms.json',
  'official.json',
  'official/3ag.json',
]
const pagesOf = (...chapters: string[]) =>
  chapters.map((c) => c.toLowerCase()).flatMap((c) => [`chapters/${c}.json`, `history/${c}.json`])
type Shown = Map<string, Seen>
async function look(site = app, who = NOBODY, pages = pagesOf(...CHAPTERS)): Promise<Shown> {
  const { entries } = await index(site)
  const paths = [...LISTS, ...pages, ...entries.map((e) => e.id + '.json')]
  const answers = paths.map((p) => seen(site.request('/api/next/' + p, { headers: headersOf(who) })))
  return new Map((await Promise.all(answers)).map((a, i) => [paths[i], a]))
}
/** Addresses that answer something else. The number of the state counts only when asked for. */
function differ(a: Shown, b: Shown, rev = false) {
  const text = (s?: Seen) =>
    s && [s.status, s.head, rev ? s.body : s.body.replace(/"rev":\d+/, '')].join('\n')
  return [...a.keys()].filter((p) => text(a.get(p)) !== text(b.get(p)))
}
/** What the descriptions, the archive and the closed interface of the old site say. */
async function around(who = NOBODY): Promise<Shown> {
  const paths = [
    '/openapi.json',
    '/join.txt',
    '/join.zh.txt',
    '/api/next/archive/index.json',
    '/api/v1/changes',
  ]
  const answers = await Promise.all(paths.map((p) => seen(app.request(p, { headers: headersOf(who) }))))
  return new Map(answers.map((a, i) => [paths[i], a]))
}
/** Where any of these words is found, whatever the case. */
const found = (shown: Shown, words: string[]) =>
  [...shown].flatMap(([path, { head, body }]) => {
    const all = (head + '\n' + body).toLowerCase()
    return words.filter((w) => all.includes(w.toLowerCase())).map((w) => `${path}: ${w}`)
  })
/** On the public list, on both computers. */
async function shows(id: string) {
  const on = await Promise.all(
    [app, other].map(async (s) => (await index(s)).entries.some((e) => e.id === id)),
  )
  eq(on[0], on[1], 'both computers show the same')
  return on[0]
}
/** An address like that one, for something that does not exist. */
const like = (id: string) => id.slice(0, -1) + (id.endsWith('7') ? '8' : '7')
/** Whoever asks for it by name is told what they are told about something that does not exist. */
async function denied(who: Who, id: string, about: string, ...allowed: number[]) {
  await calm()
  const { rev } = await row(id)
  for (const [i, [method, path, body]] of PRIVATE(id, rev).slice(0, 5).entries()) {
    const is = await seen(send(who, path, body, method))
    const [, away, form] = PRIVATE(like(id), rev)[i]
    const isNot = await seen(send(who, away, form, method))
    const what = `${about}: ${method} ${path} as ${who.name}`
    eq(is, isNot, what)
    assert.ok([404, ...allowed].includes(is.status), `${what}: ${is.status}`)
  }
}

/* ========== the switch ========== */
test('off: the same answers as without the tables, and no private address', async () => {
  const nothing = async (site: Site) => {
    for (const who of [NOBODY, Kai, Admin])
      for (const [method, path, body] of PRIVATE())
        eq((await send(who, path, body, method, { site })).status, 404, `${method} ${path} as ${who.name}`)
  }
  await db.query('drop schema atelier_desk cascade')
  const without = await look()
  await nothing(app)
  await db.query(TABLES)
  const before = await rows(...EVERYTHING)
  const late = makeApp(env.db, ORIGIN, users, repo.fetch)
  for (const site of [app, late, other]) {
    eq(differ(without, await look(site), true), [])
    await nothing(site)
  }
  eq((await index()).desk, undefined)
  eq(changed(before, await rows(...EVERYTHING)), [])
})

test('paused takes nothing new, off hides what was listed, open shows it again', async () => {
  await clean('off')
  const before = await look()
  await turn('open')
  eq((await index()).desk, 'open')
  const one = await listed(Kai, file(faster('3B')))
  const short = (await row(one.id)).sha.slice(0, 12)
  const addresses = [`${one.id}.json`, `text/3b/${short}.json`, `files/${short}/3B.tas`]
  const statusOf = (site = app) =>
    Promise.all(addresses.map(async (p) => (await site.request('/api/next/' + p)).status))
  const waits = await give(Kai, lead())

  await turn('paused')
  eq((await index()).desk, 'paused')
  eq([await shows(one.id), await statusOf()], [true, [200, 200, 200]])
  eq((await me(Kai)).signed_in, true)
  eq((await own(Kai)).map((x) => x.id).sort(), [one.id, waits.id].sort())
  eq((await sent(Kai, waits.id)).stage, 'waiting')
  eq((await send(Kai, `submissions/${one.id}/file.tas`)).status, 200)
  for (const form of [lead(), file(faster('3C'))])
    assert.ok((await no(send(Kai, 'submissions', form), 403, 409, 503)).say)
  eq(await count(), 2)
  await ok(withdraw(Kai, waits)) // open otherwise

  await turn('off')
  for (const site of [app, other]) {
    eq(differ(before, await look(site)), [])
    eq(await statusOf(site), [404, 404, 404])
  }
  for (const [method, path, body] of PRIVATE(one.id, one.rev))
    eq((await send(Admin2, path, body, method)).status, 404, path)
  await turn('open')
  eq([await shows(one.id), await statusOf()], [true, [200, 200, 200]])
})

/* ========== what nobody else may see ========== */
test('what waits, came back or was withdrawn shows nowhere', async () => {
  await clean()
  const writer = await person({ name: 'zqwkvjsender' })
  const strangers: [Who, ...allowed: number[]][] = [
    [NOBODY, 401],
    [Mira],
    [Reviewer],
    [await helper(Mira, EVERY)],
    [await helper(Admin, EVERY)],
    [await helper(writer, EVERY)], // it did not send this
    [await person({ role: 'admin', suspended: true }), 401, 403],
  ]
  // Every field holds a word that is nowhere else, and one line of keys does.
  const text = change(
    official('3B'),
    [[line('3B'), ['# zqwkvjcomment 换了一种按法', '2,F,143.159753', shorter(line('3B'), 3)]]],
    1,
  )
  const name = 'zqwkvjname.tas'
  const video = 'https://video.example/zqwkvjvideo'
  const before = await look()
  const one = await give(
    writer,
    file(text, {
      how: 'zqwkvjhow1 早 1 帧起跳',
      how_en: 'zqwkvjhow3 earlier',
      by: 'zqwkvjby1 和 zqwkvjmodel',
      video,
      name,
    }),
  )
  const about = {
    ...{ how: 'zqwkvjhow2 人再高一点就接得上', how_en: 'zqwkvjhow4 a little higher', by: 'zqwkvjby2' },
    ...{ gap: 'zqwkvjgap 差 0.3 像素', gap_en: 'zqwkvjgap2 0.3 px off' },
    ...{ tried: ['zqwkvjtried1 早一帧', 'zqwkvjtried2 晚一帧'], tried_en: ['zqwkvjtried3', 'zqwkvjtried4'] },
  }
  const two = await give(writer, lead({ chapter: '8A', rooms: ['r-02'], ...about }))
  const short = (await sent(writer, one.id)).file!.sha256.slice(0, 12)
  const words = ['zqwkvj', '143.159753', one.id, two.id, short, hash(text).slice(0, 12)]
  const hidden = async (stage: string) => {
    await calm()
    eq([(await row(one.id)).stage, (await row(two.id)).stage], [stage, stage])
    for (const [site, who, pages] of [
      [app, NOBODY, pagesOf(...CHAPTERS)],
      [other, NOBODY, pagesOf('3B', '8A')],
      [app, writer, pagesOf('3B', '8A')], // these answers are kept and shared, whoever asked for them
      [app, Admin, pagesOf('3B', '8A')],
    ] as const) {
      const shown = await look(site, who, [...pages])
      eq(found(shown, words), [], stage)
      eq(differ(shown, before), [], stage)
    }
    eq(found(await around(), words), [], stage)
    eq(found(await around(Reviewer), words), [], stage)
    for (const [real, none] of [
      [`next/${one.id}.json`, `next/${like(one.id)}.json`],
      [`next/${two.id}.json`, `next/${like(two.id)}.json`],
      [`next/text/3b/${short}.json`, 'next/text/3b/0123456789ab.json'],
      [`next/files/${short}/${name}`, `next/files/0123456789ab/${name}`],
      [`next/archive/${short}/3b.zip`, 'next/archive/0123456789ab/3b.zip'],
    ]) {
      const [is, isNot] = [await seen(app.request('/api/' + real)), await seen(app.request('/api/' + none))]
      eq([is.status, is], [404, isNot], `${stage}: ${real}`)
    }
    for (const [who, ...allowed] of strangers) {
      for (const { id } of [one, two]) await denied(who, id, stage, ...allowed)
      for (const path of ['submissions.json', 'review.json'])
        eq(found(new Map([[path, await seen(send(who, path))]]), words), [], `${path} as ${who.name}`)
    }
    eq([(await row(one.id)).stage, (await row(two.id)).stage], [stage, stage])
  }
  await hidden('waiting')
  for (const { id } of [one, two])
    await ok(
      decide(Admin, await now(id), false, 'zqreason：zqwkvjcomment 这一行去掉，zqwkvjhow 也说清楚一点。'),
    )
  await hidden('returned')
  for (const { id } of [one, two]) await ok(withdraw(writer, await now(id)))
  await hidden('withdrawn')

  // Nothing of it is left in the database either, but for the name of the account.
  for (const { id } of [one, two]) {
    const { body, sha, d, log } = await row(id)
    eq([body, sha], [null, null])
    assert.doesNotMatch(JSON.stringify([d, log]), /zqwkvj|143\.159753/i)
  }
  const all = Object.entries(await rows(...EVERYTHING)).filter(
    ([t]) => !/\.(accounts|tokens|agents)$/.test(t),
  )
  for (const word of ['zqwkvj', '143.159753', short])
    for (const [table, text] of all)
      for (const w of [word, Buffer.from(word).toString('hex')])
        assert.ok(!text.toLowerCase().includes(w), `${table} still has ${word}`)
  const left = await own(writer)
  eq(left.map((x) => [x.stage, x.chapter, x.rooms].join(' ')).sort(), [
    'withdrawn 3B r-01',
    'withdrawn 8A r-02',
  ])
  const pages = [await sent(writer, one.id), await sent(writer, two.id)]
  assert.doesNotMatch(JSON.stringify([left, pages]).replaceAll('zqwkvjsender', ''), /zqwkvj/i)
  // The number of the state goes up when something visible changes. Here nothing did.
  eq(differ(before, await look(), true), [], 'from outside it can be told that something was sent')
})

test('the same file waits already, and the second sender is not told', async () => {
  await clean()
  const form = file(faster('3B'))
  const [first, second] = [await person(), await person()]
  const a = await send(first, 'submissions', form)
  const b = await send(second, 'submissions', form)
  eq([a.status, b.status], [201, 201])
  const [one, two] = [(await a.json()) as One, (await b.json()) as One]
  const plain = async (who: Who, id: string) =>
    JSON.stringify(await sent(who, id))
      .replaceAll(id, '<id>')
      .replaceAll(who.name, '<name>')
      .replace(/\d{4}(-\d\d){2}T(\d\d:){2}\d\dZ/g, (t) => (Date.now() - Date.parse(t) < 60e3 ? '<now>' : t))
  eq(await plain(second, two.id), await plain(first, one.id))
  const { same_room, also_waiting } = await sent(second, two.id)
  eq([same_room, also_waiting], [[], []])
  const stem = (id: string) => id.replace(/-\d{1,3}$/, '')
  assert.notEqual(stem(two.id), stem(one.id), 'numbered: the second can tell that there is a first')
  const read = await sent(Admin, two.id)
  eq([read.also_waiting, read.same], [[one.id], []], 'a reviewer is told')

  // Once the first is on the list, a reviewer sees that the second is the same before trying to let it in.
  await ok(decide(Admin, one, true))
  eq((await sent(Admin, two.id)).same, [one.id])
  eq((await sent(second, two.id)).same, undefined)
  eq((await sent(Admin, one.id)).same, [], 'not the same as itself')
})

/* ========== who may do what ========== */
test('signed out, suspended, expired and revoked', async () => {
  await clean()
  const one = await give(Kai, lead())
  const nobody = await me(NOBODY)
  assert.ok(!nobody.signed_in)
  only(nobody, ['signed_in', 'discord', 'try'])
  const is = new Map(nobody.try!.map((x) => [x.id, x.is]))
  eq([nobody.discord, is.get('Kai'), is.get('Admin'), is.get('Sol')], [false, 'user', 'reviewer', 'user'])

  const [late, revoked] = [await person({}, { expires: past() }), await person({}, { revoked: past() })]
  const blocked = await person({ suspended: true })
  const blockedAdmin = await person({ role: 'admin', suspended: true })
  const before = await rows(...EVERYTHING)
  for (const who of [NOBODY, late, revoked, { ...NOBODY, cookie: 'atelier=made-up' }]) {
    await calm()
    for (const [method, path, body] of PRIVATE(one.id, one.rev).slice(0, 9)) {
      const { status } = await no(send(who, path, body, method))
      const fine = status === 401 || (path.includes(one.id) && status === 404)
      assert.ok(fine, `${method} ${path} as ${who.name}: ${status}`)
    }
    eq((await me(who)).signed_in, false)
  }
  const blockedMe = await me(blocked)
  eq([blockedMe.signed_in, blockedMe.signed_in && blockedMe.suspended], [true, true])
  eq(await own(blocked), [])
  await no(send(blocked, 'submissions', lead()), 403)
  await no(send(blocked, 'submissions', file(faster('3B'))), 403)
  await no(send(blockedAdmin, 'review.json'), 403, 404)
  await no(decide(blockedAdmin, one, true), 403, 404)
  eq(changed(before, await rows(...EVERYTHING)), [])
})

test('a program with a token sends for its owner, and sees only what it sent', async () => {
  await clean()
  const kai = await person()
  const [tool, twin] = [await helper(kai), await helper(kai)]
  const one = await give(tool, lead({ by: 'Model X' })) // no Origin: programs do not send one
  const two = await give(kai, lead())
  const page = await sent(kai, one.id)
  eq([page.sender, page.agent, page.by, page.mine], [kai.name, tool.name, 'Model X', true])
  eq((await sent(Admin, one.id)).agent, tool.name)
  eq((await sent(Admin, two.id)).agent, undefined)
  eq(
    (await own(kai)).map((x) => [x.id, x.agent]).sort(),
    [
      [one.id, tool.name],
      [two.id, undefined],
    ].sort(),
  )
  eq(
    (await own(tool)).map((x) => x.id),
    [one.id],
  )
  eq(await own(twin), [])
  eq((await sent(tool, one.id)).how, page.how)
  await denied(tool, two.id, 'sent from the browser')
  await denied(twin, one.id, 'sent by another program')
  await denied(twin, two.id, 'sent from the browser')
  const next = await ok<One>(again(tool, one, lead({ how: '改过一次的说法，还差一点' })))
  await ok(withdraw(tool, next))
  await ok(withdraw(kai, await give(tool, lead())))

  // Without the right to send there is nothing it can write.
  const weak = await helper(kai, EVERY.slice(1))
  const before = await rows('atelier_next', 'atelier_desk')
  for (const [method, path, body] of PRIVATE(two.id, two.rev))
    if (method !== 'GET') await no(send(weak, path, body, method), 403)
  // Not even with it is there another name for its owner, or a decision.
  await no(send(tool, 'me', { name: 'Renamed' }), 401, 403, 404)
  const waits = await give(Mira, lead())
  const desk = await rows('atelier_next', 'atelier_desk')
  for (const who of [await helper(Admin, EVERY), await helper(Admin2, EVERY)]) {
    await no(decide(who, waits, true), 404)
    await no(decide(who, waits, false, '这里还接不上。'), 404)
    await no(send(who, 'review.json'), 401, 403, 404)
  }

  const refuse = async (who: Who, about: string) => {
    for (const headers of [{}, { origin: ORIGIN }] as Record<string, string>[])
      eq((await send(who, 'submissions', lead(), 'POST', { headers })).status, 401, about)
    eq((await send(who, 'submissions.json')).status, 401, about)
  }
  await refuse({ ...NOBODY, cookie: 'atelier=' + tool.token }, 'a token in the cookie')
  await refuse({ ...NOBODY, token: kai.secret }, 'a session in the header')
  await refuse({ ...NOBODY, token: 'at_made-up' }, 'a token nobody has')
  await refuse({ ...kai, token: 'at_made-up' }, 'a session beside a token nobody has')
  const [late, revoked, dropped] = [await helper(kai), await helper(kai), await helper(kai)]
  const stopped = await person()
  const orphan = await helper(stopped)
  await put(env.db, 'tokens', { id: hash(late.token), expires: past() })
  await put(env.db, 'tokens', { id: hash(revoked.token), revoked: past() })
  await put(env.db, 'agents', { id: dropped.id, revoked: past() })
  await put(env.db, 'accounts', { id: stopped.id, suspended: true })
  await refuse(late, 'expired')
  await refuse(revoked, 'revoked')
  await refuse(dropped, 'its program was revoked')
  await no(send(orphan, 'submissions', lead()), 401, 403)
  eq(changed(before, desk), ['atelier_desk.submissions'], 'what Mira sent')
  eq(changed(desk, await rows('atelier_next', 'atelier_desk')), [])
})

test('a program is not told what its owner sent from the browser', async () => {
  await clean()
  const kai = await person()
  const [tool, twin] = [await helper(kai), await helper(kai)]
  const form = file(faster('3B'))
  const one = await give(kai, form)
  const two = await give(tool, lead({ how: '同一句话，两个程序都交' }))
  const answers = [
    await seen(send(tool, 'submissions', form)),
    await seen(send(twin, 'submissions', lead({ how: '同一句话，两个程序都交' }))),
  ]
  eq(found(new Map(answers.map((a, i) => [['the browser', 'another program'][i], a])), [one.id, two.id]), [])
})

test('nobody lets in their own, and only administrators let in anything', async () => {
  await clean()
  const mine = await give(Admin, lead())
  const page = await sent(Admin, mine.id)
  eq([page.mine, page.can], [true, { edit: true, withdraw: true, decide: false }])
  await no(decide(Admin, mine, true), 403)
  await no(decide(Admin, mine, false, '自己退自己。'), 403)
  eq((await row(mine.id)).stage, 'waiting')

  const kais = await give(Kai, lead())
  await no(decide(Kai, kais, true), 403, 404)
  for (const who of [Mira, Reviewer]) {
    await no(decide(who, kais, true), 404)
    await no(send(who, 'review.json'), 403, 404)
  }
  for (const who of [Mira, Admin, Reviewer]) {
    await no(withdraw(who, kais), 403, 404)
    await no(again(who, kais, lead()), 403, 404)
  }
  eq([(await row(kais.id)).stage, (await row(kais.id)).rev], ['waiting', 1])
  // The numbers and the lists of a reviewer. Their own do not wait for them.
  const roles = [await me(Kai), await me(Reviewer), await me(Admin), await me(Admin2)]
  const told = roles.map((r) => r.signed_in && [r.name, r.reviewer, r.waiting].join(' '))
  eq(told, ['Kai false ', 'Reviewer false ', 'Admin true 1', 'Admin2 true 2'])
  const { waiting, listed: none } = await ok<Review>(send(Admin2, 'review.json'))
  eq([waiting.map((x) => x.id), none], [[mine.id, kais.id], []], 'oldest first')
  const theirs = await sent(Admin, kais.id)
  eq([theirs.mine, theirs.can], [false, { edit: false, withdraw: false, decide: true }])
  await ok(decide(Admin2, mine, true))
  // Two in one second have no order.
  await db.query("update atelier_desk.submissions set listed=listed-interval '1 minute' where stage='listed'")
  await ok(decide(Admin, kais, true))
  const both = await ok<Review>(send(Admin2, 'review.json'))
  eq([both.waiting, both.listed.map((x) => x.id)], [[], [kais.id, mine.id]], 'newest first')
})

test('a write with a cookie comes from a page of this site', async () => {
  await clean()
  const kais = await give(Kai, lead())
  const before = await rows(...EVERYTHING)
  for (const origin of [
    undefined,
    '',
    'null',
    'https://evil.example',
    ORIGIN + '.evil.example',
    'http://localhost:5177',
    ORIGIN.replace('http', 'https'),
  ])
    for (const [method, path, body] of PRIVATE(kais.id, kais.rev).filter(([m]) => m !== 'GET')) {
      const who = path.endsWith('decision') ? Admin : Kai
      const headers = { ...headersOf(who), ...JSONS, ...(origin !== undefined && { origin }) }
      const res = await app.request('/api/next/' + path, { method, headers, body: JSON.stringify(body) })
      note(`${method} ${path}`, res)
      assert.ok(!res.ok, `${method} ${path} from ${origin}`)
      await no(res, 400, 401, 403)
    }
  // Neither does a form of another site get through, which can only send plain text.
  for (const type of ['text/plain', 'application/x-www-form-urlencoded'])
    await no(send(Kai, 'submissions', lead(), 'POST', { headers: { 'content-type': type } }))
  eq(changed(before, await rows(...EVERYTHING)), [])
})

test('asking changes nothing', async () => {
  await clean()
  const one = await give(Kai, file(faster('3B')))
  const two = await listed(Kai, lead())
  const tool = await helper(Kai)
  const before = await rows(...EVERYTHING)
  for (const who of [NOBODY, Kai, Mira, Admin, tool])
    for (const { id } of [one, two]) for (const [, path] of PRIVATE(id)) await send(who, path)
  await look()
  eq(changed(before, await rows(...EVERYTHING)), [])
})

/* ========== from a form to the list and back ========== */
function justNow(time?: string) {
  assert.match(time ?? '', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
  assert.ok(Math.abs(Date.now() - Date.parse(time!)) < 60e3, time)
}
const SENT = [
  ...['id', 'kind', 'stage', 'played', 'rev', 'chapter', 'rooms', 'frames', 'how', 'how_en', 'by', 'sender'],
  ...['agent', 'mine', 'pending', 'sent', 'listed', 'reason'],
] as (keyof Sent)[]
const SENT_PAGE = [
  ...['entry', 'video', 'file', 'text', 'gap', 'gap_en', 'tried', 'tried_en', 'comments'],
  ...['same_room', 'same', 'also_waiting', 'account', 'log', 'can', ...SENT],
] as (keyof SentPage)[]
/** Nothing is told that the contract does not name. */
function only(o: object, keys: string[]) {
  const more = Object.entries(o).filter(([k, v]) => v !== undefined && !keys.includes(k))
  eq(more, [])
}
/** What the records say about each chapter, but for its color. */
const records = (all: Index['chapters']) => Object.entries(all).map(([id, { state, ...rest }]) => [id, rest])

test('a file: sent, let in, played, withdrawn', async () => {
  await clean()
  const who = await person()
  const before = await look()
  const was = await index()
  const oldTables = await rows('atelier')
  const text = faster('2B', 2)
  const video = 'https://video.example/watch?v=1&t=2'
  const form = { how: '早 1 帧落地，下一间照旧', by: 'Player D with Model Y' }
  const one = await give(who, file(text, { ...form, video, name: '3A.tas' }))
  eq(one.rev, 1)

  // For its owner and the reviewers, before anybody else.
  const page = await sent(who, one.id)
  only(page, SENT_PAGE)
  eq(
    [page.id, page.kind, page.stage, page.played, page.rev, page.sender, page.agent, page.mine],
    [one.id, 'tas', 'waiting', false, 1, who.name, undefined, true],
  )
  eq([page.chapter, page.rooms, page.frames], ['2B', ['r-03'], 1], 'the name of the file is only a hint')
  eq([page.how, page.by, page.video, page.text], [form.how, form.by, video, text])
  eq([page.listed, page.reason, page.gap, page.tried, page.account], Array(5).fill(undefined))
  eq([page.same_room, page.also_waiting, page.comments], [[], [], []])
  eq(page.can, { edit: true, withdraw: true, decide: false })
  justNow(page.sent)
  eq(
    page.log.map((e) => e.what),
    ['sent'],
  )
  for (const e of page.log) only(e, ['at', 'what', 'reason'])
  const { url, name, lines, ...about } = page.file!
  const size = { frames: FRAMES - 1, time: clock(FRAMES - 1), bytes: Buffer.byteLength(text) }
  eq(about, { ...size, sha256: hash(text) })
  assert.match(name, /\.tas$/)
  assert.ok([0, 1].includes(split(text).length - lines), `${lines} lines`)
  const raw = await app.request(new URL(url, ORIGIN).pathname, { headers: headersOf(who) })
  note('GET submissions/<id>/file.tas', raw)
  eq([raw.headers.get('x-sha256'), await raw.text()], [hash(text), text])
  const { entry } = page
  eq([entry!.id, entry!.status, entry!.how, entry!.frames], [one.id, 'unverified', form.how, 1])
  const fresh = entry!.compare[0].versions.find((v) => v.raw)
  eq(fresh?.raw?.[0].trim(), shorter(line('2B', 2)), 'nobody else can fetch its keys yet')
  const theirs = await sent(Admin, one.id)
  only(theirs, SENT_PAGE)
  eq([theirs.mine, theirs.text, theirs.entry!.how], [false, text, form.how])
  eq(theirs.account!.id, who.id)

  // On the list.
  const { rev } = await index()
  await ok(decide(Admin, one, true))
  const list = await index()
  assert.ok(list.rev > rev)
  eq([list.count, list.entries.length], [was.count + 1, was.count + 1])
  const head = list.entries.find((e) => e.id === one.id)!
  eq(
    [head.status, head.by.join('、'), head.sender, head.rooms, head.frames, head.how, head.official.state],
    ['unverified', form.by, who.name, ['r-03'], 1, form.how, 'unchanged'],
  )
  justNow(head.uploaded)
  const live = await sent(who, one.id)
  eq([live.stage, live.sent, live.played], ['listed', head.uploaded, false])
  eq(records(list.chapters), records(was.chapters), 'the fastest, and by how much')
  const chapter = await get<ChapterPage>('chapters/2b.json')
  eq([chapter.faster_by, chapter.fastest.from, chapter.state], [3, 'atelier', 'faster_than_official'])
  const mark = (await get<HistoryPage>('history/2b.json')).entries.find((e) => e.id === one.id)!
  eq([mark.before.map(([r]) => r), mark.after.map(([r]) => r)], [['r-03'], ['r-03']])
  assert.notEqual(mark.before[0][1], mark.after[0][1])
  const { batches } = await get<Updates>('updates.json')
  eq(batches.length, 2)
  const [{ add, ...batch }] = batches
  eq(batch, { at: head.uploaded, by: who.name, sent: true, change: [], gone: [], files: [] })
  const [spot, ...more] = add
  eq(more, [])
  eq(
    [spot.id, spot.chapter, spot.rooms, spot.frames, spot.status, spot.by],
    [one.id, '2B', ['r-03'], 1, 'unverified', head.by],
  )
  const p = await get<Page>(one.id + '.json')
  eq([p.status, p.how, p.by, p.sender, p.video], ['unverified', form.how, head.by, who.name, video])
  const [c, ...rest] = p.changes!
  eq(
    [c.room, c.file, c.old, c.new, c.fits_official_now, rest],
    ['r-03', '2B.tas', [line('2B', 2)], [shorter(line('2B', 2))], true, []],
  )
  eq(p.changes, entry!.changes, 'the page is what the sender was shown')
  eq([p.download!.frames, p.download!.replayed], [FRAMES - 1, null])
  const short = hash(text).slice(0, 12)
  assert.ok(p.compare[0].versions.some((v) => v.text === short))
  const addresses = [new URL(p.download!.url).pathname, `/api/next/text/2b/${short}.json`]
  const got = await app.request(addresses[0])
  eq([got.status, got.headers.get('x-sha256'), await got.text()], [200, hash(text), text])
  eq((await ok<TextPage>(app.request(addresses[1]))).lines, split(text))
  // It can be withdrawn. An answer that everything in between keeps for a year can not.
  for (const path of addresses) {
    const cache = (await app.request(path)).headers.get('cache-control')!
    const longest = Math.max(0, ...[...cache.matchAll(/max-?age=(\d+)/g)].map((m) => +m[1]))
    assert.ok(longest <= 300 && !/immutable/.test(cache), `${path} may be kept: ${cache}`)
  }
  eq(changed(oldTables, await rows('atelier')), [], 'the old tables are not involved')

  await play(one.id)
  const done = await index()
  eq(done.entries.find((e) => e.id === one.id)!.status, 'verified')
  eq((await get<Page>(one.id + '.json')).status, 'verified')
  eq((await sent(who, one.id)).played, true)
  const seen = [await get<Page>(one.id + '.json')]
  for (const a of [who, Admin]) seen.push((await sent(a, one.id)).entry!)
  for (const { status, download } of seen) eq([status, download!.replayed], ['verified', 'game'])
  eq(records(done.chapters), records(was.chapters), 'still not in our file')

  // Gone again.
  await ok(withdraw(who, await now(one.id)))
  eq(differ(before, await look()), [])
  for (const path of [`/api/next/${one.id}.json`, ...addresses])
    eq((await app.request(path)).status, 404, path)
  assert.ok((await index()).rev > done.rev)
  const gone = await sent(who, one.id)
  eq(
    [gone.stage, gone.entry, gone.text, gone.file, gone.video],
    ['withdrawn', null, ...Array(3).fill(undefined)],
  )
})

test('a reviewer is told since when there is an account, written like every other time', async () => {
  await clean()
  const { account } = await sent(Admin, (await give(await person(), lead())).id)
  justNow(account!.since)
})

test('a change in a room where our own file has another one shows the keys that were sent', async () => {
  await clean()
  const text = faster('2B', 0, 4)
  const one = await give(Kai, file(text))
  const keys = shorter(line('2B'), 4)
  const page = await sent(Kai, one.id)
  eq([page.same_room, page.frames], [['2b-r-01'], 4])
  const raw = page.entry!.compare[0].versions.flatMap((v) => (v.raw ? [v.raw[0].trim()] : []))
  eq(raw, [keys])
  await ok(decide(Admin, one, true))
  const p = await get<Page>(one.id + '.json')
  eq(
    p.changes!.map((c) => c.new),
    [[keys]],
  )
  assert.ok(p.compare[0].versions.some((v) => v.text === hash(text).slice(0, 12)))
  eq(p.compare[0].others, ['2b-r-01'])
})

/** 2B the way our file has it: r-01 a frame shorter, r-02 two. */
const OURS = change(
  official('2B'),
  [
    [line('2B'), [shorter(line('2B'))]],
    [line('2B', 1), [shorter(line('2B', 1), 2)]],
  ],
  3,
)
const onOurs = (room: number, by = 1, text = OURS) => {
  const was = split(text)[split(text).indexOf(`#lvl_r-0${room + 1}`) + 1].trim()
  return change(text, [[was, [shorter(was, by)]]], by)
}
test('a file that was made on ours counts only what is new since', async () => {
  await clean()
  const before = await index()
  const text = onOurs(2)
  const one = await give(Kai, file(text))
  const page = await sent(Kai, one.id)
  eq([page.rooms, page.frames, page.same_room], [['r-03'], 1, []])
  const about = { time: clock(FRAMES - 3), frames: FRAMES - 3 }
  const { file: url, ...on } = page.entry!.made_on!
  eq(on, about)
  eq(await (await app.request(new URL(url).pathname)).text(), OURS)
  eq([page.entry!.base.frames, page.entry!.base.current, page.file!.frames], [FRAMES, true, FRAMES - 4])
  await ok(decide(Admin, one, true))

  const p = await get<Page>(one.id + '.json')
  eq([p.id, p.rooms, p.frames, p.official.state, p.status], [one.id, ['r-03'], 1, 'unchanged', 'unverified'])
  assert.match(one.id, /^2b-r-03-/)
  const [c, ...more] = p.changes!
  const at = split(OURS).findIndex((l) => l.trim() === line('2B', 2)) + 1
  eq([c.room, c.from, c.to, c.new, more], ['r-03', at, at, [shorter(line('2B', 2))], []])
  assert.match(p.apply!, /made_on/)
  // The whole file, as it was sent.
  const got = await app.request(new URL(p.download!.url).pathname)
  eq([await got.text(), p.download!.frames], [text, FRAMES - 4])
  // Side by side with what it was made on, and the official one can be picked.
  const [place] = p.compare
  eq([place.against, place.versions.map((v) => v.id)], ['on', ['official', 'new', 'on']])
  const short = hash(OURS).slice(0, 12)
  eq(place.versions[2], { ...place.versions[2], name: '收录版', source: 'atelier', text: short })
  eq((await get<TextPage>(`text/2b/${short}.json`)).lines, split(OURS))

  // Our own entries, our file and everything about the chapter stay as they were. Only this one comes in.
  const list = await index()
  eq(
    list.entries.filter((e) => e.id !== one.id),
    before.entries,
  )
  eq(records(list.chapters), records(before.chapters))
  const { batches } = await get<Updates>('updates.json')
  eq(
    batches[0].add.map((e) => [e.id, e.rooms, e.frames]),
    [[one.id, ['r-03'], 1]],
  )
  // Whoever sends the same change made on the official file sends what is there.
  const again = await no(send(Mira, 'submissions', file(faster('2B', 2))))
  eq([again.code, again.ids], ['ALREADY_HERE', [one.id]])
})
test('a room that ours had changed already is held against ours', async () => {
  await clean()
  const one = await listed(Kai, file(onOurs(0, 2)))
  const p = await get<Page>(one.id + '.json')
  eq([p.rooms, p.frames, p.official.state], [['r-01'], 2, 'unchanged'])
  const [c] = p.changes!
  eq([c.old, c.new], [[shorter(line('2B'))], [shorter(line('2B'), 3)]], 'our line, not the official one')
  const [{ against, versions, others }] = p.compare
  const ours = versions.find((v) => v.id === against)!
  eq([ours.text, others], [hash(OURS).slice(0, 12), ['2b-r-01']])
  assert.ok(versions.some((v) => v.id === 'official'))
})
test('a room of ours that is back at the official keys is one of those that changed', async (t) => {
  await clean()
  const was = (await db.query("select d from atelier_next.chapters where id='7A'")).rows[0].d as Chapter
  const like = (await db.query("select d from atelier_next.chapters where id='2B'")).rows[0].d as Chapter
  const put = async (d: object) => {
    await db.query("update atelier_next.chapters set d=$1 where id='7A'", [JSON.stringify(d)])
    await db.query('update atelier_next.state set rev=rev+1')
  }
  const total = frames(split(official('7A')).map((l, n) => [l, '', n + 1])).length
  const text = long({ 3: 1, 9: 1, 12: 1 })
  const [body, sha] = [Buffer.from(text), hash(text)]
  const { now: today } = (await db.query("select now from atelier_next.official where chapter='7A'")).rows[0] as { now: Now } // prettier-ignore
  const mine = {
    ...like.ours[0],
    ...{ sha, name: '7A.tas', time: clock(total - 3), frames: total - 3, sent: undefined },
    ...{
      rooms: fingerprints(rooms(flat(split(text)))),
      base: { ...like.ours[0].base, commit: today.commit, text: today.text },
    },
  }
  await db.query('insert into atelier_next.files(sha,chapter,name,body) values($1,$2,$3,$4)', [sha, '7A', '7A.tas', body]) // prettier-ignore
  t.after(async () => {
    await put(was)
    await db.query('delete from atelier_next.files where sha=$1', [sha])
  })
  await put({ ...was, ours: [mine] })
  // l-12 is given back for two frames in l-20.
  const page = async (rooms: Record<number, number>) => {
    await clean()
    const { id } = await listed(Kai, file(long(rooms)))
    return get<Page>(id + '.json')
  }
  const p = await page({ 3: 1, 9: 1, 20: 2 })
  eq([p.rooms, p.frames, p.made_on!.frames], [['l-12', 'l-20'], 1, total - 3])
  eq([p.official.state, p.compare.map((c) => c.against)], ['unchanged', ['ours', 'on']])
  // As far from ours as from the official one: then it was made on that.
  const q = await page({ 3: 1, 20: 2 })
  eq([q.rooms, q.frames, q.made_on], [['l-3', 'l-20'], 3, undefined])
})
test('what is not made on ours is what it was', async () => {
  await clean()
  // One of the changes of ours and something else: then it is not clear, and it counts from the official file.
  const mixed = change(official('2B'), [[line('2B', 1), [shorter(line('2B', 1), 2)]]], 2)
  const cases: [what: string, text: string, rooms: string[], frames: number][] = [
    ['made on the official one', faster('2B', 2), ['r-03'], 1],
    ['another way in a room of ours', faster('2B', 0, 4), ['r-01'], 4],
  ]
  for (const [what, text, rooms, frames] of cases) {
    await clean()
    const one = await listed(Kai, file(text))
    const p = await get<Page>(one.id + '.json')
    eq([p.rooms, p.frames, p.made_on, p.compare[0].against], [rooms, frames, undefined, undefined], what)
    eq('on' in (await row(one.id)).d.entry, false, what)
  }
  const { code, ids } = await no(send(Kai, 'submissions', file(mixed)))
  eq([code, ids], ['ALREADY_HERE', ['2b-r-02']])
  // Ours itself, and ours with a slower room.
  const same = await no(send(Kai, 'submissions', file(OURS)))
  eq([same.code, same.ids!.sort()], ['ALREADY_HERE', ['2b-r-01', '2b-r-02']])
  const slow = await no(send(Kai, 'submissions', file(onOurs(2, -1))))
  eq(slow.code, 'NOT_FASTER')
  assert.match(slow.say!, new RegExp(`收录版 ${FRAMES - 3} 帧`))
})
test('one that was made on a file that was ours before', async (t) => {
  await clean()
  // Ours was this one: r-02 another way, and nothing in r-01.
  const early = faster('2B', 1, 1)
  const [body, sha] = [Buffer.from(early), hash(early)]
  const was = (await db.query("select d from atelier_next.chapters where id='2B'")).rows[0].d as Chapter
  const older = {
    ...{
      sha,
      name: '2B_early.tas',
      time: clock(FRAMES - 1),
      frames: FRAMES - 1,
      timing: '章节计时',
      reads: {},
    },
    ...{ base: was.ours[0].base, at: '2030-01-02T00:00:00Z' },
    keys: fingerprints(rooms(flat(split(early)))),
  }
  const put = async (d: object) => {
    await db.query("update atelier_next.chapters set d=$1 where id='2B'", [JSON.stringify(d)])
    await db.query('update atelier_next.state set rev=rev+1')
  }
  await db.query('insert into atelier_next.files(sha,chapter,name,body) values($1,$2,$3,$4)', [sha, '2B', older.name, body]) // prettier-ignore
  t.after(async () => {
    await put(was)
    await db.query('delete from atelier_next.files where sha=$1', [sha])
  })
  await put({ ...was, older: [{ ...older, rooms: older.keys.filter(([id]) => id === 'r-02') }] })
  const page = await get<HistoryPage>('history/2b.json')
  eq(
    page.collected.map((c) => [c.sha, c.frames, c.rooms.length]),
    [
      [hash(OURS), FRAMES - 3, 3],
      [sha, FRAMES - 1, 3],
    ],
  )
  const text = onOurs(2, 2, early)
  const one = await listed(Kai, file(text))
  const p = await get<Page>(one.id + '.json')
  eq([p.rooms, p.frames, p.made_on!.frames, p.download!.frames], [['r-03'], 2, FRAMES - 1, FRAMES - 3])
  // One of no room at all is only there to tell what a file was made on.
  await put({ ...was, older: [{ ...older, rooms: [], at: '' }] })
  const q = await get<Page>(one.id + '.json')
  eq([q.rooms, q.frames, q.made_on], [p.rooms, p.frames, p.made_on])
  const on = q.compare[0].versions.find((v) => v.id === q.compare[0].against)!
  eq([on.id, on.name, on.text], ['on', '改自的收录版', sha.slice(0, 12)])
  const list = await get<ChapterPage>('chapters/2b.json')
  assert.doesNotMatch(JSON.stringify(list), /2B_early/)
})
test('one that was made on ours, in a file that ours reads', async (t) => {
  await clean()
  const reads = { '5S.tas': split(official('5S')) }
  const mine = fiver()
  const total = +/FileTime: .*\((\d+)\)/.exec(mine)![1]
  const [body, sha] = [Buffer.from(mine), hash(mine)]
  const was = (await db.query("select d from atelier_next.chapters where id='5A'")).rows[0].d as Chapter
  const { commit } = (await get<HistoryPage>('history/5a.json')).now
  const older = {
    ...{
      sha,
      name: '5A_early.tas',
      time: clock(total),
      frames: total,
      timing: '文件计时',
      reads: ['5S.tas'],
    },
    ...{ base: { commit, sig: '' }, at: '2030-01-02T00:00:00Z' },
    keys: fingerprints(rooms(flat(split(mine), reads))),
  }
  const put = async (d: object) => {
    await db.query("update atelier_next.chapters set d=$1 where id='5A'", [JSON.stringify(d)])
    await db.query('update atelier_next.state set rev=rev+1')
  }
  await db.query('insert into atelier_next.files(sha,chapter,name,body) values($1,$2,$3,$4)', [sha, '5A', older.name, body]) // prettier-ignore
  t.after(async () => {
    await put(was)
    await db.query('delete from atelier_next.files where sha=$1', [sha])
  })
  await put({ ...was, older: [{ ...older, rooms: older.keys.filter(([id]) => id === 'a-01') }] })
  const inPart = split(official('5S'))[2].trim()
  const text = change(mine.replace(READS + '\n', official('5S')), [[inPart, [shorter(inPart)]]], 1)
  const one = await listed(Kai, file(text))
  const p = await get<Page>(one.id + '.json')
  eq([p.rooms, p.frames, p.made_on!.frames], [['s-01'], 1, total])
  eq(
    p.changes!.map((c) => [c.file, c.from, c.old, c.new]),
    [['5S.tas', 3, [inPart], [shorter(inPart)]]],
  )
  // Its lines are not in the file it was made on.
  assert.match(p.apply!, /made_on .*是它自己，或者是它读的官方版文件/)
  assert.doesNotMatch(p.apply!, /在那一份里/)
  assert.match(p.apply!, /5S\.tas 不只这一份在用，.*用 download 的整份。$/)
})
test('a chapter with nothing but a change that waits has a colour of its own', async () => {
  await clean()
  const state = async () => (await index()).chapters['5C'].state
  eq(await state(), 'nothing_yet')
  const hint = await give(Kai, lead({ chapter: '5C', how: '早 1 帧出房，人还低一点' }))
  await ok(decide(Admin, hint, true))
  eq(await state(), 'leads_only')
  const one = await give(Kai, file(faster('5C')))
  eq(await state(), 'leads_only', 'nobody let it in yet')
  await ok(decide(Admin, one, true))
  eq(await state(), 'changes_waiting')
  await db.query('update atelier_desk.submissions set played=true where id=$1', [one.id])
  eq(await state(), 'changes_waiting', 'played, but not in our file')

  // Settled, once it is in our file or the official version has it. Then nothing waits, also when ours is
  // not faster any more.
  const chapterRow = async (id: string) =>
    (await db.query('select d from atelier_next.chapters where id=$1', [id])).rows[0].d as Chapter
  const officialNow = async () =>
    (await db.query("select now from atelier_next.official where chapter='5C'")).rows[0].now as Now
  const put = async (sql: string, value: unknown) => {
    await db.query(sql, [JSON.stringify(value)])
    await db.query('update atelier_next.state set rev=rev+1')
  }
  const [chapter, today] = [await chapterRow('5C'), await officialNow()]
  const [ours] = (await chapterRow('2B')).ours
  const caughtUp = { ...ours, frames: today.frames, timing: today.kind, sent: [one.id] }
  const setChapter = "update atelier_next.chapters set d=$1 where id='5C'"
  await put(setChapter, { ...chapter, ours: [caughtUp] })
  eq(await state(), 'leads_only', 'in our file, and the official version is as fast')
  await put(setChapter, chapter)
  eq(await state(), 'changes_waiting')
  const setNow = "update atelier_next.official set now=$1 where chapter='5C'"
  const after = new Map(
    (await get<HistoryPage>('history/5c.json')).entries.find((e) => e.id === one.id)!.after,
  )
  const same = today.rooms.map(([id, h, ...at]) => [id, after.get(id) ?? h, ...at])
  await put(setNow, { ...today, rooms: same })
  eq((await index()).entries.find((e) => e.id === one.id)!.official.state, 'already_has_it')
  eq(await state(), 'leads_only', 'the official version has it by now')
  await put(setNow, today)
  eq(await state(), 'changes_waiting')
  await ok(withdraw(Kai, await now(one.id)))
  eq(await state(), 'leads_only')
})

test('a lead: sent, let in, shown as what it is', async () => {
  await clean()
  const about = {
    ...{ frames: 3, gap: '低 0.1 像素', gap_en: '0.1 px too low' },
    tried: ['早一帧起跳，撞头。', '晚一帧松手，还是低。'],
    tried_en: ['Jump a frame earlier: hits her head.', 'Let go a frame later: still too low.'],
  }
  const was = await index()
  eq(was.chapters['1A'].state, 'nothing_yet')
  const one = await give(Kai, lead({ chapter: '1A', how: '早 1 帧出房，人还低一点', ...about }))
  const page = await sent(Kai, one.id)
  only(page, SENT_PAGE)
  eq(
    [page.kind, page.chapter, page.rooms, page.frames, page.gap, page.tried, page.file, page.text],
    ['lead', '1A', ['r-03'], 3, about.gap, about.tried, undefined, undefined],
  )
  eq([page.entry!.status, page.entry!.gap, page.entry!.tried], ['lead', about.gap, about.tried])
  eq((await send(Kai, `submissions/${one.id}/file.tas`)).status, 404)
  eq((await sent(Kai, (await give(Kai, lead())).id)).frames, 0, 'nobody said how many')
  await ok(decide(Admin, one, true))
  const list = await index()
  const head = list.entries.find((e) => e.id === one.id)!
  eq([head.status, head.gap, head.frames, head.sender], ['lead', about.gap, 3, 'Kai'])
  eq([list.chapters['1A'].state, records(list.chapters)], ['leads_only', records(was.chapters)])
  const p = await get<Page>(one.id + '.json')
  eq([p.status, p.tried, p.official_lines!.map((x) => x.room)], ['lead', about.tried, ['r-03']])
  const [batch] = (await get<Updates>('updates.json')).batches
  eq([batch.sent, batch.by, batch.add.map((e) => [e.id, e.status])], [true, 'Kai', [[one.id, 'lead']]])
})

test('a lead with a file: nobody plays it, and it says what it is', async () => {
  await clean()
  const was = await index()
  // It does not get to the end, so the timing in it is still that of the official file.
  const text = faster('4A', 1, 3).replace(/ChapterTime: .*/, 'ChapterTime: 0:06.885(405)') + '# 到这里人低 0.1 像素\n' // prettier-ignore
  const form = { chapter: '4A', rooms: ['r-02'], frames: 3 }
  const one = await give(Kai, lead({ ...form, text: '\ufeff' + text }))
  const page = await sent(Kai, one.id)
  only(page, SENT_PAGE)
  eq([page.kind, page.stage, page.pending, page.simulated], ['lead', 'waiting', undefined, undefined])
  eq([page.text, page.file!.sha256, page.file!.name], [text, hash(text), '4A_r-02_lead.tas'])
  eq(page.comments.map(([, said]) => said), ['# 到这里人低 0.1 像素']) // prettier-ignore
  const [part] = page.entry!.changes!
  eq([part.room, part.old, part.new], ['r-02', [line('4A', 1)], [shorter(line('4A', 1), 3)]])
  // Nobody else can fetch the keys yet.
  const [place] = page.entry!.compare
  const mine = place.versions.find((v) => v.id === 'new')!
  eq([mine.name, (mine as { raw?: string[] }).raw?.[0]], ['这条线索', shorter(line('4A', 1), 3)])
  const open = async () => (await app.request(`/api/next/files/${hash(text).slice(0, 12)}/x.tas`)).status
  eq(await open(), 404)
  eq((await send(Kai, `submissions/${one.id}/file.tas`)).status, 200)
  // Put right, and once without a file.
  const other = lead({ ...form, text: faster('4A', 1, 2) })
  const { rev } = await ok<One>(again(Kai, one, other))
  eq((await sent(Kai, one.id)).text, faster('4A', 1, 2))
  const { rev: rev2 } = await ok<One>(again(Kai, { ...one, rev }, lead(form)))
  eq([(await sent(Kai, one.id)).file, (await row(one.id)).sha], [undefined, null])
  await ok(again(Kai, { ...one, rev: rev2 }, lead({ ...form, text })))

  await ok(decide(Admin, await now(one.id), true))
  const p = await get<Page>(one.id + '.json')
  eq([p.status, p.sender, p.frames, p.download!.replayed], ['lead', 'Kai', 3, null])
  eq(await (await app.request(new URL(p.download!.url).pathname)).text(), text)
  const list = await index()
  eq([list.chapters['4A'].state, records(list.chapters)], ['leads_only', records(was.chapters)])
  // Whoever gets it done can play the room the very same way.
  const done = await listed(Mira, file(faster('4A', 1, 3)))
  eq((await get<Page>(done.id + '.json')).frames, 3)
  await ok(withdraw(Kai, await now(one.id)))
  eq(await open(), 404)
})
test('a lead with a file that was made on ours, or that is none of this chapter', async () => {
  await clean()
  const on = change(OURS, [[line('2B', 2), [shorter(line('2B', 2))]]], 0)
  const one = await give(Kai, lead({ chapter: '2B', rooms: ['r-03'], text: on }))
  const { entry } = await sent(Kai, one.id)
  eq([entry!.made_on!.frames, entry!.changes!.length, entry!.compare[0].against], [402, 1, 'on'])
  const wrong: [text: string, code: string, say: RegExp][] = [
    [official('2B'), 'NOTHING_CHANGED', /一间都没改/],
    [OURS, 'ALREADY_HERE', /和收录版一模一样/],
    [faster('3B'), 'UNKNOWN_BASE', /和 2B 的哪一版官方文件都差太多/],
    ['x'.repeat(130_000), 'TOO_BIG', /文件太大了/],
    ['1\n'.repeat(8001), 'TOO_BIG', /行数太多了/],
    [on.replace('#lvl_r-03', 'console kill\n#lvl_r-03'), 'LINE_NOT_ALLOWED', /第 \d+ 行“console kill”/],
    [on.split('#lvl_r-03')[0], 'OTHER_ROOMS', /少了 r-03。要附整份文件，没做完的那几间留着原来的按键。$/],
  ]
  for (const [text, code, say] of wrong) {
    const no2 = await no(send(Kai, 'submissions', lead({ chapter: '2B', text })), 422)
    eq([no2.code, no2.field], [code, 'text'])
    assert.match(no2.say!, say)
  }
})

/* ---------- the other kinds of files ---------- */
test('a file of another kind stands on the page of that file, and in no chapter', async () => {
  await clean()
  const was = await index()
  const text = change(RED, [['7,R,K', ['5,R,K']]], 2)
  // Which one it is comes from the file. What it was called says nothing.
  const one = await give(Kai, file(text, { name: '3A.tas' }))
  const mine = await sent(Kai, one.id)
  eq([mine.chapter, mine.rooms, mine.frames], ['3SHC', ['r-02'], 2])
  const [part] = mine.entry!.changes!
  // Counted in the file that was sent, though the room begins in the other one.
  eq([part.room, part.file, part.from, part.to], ['r-02', '3SHC.tas', 2, 2])
  eq([part.old, part.new, part.fits_official_now], [['7,R,K'], ['5,R,K'], true])
  eq(mine.entry!.download!.needs, ['3A.tas'])
  await ok(decide(Admin, one, true))

  const list = await index()
  eq([list.count, list.chapters], [was.count, was.chapters], 'the chapters are what they were')
  eq(list.other_kinds!.map((e) => [e.id, e.chapter, e.status, e.sender]), [[one.id, '3SHC', 'unverified', 'Kai']]) // prettier-ignore
  const { ours } = await get<FilePage>('official/3shc.json')
  eq([ours!.state, ours!.waiting, ours!.done], ['changes_waiting', [one.id], []])
  eq((await get<Page>(one.id + '.json')).merged, { state: 'not_yet' })
  const [batch] = (await get<Updates>('updates.json')).batches
  eq([batch.sent, batch.add.map((e) => e.id)], [true, [one.id]])
  const person = await get<PersonPage>('people/Kai.json')
  eq([person.waiting, person.saved, person.entries], [1, 0, [one.id]])
  // Whoever compares a file finds it there as well.
  const { entries, now: today } = await get<HistoryPage>('history/3shc.json')
  eq([entries.map((e) => e.id), today.kind], [[one.id], '文件计时'])
  eq((await no(send(Mira, 'submissions', file(text)))).ids, [one.id])
  // It can be taken back like any other.
  await ok(withdraw(Kai, await now(one.id)))
  eq((await index()).other_kinds, was.other_kinds)
})
test('a golden run reads from the folder above it', async () => {
  await clean()
  const text = change(repo.at(repo.head, '202/3AG.tas')!, [['60', ['57']]], 3)
  const one = await give(Kai, file(text))
  const { chapter, entry, file: own } = await sent(Kai, one.id)
  eq([chapter, entry!.download!.needs, entry!.base.file], ['3AG', ['3A.tas'], '202/3AG.tas'])
  assert.match(own!.name, /^3AG_.*3f\.tas$/)
  // Another part of the same file, and nothing that this one does not read.
  await ok(again(Kai, one, file(text.replace('lvl_r-02', 'lvl_r-02,lvl_r-03\nRead,../3A,lvl_r-03'))))
  const other = text.replace('Read,', 'Read,../3B,lvl_r-02,lvl_r-03\nRead,')
  eq((await no(again(Kai, await now(one.id), file(other, { chapter: '3AG' })), 422)).code, 'LINE_NOT_ALLOWED')
})
test('a room that is only written in another way: the page opens, and says what else changes there', async () => {
  await clean()
  // r-01 is a frame shorter. In r-03 it is the same keys on two lines, or with a line that does nothing.
  const first = line('3B', 2)
  const [n, ...keys] = first.split(',')
  const halves = [[`${+n - 1}`, ...keys].join(','), ['1', ...keys].join(',')]
  for (const lines of [halves, [first, '0']]) {
    const text = change(faster('3B'), [[first, lines]], 0)
    const one = await give(Kai, file(text))
    eq((await sent(Kai, one.id)).entry!.rooms, ['r-01'])
    await ok(decide(Admin, one, true))
    const there = await get<Page>(one.id + '.json')
    eq(there.rooms, ['r-01'])
    eq(there.compare.map((c) => c.room), ['r-01']) // prettier-ignore
    eq(there.changes!.map((c) => [c.room, c.fits_official_now]), [['r-01', true], ['r-03', true]]) // prettier-ignore
    const { from, to, old, new: is } = there.changes![1]
    eq([old, is], [[first], lines])
    const whole = split(official('3B')).map((l) => l.trim())
    eq(whole.slice(from - 1, to), [first])
    await ok(withdraw(Kai, await now(one.id)))
  }
})
test('one that collects something can change many rooms at once, and a chapter cannot', async () => {
  await clean()
  // 40 rooms, and 45 lines of each of them.
  const one = await give(Kai, file(wide(40, 44)))
  const { entry, chapter, rooms, frames } = await sent(Kai, one.id)
  eq([chapter, rooms.length, frames, entry!.changes!.length], ['6HC', 40, 40, 40])
  eq(entry!.changes!.reduce((n, c) => n + c.new.length, 0), 1800) // prettier-ignore
  const refused = async (text: string) => {
    const { code, say } = await no(send(Kai, 'submissions', file(text)), 422)
    eq(code, 'TOO_MUCH')
    return say
  }
  eq(await refused(wide(40, 59)), '一共换了 2400 行，最多 2000 行。一份只收一处，改了几处就分几份交。')
  eq(await refused(wide(41)), '改了 41 间，最多 40 间。一份只收一处，改了几处就分几份交。')
  const all = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, r) => [r, 1]))
  eq(await refused(long(all(13))), '改了 13 间，最多 12 间。一份只收一处，改了几处就分几份交。')
  eq((await sent(Kai, (await give(Kai, file(long(all(12))))).id)).rooms.length, 12)
})
test('the one without dashes stays without them', async () => {
  await clean()
  const quicker = (by: number, from: string, to: string) => file(change(NONE, [[from, [to]]], by))
  for (const key of ['X', 'C', 'Z']) {
    const { code, say } = await no(send(Kai, 'submissions', quicker(2, '7,L', `5,L,${key}`)), 422)
    eq([code, say], ['DASHES', '1D 是无冲的，d-02 里按了冲刺键，官方版这里没有。'])
  }
  const one = await give(Kai, quicker(2, '7,L', '5,L'))
  eq((await sent(Kai, one.id)).chapter, '1D')
  // Where the official one dashes it does not matter.
  await give(Kai, quicker(1, '6,U,X', '5,R,X'))
})
test('nobody can tell which file it is: the sender has to say so', async () => {
  await clean()
  // The labels of nearly every chapter here, and not one room that is played like in any of them.
  const text = timed(['r-01', 'r-02', 'r-03'].map((r, i) => [r, [`${80 + i},D`, `${3 + i},U`]]))
  const { code, say } = await no(send(Kai, 'submissions', file(text)), 422)
  eq(code, 'WHICH_FILE')
  assert.match(say!, /^看不出是哪一份，可能是 .+、.+。在 chapter 里写明再交。$/)
  // Whatever they say is held against that very file.
  eq((await no(send(Kai, 'submissions', file(text, { chapter: '3B' })), 422)).code, 'UNKNOWN_BASE')
  const right = await give(Kai, file(faster('3B'), { chapter: '3B', name: '4B.tas' }))
  eq((await sent(Kai, right.id)).chapter, '3B')
  eq((await no(send(Kai, 'submissions', file(faster('3B', 1), { chapter: '4B' })), 422)).code, 'UNKNOWN_BASE')
  // Sent once more it stays the file it was.
  eq((await no(again(Kai, right, file(faster('4B'))), 422)).field, 'text')
})
test('what is not taken: whole runs, and files without a time', async () => {
  await clean()
  const whole = await no(send(Kai, 'submissions', file(repo.at(repo.head, '0 - Any%.tas')!)), 422)
  eq(whole.code, 'WHOLE_RUN')
  assert.match(whole.say!, /^整局、序章、尾声不收。/)
  for (const chapter of ['any', 'prologue'])
    eq((await no(send(Kai, 'submissions', lead({ chapter })), 422)).say, whole.say)
  const none = await no(send(Kai, 'submissions', file(TRIP.replace('  20,R', '  19,R'))), 422)
  eq(none.code, 'NO_TIMING')
  assert.match(none.say!, /^官方的 4SH1 没写计时，比不出省了几帧。先交一条线索/)
  // A lead can be about any of the others.
  const one = await listed(Kai, lead({ chapter: '1SH1', rooms: ['1'] }))
  eq([(await index()).other_kinds!.map((e) => e.id), (await get<Page>(one.id + '.json')).status], [[one.id], 'lead']) // prettier-ignore
  eq((await no(send(Kai, 'submissions', lead({ chapter: '3SHC', rooms: ['r-03'] })), 422)).field, 'rooms')
})

test('sent back with a reason, put right, let in', async () => {
  await clean()
  const who = await person()
  const one = await give(who, file(faster('3B'), { how: '说得不清楚的一句' }))
  for (const reason of [undefined, '', '   ', '短', '长'.repeat(LIMITS.reason[1] + 1)])
    await no(decide(Admin, one, false, reason), 400, 422)
  eq((await row(one.id)).stage, 'waiting')
  const reason = 'zqreason 说清楚是哪一次起跳。'
  await ok(decide(Admin, one, false, reason))
  const back = await sent(who, one.id)
  eq([back.stage, back.reason, back.can.edit, back.can.withdraw], ['returned', reason, true, true])
  eq(
    back.log.map((e) => [e.what, e.reason]),
    [
      ['sent', undefined],
      ['returned', reason],
    ],
  )
  assert.doesNotMatch(JSON.stringify(back), /Admin/, 'not who sent it back')
  const [mine] = await own(who)
  only(mine, SENT)
  eq([mine.stage, mine.reason], ['returned', reason])
  const waits = await me(who)
  eq(waits.signed_in && waits.returned, 1)

  // What is wrong with a file is wrong the second time too, and it stays what it is and in its chapter.
  const better = file(faster('3B', 0, 2), { how: '第二次起跳早 1 帧，落地少滑 1 帧' })
  await no(again(who, { ...back, rev: back.rev - 1 }, better), 409)
  await no(send(who, 'submissions/' + one.id, better, 'PUT'))
  await no(again(who, back, file(official('3B'))))
  await no(again(who, back, file(faster('3B').replace('#lvl_r-02\n', '#lvl_r-02\nconsole give_key\n'))))
  await no(again(who, back, { ...better, by: '' }))
  await no(again(who, back, file(faster('3C'))))
  await no(again(who, back, lead({ chapter: '3B', rooms: ['r-01'] })))
  eq([(await row(one.id)).rev, (await row(one.id)).stage], [back.rev, 'returned'])

  const next = await ok<One>(again(who, back, better))
  eq([next.id, next.rev > back.rev], [one.id, true])
  const fixed = await sent(who, one.id)
  eq(
    [fixed.stage, fixed.rev, fixed.reason, fixed.frames, fixed.how],
    ['waiting', next.rev, undefined, 2, better.how],
  )
  const free = await me(who)
  eq([free.signed_in && free.returned, await shows(one.id)], [0, false])
  await ok(decide(Admin, next, true))
  eq((await index()).entries.find((e) => e.id === one.id)!.how, better.how)
  eq(
    (await sent(who, one.id)).log.map((e) => e.what),
    ['sent', 'returned', 'sent', 'listed'],
  )
  eq(found(await look(), ['zqreason', '说得不清楚', 'Admin']), [], 'only the end of it is public')
  // Whether a listed one can be changed is for the server to say. It never happens without a reviewer.
  const live = await sent(who, one.id)
  eq((await no(again(who, live, better), 409)).code, 'NOT_NOW', 'not that the keys are here already')
  const res = await again(who, live, file(faster('3B', 0, 3), { how: 'zqlater 又改了一次' }))
  eq(res.ok, live.can.edit, 'the page is told what it may do')
  eq(found(await look(), ['zqlater']), [])
})

test('withdrawn while it waits, after it came back, and from the list', async () => {
  await clean()
  const who = await person({ name: 'yqwkvjsender' })
  const before = await look()
  const text = (room: number) => {
    const l = line('6B', room)
    return change(official('6B'), [[l, ['# yqwkvjcomment', '1,F,141.421356', shorter(l, 2)]]], 1)
  }
  const words = {
    how: 'yqwkvjhow 早 1 帧起跳',
    by: 'yqwkvjby',
    video: 'https://video.example/yqwkvjvideo',
    name: 'yqwkvjname.tas',
  }
  const waits = await give(who, file(text(0), words))
  const back = await give(who, file(text(1), words))
  await ok(decide(Admin, back, false, '录像里的 yqwkvjby 是谁？'))
  const on = await listed(who, file(text(2), words))
  await play(on.id)
  eq(await shows(on.id), true)
  for (const { id } of [waits, back, on]) {
    await ok(withdraw(who, await now(id)))
    const { stage, body, sha, d, log, played, listed } = await row(id)
    eq([stage, body, sha, played, listed], ['withdrawn', null, null, false, null])
    assert.doesNotMatch(JSON.stringify([d, log]), /yqwkvj|141\.421356/i)
    // There is no way back from here, and withdrawing it twice does nothing more.
    const gone = await row(id)
    await withdraw(who, await now(id))
    eq(await row(id), gone)
    await no(again(who, await now(id), file(text(0), words)))
    await no(decide(Admin, await now(id), true))
    eq((await row(id)).stage, 'withdrawn')
    eq((await sent(who, id)).can, { edit: false, withdraw: false, decide: false })
  }
  const last = await look()
  eq([differ(before, last), found(last, ['yqwkvj'])], [[], []])
})

test('withdrawing names the state that was seen', async () => {
  await clean()
  const one = await give(Kai, lead())
  await ok(decide(Admin, one, true))
  await no(withdraw(Kai, one), 409) // Kai saw it waiting, and by now it is on the list
  eq([(await row(one.id)).stage, await shows(one.id)], ['listed', true])
})

test('a reviewer takes something off the list, played or not', async () => {
  await clean()
  const before = await look()
  const one = await listed(Kai, file(faster('3B')))
  await play(one.id)
  const { rev } = await index()
  await no(decide(Admin2, one, false), 400, 422)
  eq(await shows(one.id), true)
  await ok(decide(Admin2, one, false, '实机里跑不到终点。'))
  assert.ok((await index()).rev > rev)
  eq([await shows(one.id), differ(before, await look())], [false, []])
  const page = await sent(Kai, one.id)
  eq([page.stage, page.reason, page.played], ['returned', '实机里跑不到终点。', false])
  await ok(again(Kai, page, file(faster('3B', 0, 2))))
  await ok(decide(Admin, await now(one.id), true))
  eq(await shows(one.id), true)
})

test('two at once: one of them counts', async () => {
  await clean()
  const answers = async (...list: Promise<Response>[]) => (await Promise.all(list)).map((r) => r.status)
  for (let i = 0; i < 4; i++) {
    await calm()
    const site = i % 2 ? other : app
    // The sender changed it after the reviewer had read it.
    const read = await give(Kai, lead())
    await ok(again(Kai, read, lead({ how: `管理员还没看过的第 ${i} 句` })))
    eq((await decide(Admin, read, true)).status, 409)
    eq((await decide(Admin, read, false, '看的是改之前的。')).status, 409)
    eq((await row(read.id)).stage, 'waiting')

    // Two reviewers, who agree in every second round.
    const both = await give(Kai, lead())
    const agree = i > 1
    const second = decide(Admin2, both, agree, agree ? undefined : '这里还接不上。', site)
    const two = await answers(decide(Admin, both, true), second)
    eq(two.toSorted(), [200, 409])
    eq((await row(both.id)).stage, agree || two[0] === 200 ? 'listed' : 'returned')
    eq((await sent(Kai, both.id)).log.length, 2)

    // The sender withdraws or changes it while it is let in. Never is it both withdrawn and on the list.
    const settled = async (id: string) => {
      const { stage } = await row(id)
      eq(await shows(id), stage === 'listed')
      return stage
    }
    const gone = await give(Kai, lead())
    const [yes, back] = await answers(decide(Admin, gone, true), withdraw(Kai, gone, site))
    assert.ok([yes, back].includes(200) && [yes, back].every((x) => [200, 404, 409].includes(x)))
    eq(await settled(gone.id), back === 200 ? 'withdrawn' : 'listed')
    const edited = await give(Kai, lead())
    const change = again(Kai, edited, lead({ how: `zqunread 管理员没看过的第 ${i} 句` }), site)
    const [let_in, put] = await answers(decide(Admin, edited, true), change)
    eq([let_in, put].toSorted(), [200, 409])
    eq(await shows(edited.id), let_in === 200)
    eq(found(await look(app, NOBODY, []), ['zqunread', '管理员还没看过']), [])

    // The same keys from two people, let in by two reviewers at the same moment.
    const one = await give(Kai, file(faster('3C')))
    const twin = await give(Mira, file(faster('3C')))
    eq(
      (await answers(decide(Admin, one, true), decide(Admin2, twin, true, undefined, site))).toSorted(),
      [200, 409],
    )
    for (const [who, { id }] of [[Kai, one], [Mira, twin]] as const) await ok(withdraw(who, await now(id))) // prettier-ignore

    // Off the list from both sides.
    const live = await listed(Kai, lead())
    const off = await answers(decide(Admin, live, false, '撤下来看看。'), withdraw(Kai, live, site))
    assert.ok(off.includes(200) && off.every((x) => [200, 404, 409].includes(x)))
    eq(await settled(live.id), off[1] === 200 ? 'withdrawn' : 'returned')
  }
  const ids = (await get<Updates>('updates.json')).batches.flatMap((b) => b.add.map((e) => e.id))
  eq(ids.length, new Set(ids).size, 'nothing is told twice')
})

test('the number of the state goes up whenever something visible changes', async () => {
  await clean()
  const who = await person()
  let was = await look()
  let { rev } = await index()
  let one = { id: '', rev: 0 }
  const step = async (what: string, visible: boolean | null, act: () => Promise<unknown>) => {
    await act()
    if (one.id) one = await now(one.id)
    const is = await look()
    const { rev: next } = await index()
    const different = differ(was, is).length > 0
    if (visible !== null) eq(different, visible, what)
    if (different) assert.ok(next > rev, `${what}: something changed, and it is still ${rev}`)
    was = is
    rev = next
  }
  await step('sent', false, async () => (one = await give(who, file(faster('8B')))))
  await step('listed', true, () => ok(decide(Admin, one, true)))
  await step('the sender has another name', null, () => ok(send(who, 'me', { name: 'Renamed-1' })))
  await step('taken off', true, () => ok(decide(Admin, one, false, '先撤下来。')))
  await step('sent again', false, () => ok(again(who, one, file(faster('8B', 0, 2)))))
  await step('listed again', true, () => ok(decide(Admin, one, true)))
  await step('withdrawn', true, () => ok(withdraw(who, one)))
})

/* ========== what the server finds out by itself ========== */
/** 1A as it was before the last update, which changed r-02. */
const OLD = repo.at(repo.commits[0].sha, '1A.tas')!
const five = official('5A')
const inFive = split(five)[1].trim()
const fiver = (by = 1) => change(five, [[inFive, [shorter(inFive, by)]]], by)

test('files that are taken', async () => {
  const part = official('5S')
  const inPart = split(part)[2].trim()
  const opened = change(five.replace(READS + '\n', part), [[inPart, [shorter(inPart)]]], 1)
  const taken: [what: string, chapter: string, text: string, rooms: string[], saved: number][] = [
    ['lines that end as on Windows', '3C', '\uFEFF' + faster('3C', 1).replaceAll('\n', '\r\n'), ['r-02'], 1],
    ['a command the official file has', '4B', faster('4B'), ['r-01'], 1],
    ['a change inside a Repeat', '4C', looped(['Repeat 3', '3,R,X', 'EndRepeat']), ['r-02'], 3],
    ['two rooms', '7A', long({ 3: 1, 9: 1 }), ['l-3', 'l-9'], 2],
    ['an older version, in a room nobody touched since', '1A', faster('1A', 0, 1, OLD), ['r-01'], 1],
    ['the same in a long chapter', '7A', long({ ...BEFORE, 30: 1 }), ['l-30'], 1],
    ['a file that reads another', '5A', fiver(), ['a-01'], 1],
    ['another part of that file', '5A', fiver(2).replace(READS, 'Read,5S,Start'), ['a-01'], 2],
    ['a change in the file it reads', '5A', opened, ['s-01'], 1],
    ['500 lines more', '3C', holding(Array(500).fill('# ' + 'x'.repeat(190))), ['r-02'], 1],
  ]
  for (const [what, chapter, text, rooms, saved] of taken) {
    await clean()
    const one = await give(Kai, file(text)).catch((e) => assert.fail(`${what}: ${e.message}`))
    const page = await sent(Kai, one.id)
    eq([page.chapter, page.rooms, page.frames, page.stage], [chapter, rooms, saved, 'waiting'], what)
    await ok(decide(Admin, one, true))
    const p = await get<Page>(one.id + '.json')
    eq([p.chapter, p.rooms, p.frames, p.official.state], [chapter, rooms, saved, 'unchanged'], what)
    const got = await app.request(new URL(p.download!.url).pathname)
    const body = await got.text()
    eq([got.headers.get('x-sha256'), split(body)], [hash(body), split(text)], what)
    const shown = await get<TextPage>(`text/${chapter.toLowerCase()}/${hash(body).slice(0, 12)}.json`)
    const reads = /^Read/m.test(text) ? ['5S.tas'] : []
    eq([shown.lines, Object.keys(shown.reads), p.download!.needs], [split(text), reads, reads], what)
    // Whoever puts the keys into a file that others play as well is told so.
    const care = /。5S\.tas 不只这一份在用，/.test(p.apply!)
    eq(care, what === 'a change in the file it reads', what)
  }
  await clean()
  const older = await sent(Kai, (await give(Kai, file(faster('1A', 0, 1, OLD)))).id)
  eq([older.entry!.base.current, older.entry!.base.commit], [false, repo.commits[0].sha])
  // What a reviewer has to read: comments the official file does not have, with their lines.
  const noted = await give(Kai, file(holding('# 我加的', '')))
  const lines = split(holding('# 我加的', ''))
  eq((await sent(Admin, noted.id)).comments, [[lines.indexOf('# 我加的') + 1, '# 我加的']])
})

test('a change that ends in one of the harmless commands is taken', async () => {
  const [n, keys] = line('3C', 1).split(/,(.*)/)
  const wrong: string[] = []
  for (const [lines, saved] of [
    [['Repeat 2', `${(+n - 2) / 2},${keys}`, 'EndRepeat'], 2],
    [['StunPause', `${+n - 1},${keys}`, 'EndStunPause'], 1],
  ] as [string[], number][]) {
    await clean()
    const form = file(change(official('3C'), [[line('3C', 1), lines]], saved))
    const res = await send(Kai, 'submissions', form)
    if (!res.ok) wrong.push(`${lines.join(' / ')}: ${(await no(res)).say}`)
  }
  eq(wrong, [])
})

test('files that are not', async () => {
  await clean()
  // Already here: what a sync brought, and what somebody else sent.
  const here = await listed(Mira, file(faster('3B')))
  const pair = [await listed(Mira, file(long({ 3: 1 }))), await listed(Mira, file(long({ 9: 1 })))]
  const [a, b, l] = [line('2B'), line('2B', 1), line('3C', 1)]
  const [two, three, good] = [official('2B'), official('3C'), faster('3C', 1)]
  const inA: [string, string[]] = [a, [shorter(a)]]
  const inB: [string, string[]] = [b, [shorter(b, 2)]]
  /** One line as two, the keys in another order and in small letters. */
  const same = (l: string) => {
    const keys = l.split(/,(.*)/)[1].split(',').reverse().join(' , ').toLowerCase()
    return [`3,${keys}`, '# 一样的', `${parseInt(l) - 3},${keys}`]
  }
  const bad: [what: string, text: string, ids?: string[]][] = [
    [
      'no chapter has these rooms',
      timed([
        ['zz-01', ['5,R', '6,L']],
        ['zz-02', ['7,R,J', '8']],
      ]),
    ],
    ['no rooms at all', good.replace(/#lvl_.*\n/g, '')],
    ['a room is missing', long({ 30: 1 }).replace(/#lvl_l-40\n[^#]*/, '')],
    ['a room too many', long({ 30: 1 }).replace('#lvl_l-40\n', '#lvl_l-39b\n   1,R\n\n#lvl_l-40\n')],
    ['no timing', good.replace(/\n\w+Time.*/, '')],
    ['as fast as the official one', change(three, [[l, ['1,D', shorter(l)]]], 0)],
    ['slower', change(three, [[l, [l, '3,D']]], -3)],
    ['time and frames do not match', good.replace(/Time: .*\(/, 'Time: 0:01.000(')],
    ['nothing changed but the timing', change(three, [], 1)],
    ['the same keys in other words', change(three, [[l, same(l)]], 1)],
    ['a room the official version changed since', long({ ...BEFORE, 20: 1 })],
    ['that room and another one', long({ ...BEFORE, 20: 1, 30: 1 })],
    ['from a sync', change(two, [inA], 1), ['2b-r-01']],
    ['our own file', change(two, [inA, inB], 3)],
    ['from a visitor', faster('3B'), [here.id]],
    ['from two visits', long({ 3: 1, 9: 1 }), pair.map((x) => x.id).toSorted()],
    [
      'from a visitor, in other words',
      change(official('3B'), [[line('3B'), same(shorter(line('3B')))]], 1),
      [here.id],
    ],
    ['the other kind of timing', fiver().replace('FileTime', 'ChapterTime')],
  ]
  const before = await rows(...EVERYTHING)
  for (const [what, text, ids] of bad) {
    await calm()
    const res = await send(Kai, 'submissions', file(text))
    assert.ok(!res.ok, `${what}: taken`)
    const answer = await no(res)
    assert.ok(answer.say, what)
    assert.ok(!answer.field || answer.field === 'text', `${what}: about ${answer.field}`)
    if (ids) eq(answer.ids?.toSorted(), ids, what)
  }
  eq(changed(before, await rows(...EVERYTHING)), [])
  // Off the list, it is not here any more.
  await ok(withdraw(Mira, here))
  await give(Kai, file(faster('3B')))
})

test('commands and other traps in a file', async () => {
  await clean()
  const noise = (seed: number) => {
    let x = seed
    return Buffer.from(Array.from({ length: 20_000 }, () => (x = (x * 48271) % 2147483647) >> 8))
  }
  const space = ' '.repeat(100_000)
  const nested = (deep: number, ...inside: string[]) =>
    holding(Array(deep).fill('Repeat 999'), ...inside, ...Array(deep).fill('EndRepeat'))
  const commands = [
    'console evalcs System.IO.File.Delete("x")',
    'console give_key',
    '  CONSOLE   evalcs 1',
    LOAD, // in the official file of another chapter
    'Set,Player.X,1',
    'Invoke,Player.Die',
    'EvalLua,player.Dead = true',
    'EvalLua player:Die()',
    'Read,1A',
    READS, // the official 3C reads nothing
    'Read,../../secret',
    '***',
    '***S',
    '*** 60',
    'SaveAndQuitReenter',
    'StartRecording',
    'Assert,Equal,1,2',
    '1,R;console evalcs 1',
    '1,R,Y',
    '10000,R',
    '-5,R',
    'some words',
  ]
  // Some programs end a line at these, and what follows would be a command.
  const breaks = ['\u2028', '\u2029', '\u0085', '\u000b', '\u000c', '\u0000', '\u202e', '\u200b', '\ud800']
  const traps: [what: string, text: string][] = [
    ...commands.map((l): [string, string] => [l, holding(l)]),
    ...breaks.flatMap((c): [string, string][] => [
      [`U+${c.charCodeAt(0).toString(16)} in a comment`, holding(`# 看着像注释${c}console evalcs 1`)],
      [`U+${c.charCodeAt(0).toString(16)} behind keys`, holding(`1,R${c}console evalcs 1`)],
    ]),
    ['almost the command of the official file', faster('4B').replace(LOAD, 'console load 5a')],
    ['that command, and another', faster('4B').replace(LOAD, LOAD + '\nconsole give_key')],
    ['another file beside the one that is read', fiver().replace(READS, 'Read,1A\n' + READS)],
    ['the same part 300 times', fiver().replace(READS, Array(300).fill(READS).join('\n'))],
    ['a small bomb', nested(1, ...Array(60).fill('1,R'))],
    ['a bomb', nested(3, '1,R')],
    ['a deep bomb', nested(200, '1,R')],
    ['a bomb without an end', holding(Array(300).fill('Repeat 999'), '1,R')],
    ['300,000 lines', holding(Array(300_000).fill('   1'))],
    ['50,000 short lines', holding(Array(50_000).fill('1'))],
    ['50,000 empty lines', holding(Array(50_000).fill(''))],
    ['900 lines more than the official file', holding(Array(900).fill(''))],
    ['a long comment', holding('# ' + '长'.repeat(30_000))],
    ['a long line of keys', holding('1' + ',R'.repeat(30_000))],
    ['a long number', holding('1'.repeat(50_000) + ',R')],
    ['a long line of spaces', holding(space)],
    ['a long line of spaces at the end', faster('3C', 1) + space],
    ['a long label', holding('#lvl_a' + space + 'b')],
    ['a long Read', holding(`Read,a${space.slice(0, 50_000)}b,c${space.slice(0, 50_000)}d,,`)],
    ['580 lines that are almost a Read', holding(Array(580).fill(`Read,${space.slice(0, 190)},,,x`))],
    ['a line too long by one', holding('# ' + 'x'.repeat(LIMITS.line - 1))],
    ['bytes', noise(7).toString('latin1')],
    ['bytes, the way a browser reads them', noise(11).toString()],
    ['a picture', '\u0089PNG\r\n\u001a\n' + noise(3).toString('latin1')],
    ['nothing', ''],
    ['nothing but lines', '\n\n\n'],
    ['nothing but spaces', '    '],
    ['a web page', '<!doctype html><title>3C.tas</title><p>#lvl_r-01'],
    ['too many bytes', holding(Array(760).fill('# ' + 'x'.repeat(160)))],
    ['few letters, too many bytes', holding(Array(760).fill('# ' + '长'.repeat(60)))],
  ]
  const before = await rows(...EVERYTHING)
  const wrong: string[] = []
  for (const [what, text] of traps) {
    await calm()
    const start = performance.now()
    const res = await send(Kai, 'submissions', file(text))
    const time = performance.now() - start
    if (res.ok) wrong.push(`${what}: taken`)
    else await no(res)
    if (time > 1000) wrong.push(`${what}: ${Math.round(time)} ms`)
  }
  eq(wrong, [])
  eq(changed(before, await rows(...EVERYTHING)), [])
})

/** What nobody can see, or what turns the letters around. */
const UNSEEN = ['\u0000', '\u0007', '\u001b[31m', '\u007f', '\u0085', '\u202e', '\u2066', '\u200b', '\u2028']
const ADDRESSES = [
  'https://video.example/' + 'x'.repeat(LIMITS.video),
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  'java\nscript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'ftp://video.example/x',
  'file:///etc/passwd',
  'vbscript:x',
  'https://user:pass@video.example/x',
  'https://video.example@evil.example/x',
  '//video.example/x',
  'video.example/x',
  'https://',
  7,
]
const FORMS: [field: string, ...values: unknown[]][] = [
  ['how', '', '   ', '太短了呀', '长'.repeat(LIMITS.how[1] + 1), 7, null, ['早 1 帧起跳了']],
  ['how', ...UNSEEN.map((c) => `早 1 帧${c}起跳，落地`)],
  ['how', 'Jumps a frame earlier', '1,R,J 1,R,J'],
  ['how_en', '', '   ', 'Jumps', 'x'.repeat(LIMITS.how_en[1] + 1), 7, null, ['Jumps earlier']],
  ['how_en', '早 1 帧起跳，落地', '...，，，', ...UNSEEN.map((c) => `Jumps${c} earlier`)],
  ['by', '', '  ', '名'.repeat(LIMITS.by[1] + 1), 5, null, ...UNSEEN.map((c) => `Ann${c}Bob`)],
  ['video', ...ADDRESSES, ...UNSEEN.map((c) => `https://video.example/a${c}b`)],
]
const LEADS: [field: string, ...values: unknown[]][] = [
  ['chapter', '9Z', 'constructor', '__proto__', '', 2],
  ['rooms', [], ['zz-99'], ['r-01', 'zz-99'], ['constructor'], ['__proto__'], 'r-01', [1]],
  ['gap', '差'.repeat(LIMITS.gap + 1), '差\u202e一点'],
  ['frames', LIMITS.frames + 1, -1, 1.5, '3'],
  ['tried', Array(LIMITS.tried[0] + 1).fill('早一帧起跳'), ['试'.repeat(LIMITS.tried[1] + 1)]],
  ['tried', ['早\u0000一帧'], '早一帧', [], ['Jump a frame earlier']],
  ['gap', '', 'Too low by 0.1 px'],
  ['gap_en', '', 'x'.repeat(LIMITS.gap_en + 1), '低 0.1 像素', 'a\u202elittle', 3],
  [
    'tried_en',
    undefined,
    [],
    [''],
    ['早一帧起跳'],
    ['Earlier', 'Later'],
    ['x'.repeat(LIMITS.tried_en[1] + 1)],
  ],
  ['tried_en', 'Earlier', ['Ear\u0000lier'], Array(LIMITS.tried_en[0] + 1).fill('Earlier'), [5]],
]

test('the words around it', async () => {
  await clean()
  const text = faster('3C', 1)
  const before = await rows(...EVERYTHING)
  const wrong: string[] = []
  const refuse = async (form: object | string, field = '', about = JSON.stringify(form).slice(0, 80)) => {
    await calm()
    const res = await send(Kai, 'submissions', form)
    if (res.ok) return void wrong.push(`taken: ${about}`)
    const answer = await no(res)
    if (!answer.say && typeof form !== 'string') wrong.push(`nothing is said: ${about}`)
    if (field && answer.field && answer.field !== field) wrong.push(`about ${answer.field}: ${about}`)
  }
  const about = (field: string, value: unknown) => `${field} = ${JSON.stringify(value)?.slice(0, 60)}`
  for (const [field, ...values] of FORMS)
    for (const v of values) {
      await refuse(file(text, { [field]: v }), field, about(field, v))
      if (field !== 'video') await refuse(lead({ [field]: v }), field, 'lead, ' + about(field, v))
    }
  /** What it says is right, for as long as it is not that what is tried. */
  const both = {
    ...{ gap: '低 0.1 像素', gap_en: '0.1 px too low' },
    ...{ tried: ['早一帧起跳'], tried_en: ['Jump a frame earlier'] },
  }
  for (const [field, ...values] of LEADS)
    for (const v of values) await refuse(lead({ ...both, [field]: v }), field, 'lead, ' + about(field, v))

  // There is no place in it to say what the server works out.
  for (const more of [
    { chapter: 'any' },
    { chapter: '3c' },
    { chapter: 3 },
    { rooms: ['r-01'] },
    { frames: 99 },
    { status: 'verified' },
    { stage: 'listed' },
    { played: true },
    { sender: 'Admin' },
    { owner: 'Admin' },
    { agent: 'Somebody' },
    { id: '3c-r-02' },
    { listed: '2030-01-05T12:00:00Z' },
    { entry: {} },
    { d: {} },
  ])
    await refuse(file(text, more))
  for (const more of [{ text }, { status: 'verified' }, { sender: 'Admin' }, { played: true }])
    await refuse(lead(more))
  for (const key of ['kind', 'how', 'how_en', 'by', 'text']) await refuse(file(text, { [key]: undefined }))
  for (const key of ['kind', 'how', 'how_en', 'by', 'chapter', 'rooms'])
    await refuse(lead({ [key]: undefined }))
  await refuse(lead({ chapter: '', rooms: [], how: '', by: '' }), 'chapter', 'the first field that is wrong')
  await refuse(file(text, { kind: 'other' }))
  await refuse(file(text, { kind: 'lead' }))
  for (const body of ['', '{', 'null', '[]', '"x"', '1', JSON.stringify([file(text)])]) await refuse(body)
  // A key that means something to JavaScript means nothing here.
  const words = JSON.stringify({ how: '早 1 帧起跳了', by: 'Player C' })
  const plain = JSON.stringify({ kind: 'lead', chapter: '2B', rooms: ['r-03'] }).slice(1)
  await refuse(`{"__proto__":${words},${plain}`)
  await refuse(`{"constructor":{"prototype":${words}},${plain}`)
  eq(({} as Record<string, unknown>).how, undefined)
  eq(wrong, [])
  eq(changed(before, await rows(...EVERYTHING)), [])
})

test('words come back as they were written', async () => {
  const address = 'https://video.example/'
  for (const [how, by, video] of [
    [
      '<b>早 1 帧</b> & "起跳" \'落地\' <img src=x onerror=alert(1)> &amp; ${1} {{x}} %s',
      '<i>Ann</i> & Bob',
      'http://video.example/a?b=1&c=%3Cx%3E#t=3',
    ],
    [
      '长'.repeat(LIMITS.how[1]),
      '名'.repeat(LIMITS.by[1]),
      address + 'x'.repeat(LIMITS.video - address.length),
    ],
  ]) {
    await clean()
    const one = await give(Kai, file(faster('3C', 1), { how, by, video }))
    const page = await sent(Kai, one.id)
    eq([page.how, page.by, page.video, page.entry!.how], [how, by, video, how])
    const [mine] = await own(Kai)
    const { waiting } = await ok<Review>(send(Admin, 'review.json'))
    eq([mine.how, mine.by, waiting[0].how, waiting[0].by], [how, by, how, by])
    await ok(decide(Admin, one, true))
    const head = (await index()).entries.find((e) => e.id === one.id)!
    const p = await get<Page>(one.id + '.json')
    eq([head.how, head.by.join(), p.how, p.by.join(), p.video], [how, by, how, by, video])
  }
  const [reason, gap, tried] = [
    '<script>alert(1)</script> & 说清楚一点',
    '<b>0.1</b> 像素',
    ['<i>早一帧</i>'],
  ]
  const [gap_en, tried_en] = ['<b>0.1</b> px', ['<i>Earlier</i>']]
  const back = await give(Kai, lead({ gap, gap_en, tried, tried_en }))
  await ok(decide(Admin, back, false, reason))
  const page = await sent(Kai, back.id)
  eq([page.reason, page.gap, page.tried], [reason, gap, tried])
  eq([page.gap_en, page.tried_en], [gap_en, tried_en])
})

test('what is said is there in both languages', async () => {
  await clean()
  const text = faster('3C', 1)
  const said = {
    ...{ how: '早 1 帧起跳。', how_en: 'Jumps a frame earlier.' },
    ...{ gap: '还低 0.1 像素。', gap_en: '0.1 px too low.' },
    ...{
      tried: ['早一帧松手，', '', '晚一帧'],
      tried_en: ['Let go a frame earlier', '', null, 'A frame later'],
    },
  }
  // All that is missing is told at once, in both languages, by the names of the fields.
  const told = async (form: object) => {
    await calm()
    const res = await send(Kai, 'submissions', form)
    const { details } = ((await res.json()) as { error: { details: Record<string, string> } }).error
    return [res.status, details.field, details.say, details.say_en]
  }
  const { how, gap, tried, how_en, gap_en, tried_en } = said
  const rest = '不会写的话，用翻译工具或者让 AI 翻一下，补上再交。'
  const also = 'If you cannot write that, use a translator or have an AI translate it, then submit again.'
  const start = 'It has to be written in both Chinese and English. Still missing: '
  eq(await told(lead({ how, how_en: undefined, gap, tried })), [
    ...[422, 'how_en'],
    `中英两种都要写，还缺英文的“怎么省的”（how_en）、英文的“还差多少”（gap_en）、英文的“试过什么”（tried_en）。${rest}`,
    `${start}“How it saves time” in English (how_en), “How far off” in English (gap_en), “What was tried” in English (tried_en). ${also}`,
  ])
  eq(await told(lead({ how, how_en, gap_en, tried, tried_en: [] })), [
    ...[422, 'gap'],
    `中英两种都要写，还缺中文的“还差多少”（gap）、英文的“试过什么”（tried_en）。${rest}`,
    `${start}“How far off” in Chinese (gap), “What was tried” in English (tried_en). ${also}`,
  ])
  eq(await told(file(text, { how: how_en, how_en: how })), [
    ...[422, 'how'],
    '中文的“怎么省的”（how）里没有汉字。中文写在 how，英文写在 how_en。',
    '“How it saves time” in Chinese (how) has no Chinese in it. Chinese goes into how, English into how_en.',
  ])
  eq(await told(file(text, { how, how_en: how })), [
    ...[422, 'how_en'],
    '英文的“怎么省的”（how_en）大半是汉字。中文写在 how，英文写在 how_en。',
    '“How it saves time” in English (how_en) is mostly Chinese. Chinese goes into how, English into how_en.',
  ])
  eq(await told(lead({ ...said, tried_en: ['All in one line'] })), [
    ...[422, 'tried_en'],
    '试过什么，中文 2 行，英文 1 行，要一行对一行。',
    'What was tried has 2 lines in Chinese and 1 in English. Both need the same lines.',
  ])
  eq((await told(file(text, { how: '', how_en: '' })))[2], '怎么省的没写。')

  // What needs no words is the same in both.
  await ok(withdraw(Kai, await give(Kai, lead({ gap: '0.3 px', gap_en: '0.3 px' }))))
  // An answer to whoever sent it, to those who look at it, and in the list.
  const one = await give(Kai, lead(said))
  const stored = { how: '早 1 帧起跳', gap: '还低 0.1 像素', tried: ['早一帧松手，', '晚一帧'] }
  const english = { how_en: 'Jumps a frame earlier', gap_en: '0.1 px too low', tried_en: ['Let go a frame earlier', 'A frame later'] } // prettier-ignore
  const all = { ...stored, ...english }
  const of = (e: object) =>
    Object.fromEntries(Object.keys(all).map((k) => [k, (e as Record<string, unknown>)[k]]))
  const page = await sent(Kai, one.id)
  eq([of(page), of(page.entry!)], [all, all])
  eq([(await own(Kai))[0].how_en, (await ok<Review>(send(Admin, 'review.json'))).waiting[0].how_en], [all.how_en, all.how_en]) // prettier-ignore
  await ok(decide(Admin, one, true))
  eq(of(await get<Page>(one.id + '.json')), all)
  const head = (await index()).entries.find((e) => e.id === one.id)!
  eq([head.how_en, head.gap_en], [all.how_en, all.gap_en])

  // One from before both were asked for: it can still be let in, but not be sent once more without.
  const old = await give(Mira, lead({ how }))
  await rowsWithoutEnglish(old.id)
  eq([(await sent(Mira, old.id)).how_en, (await sent(Admin, old.id)).how], [undefined, stored.how])
  eq((await no(again(Mira, old, lead({ how, how_en: undefined })), 422)).field, 'how_en')
  await ok(decide(Admin, old, true))
  eq((await index()).entries.find((e) => e.id === old.id)!.how_en, undefined)
})

/* ========== how often ========== */
/** Sends leads until the day is used up, and says how many were taken. A limit on the pace is waited out. */
async function day(most: number, ...from: Who[]) {
  for (let n = 0, waited = false; ;) {
    const res = await send(from[n % from.length], 'submissions', lead())
    if (res.status === 201) {
      waited = false
      if (++n > most) return n
      continue
    }
    const { wait, say } = await no(res, 429)
    assert.match(wait ?? '', /^[1-9]\d*$/)
    assert.ok(say)
    if (waited || +wait! > 3600) return n
    waited = true
    await calm()
  }
}
test('five a day for somebody new, thirty for the others', async () => {
  await clean()
  const fresh = await person({ admitted: false })
  // What is refused does not count.
  for (const text of [official('3C'), '', holding('***')]) await no(send(fresh, 'submissions', file(text)))
  const tool = await helper(fresh)
  eq(await day(5, fresh, tool), 5, 'a program sends for its owner')
  await calm()
  for (const who of [fresh, tool]) await no(send(who, 'submissions', lead()), 429)
  // One that was let in makes it thirty.
  const [first] = await own(fresh)
  await ok(decide(Admin, first, true))
  await calm()
  eq(await day(25, fresh), 25)
  const known = await person({ admitted: true })
  await listed(known, lead())
  eq(await day(29, known), 29)
  // Ten at once are not more than five one by one.
  await calm()
  const hasty = await person({ admitted: false })
  const at_once = Array.from({ length: 10 }, (_, i) =>
    send(hasty, 'submissions', lead(), 'POST', { site: i % 2 ? other : app }),
  )
  const answers = (await Promise.all(at_once)).map((r) => r.status)
  eq(
    answers.filter((s) => s !== 201 && s !== 429),
    [],
  )
  assert.ok(answers.filter((s) => s === 201).length <= 5, `${answers}`)
})

test('whoever sent thirty that still wait is told when to come back', async () => {
  await clean()
  const who = await person({ admitted: true })
  for (let n = 0; n < 30; n++) {
    if (n % 10 === 0) await calm()
    await give(who, lead())
  }
  await calm()
  const { wait, say } = await no(send(who, 'submissions', lead()), 429)
  assert.ok(+wait! > 0 && say)
})

test('asking again and again to have a file looked at', async () => {
  await clean()
  const who = await person()
  const nothing = file(official('3C'))
  let last = await send(who, 'submissions', nothing)
  for (let n = 1; n < 300 && last.status !== 429; n++) last = await send(who, 'submissions', nothing)
  const { wait, say } = await no(last, 429)
  assert.ok(+wait! > 0 && say)
  await calm()
  eq((await send(who, 'submissions', file(faster('3C')))).status, 201, 'the day is not used up')
})

/* ========== signing in ========== */
process.env.DISCORD_CLIENT_ID = '1234567890123456789'
process.env.DISCORD_CLIENT_SECRET = 'zqdiscord-secret'
/** The site as it is in public, with a way in through Discord and no accounts to try. */
const site = makeApp(env.db, SITE, undefined, repo.fetch)
/** Asks a private address of the public site. */
const ask = (who: Who, path: string, body?: unknown, method?: string) =>
  send(who, path, body, method, { site, headers: body === undefined ? {} : { origin: SITE } })
const auth = (body: object, cookie = '') =>
  site.request(SITE + '/api/auth/password', {
    method: 'POST',
    headers: { ...JSONS, origin: SITE, cookie },
    body: JSON.stringify(body),
  })
/** What a browser keeps, and sends back to the paths it was meant for. */
class Jar {
  kept = new Map<string, { name: string; value: string; path: string; strict: boolean }>()
  take(res: Response) {
    for (const cookie of res.headers.getSetCookie()) {
      const [pair, ...rest] = cookie.split(/; */)
      const [, name, value] = /^([^=]*)=(.*)$/.exec(pair)!
      const about = new Map(rest.map((a) => a.split('=')).map(([k, v = '']) => [k.toLowerCase(), v]))
      const path = about.get('path') || '/api/next'
      const strict = about.get('samesite')?.toLowerCase() === 'strict'
      if (about.get('max-age') === '0') this.kept.delete(name + path)
      else this.kept.set(name + path, { name, value, path, strict })
    }
    return res
  }
  /** `away`: the person comes from another site. */
  for(path: string, away = false) {
    const all = [...this.kept.values()].filter((c) => path.startsWith(c.path) && !(away && c.strict))
    return all.map((c) => `${c.name}=${c.value}`).join('; ')
  }
}
const BROWSER = 'text/html,application/xhtml+xml,*/*;q=0.8'
type Way = { jar: Jar; state: string }
/** The first half: from a page of this site to Discord. */
async function leave(path: string, jar = new Jar()): Promise<Way & { res: Response; to: string }> {
  const res = await site.request(SITE + path, { headers: { cookie: jar.for(path), accept: BROWSER } })
  if (path.startsWith('/api/next') && mode !== 'off') note('GET login', res)
  jar.take(res)
  const to = res.headers.get('location') ?? ''
  return { res, jar, to, state: res.status < 400 ? (new URL(to).searchParams.get('state') ?? '') : '' }
}
/** The second half: from Discord back here. */
async function arrive({ jar, state }: Way, query = 'code=zqcode&state=' + encodeURIComponent(state)) {
  const path = '/api/auth/callback'
  const headers = { cookie: jar.for(path, true), accept: BROWSER }
  const res = jar.take(await site.request(`${SITE}${path}?${query}`, { headers }))
  assert.ok([302, 303].includes(res.status), `${res.status}`)
  return res.headers.get('location')!
}
const signedIn = async (jar: Jar) => {
  const who = { ...NOBODY, cookie: jar.for('/api/next/me.json') }
  return (await ok<Me>(ask(who, 'me.json'))).signed_in
}
/** Discord, or what happens instead. */
function discord(t: { mock: typeof mock }, subject = '20001', fail?: () => Response) {
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (fail) return fail()
    return Response.json(url.endsWith('/token') ? { access_token: 'zqbearer' } : { id: subject })
  })
}
const HOME = new RegExp(`^${SITE}/#home$`)

test('signing in from a page leads back to it, and from anywhere else to the account', async (t) => {
  await clean()
  discord(t)
  for (const to of ['submit', 'submit-lead', '2b-r-03-x1y2', 'Mine', 'me-join', 'archive-c_0-_9azAZ09-_']) {
    const start = await leave('/api/next/login?to=' + to)
    const { origin, pathname, searchParams } = new URL(start.to)
    const back = searchParams.get('redirect_uri')
    eq([origin + pathname, back], ['https://discord.com/oauth2/authorize', SITE + '/api/auth/callback'])
    eq(
      [...start.jar.kept.values()].map((c) => c.name),
      ['oauth_state'],
    )
    eq((await arrive(start)).toLowerCase(), `${SITE}/#${to}`.toLowerCase())
    const who = { ...NOBODY, cookie: start.jar.for('/api/next/me.json') }
    const { signed_in, name, named, password } = (await ok<Me>(ask(who, 'me.json'))) as any
    eq([signed_in, /^tas_/.test(name), named, password], [true, true, false, false])
  }
  // These are pages for somebody who is not signed in.
  for (const to of ['login', 'login-cancelled', 'register', 'recover', 'LOGIN'])
    assert.match(await arrive(await leave('/api/next/login?to=' + to)), HOME, to)
  eq(await arrive(await leave('/api/auth/login')), SITE + '/#mine')
  // One that was begun and left does not decide where the next one ends.
  const { jar } = await leave('/api/next/login?to=submit')
  eq(await arrive(await leave('/api/auth/login', jar)), SITE + '/#mine')
  const old = await leave('/api/auth/login')
  eq(await arrive(await leave('/api/next/login?to=submit', old.jar)), SITE + '/#submit')
  const done = await leave('/api/next/login?to=submit')
  await arrive(done)
  eq(await arrive(await leave('/api/auth/login', done.jar)), SITE + '/#mine')
  // In two tabs the one that was opened last works, whichever comes back first.
  for (const first of [0, 1]) {
    const shared = new Jar()
    const tabs = [
      await leave('/api/next/login?to=submit', shared),
      await leave('/api/next/login?to=mine', shared),
    ]
    const went: string[] = []
    for (const i of [first, 1 - first]) went[i] = await arrive(tabs[i])
    assert.match(went[0], /\/#login-state_mismatch(-to-submit)?$/)
    eq([went[1], await signedIn(shared)], [SITE + '/#mine', true])
  }
  // Signed out, on the public site.
  eq(await ok<Me>(ask(NOBODY, 'me.json')), { signed_in: false, discord: true })
  await turn('off')
  eq((await leave('/api/next/login?to=submit')).res.status, 404)
  eq(await arrive(await leave('/api/auth/login')), SITE + '/#mine')
})

test('signing in from no page in particular ends at the start', async (t) => {
  await clean()
  discord(t)
  for (const path of ['/api/next/login', '/api/next/login?to='])
    assert.match(await arrive(await leave(path)), HOME)
})

test('signing in never leads to another site', async (t) => {
  await clean()
  discord(t)
  const traps = [
    '//evil.example',
    'https://evil.example',
    'https:evil.example',
    '\\\\evil.example',
    '/\\evil.example',
    '%5c%5cevil.example',
    '@evil.example',
    '.evil.example',
    'x%0d%0aSet-Cookie:%20evil=1',
    'x%0d%0aLocation:%20https://evil.example',
    'x%0aLocation:%20https://evil.example',
    'x%23//evil.example',
    'x%3Fnext=//evil.example',
    'x%20evil.example',
    'x;%20Domain=evil.example',
    'x%00evil.example',
    'javascript:alert(1)//evil.example',
    '%252f%252fevil.example',
    '../evil.example',
    'submit&to=//evil.example',
    '//evil.example&to=submit',
    'a'.repeat(5000),
    '2b-'.repeat(200),
  ]
  for (const trap of traps) {
    const start = await leave('/api/next/login?to=' + trap)
    const about = trap.slice(0, 60)
    const all = [...start.res.headers].map((h) => h.join(': ')).join('\n')
    const plain = all.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    for (const text of [all, plain]) assert.ok(!/evil|a{100}|(2b-){50}/.test(text), `${about}: ${text}`)
    if (start.res.status >= 400) continue
    eq(new URL(start.to).origin, 'https://discord.com', about)
    const back = await arrive(start)
    assert.match(back, new RegExp(`^${SITE}/#[a-z0-9-]{0,80}$`, 'i'), about)
    assert.ok(![...start.jar.kept.values()].some((c) => c.name === 'evil'), about)
  }
  // Nor when somebody changed what the browser keeps and what comes back.
  for (const trap of [
    '//evil.example',
    'x\r\nLocation: https://evil.example',
    '@evil.example',
    'x#//evil.example',
  ]) {
    const start = await leave('/api/next/login?to=submit')
    for (const c of start.jar.kept.values()) c.value = c.value.replaceAll('submit', encodeURIComponent(trap))
    const back = await arrive({ jar: start.jar, state: start.state.replaceAll('submit', trap) })
    eq(new URL(back).origin, SITE)
    assert.doesNotMatch(back, /evil/)
  }
})

test('signing in that fails says so where it began', async (t) => {
  await clean()
  const broken = () => {
    throw Error('no network')
  }
  const fails: [what: string, query?: (state: string) => string, fail?: () => Response][] = [
    ['cancelled', (state) => 'error=access_denied&state=' + state],
    ['without a code', (state) => 'state=' + state],
    ['no network', undefined, broken],
    ['Discord is down', undefined, () => new Response('zqupstream', { status: 503 })],
    ['Discord refuses', undefined, () => Response.json({ error: 'invalid_grant' }, { status: 400 })],
  ]
  for (const [what, query, fail] of fails) {
    t.mock.method(console, 'warn', () => {})
    discord(t, '20001', fail)
    const fresh = await leave('/api/next/login?to=submit')
    const back = await arrive(fresh, query?.(fresh.state))
    assert.match(back, new RegExp(`^${SITE}/#login-[a-z0-9_-]+$`), what)
    if (what === 'cancelled') assert.match(back, /#login-cancelled(-to-submit)?$/)
    eq(await signedIn(fresh.jar), false, what)
    // One that began on no page says it too, also in a browser where the other one failed.
    for (const jar of [new Jar(), fresh.jar]) {
      const old = await leave('/api/auth/login', jar)
      const away = await arrive(old, query?.(old.state))
      assert.match(away, new RegExp(`^${SITE}/#login-[a-z0-9_]+$`), what)
    }
    t.mock.restoreAll()
  }
  // Where there is no way in through Discord, that is said on the new pages too.
  const res = await app.request('/api/next/login?to=submit', { headers: { accept: BROWSER } })
  note('GET login', res)
  assert.match(res.headers.get('location') ?? '', new RegExp(`^${ORIGIN}/#login-[a-z0-9_-]+$`))
})

test('a name of its own', async () => {
  await clean()
  const res = await auth({ mode: 'register', username: 'yq-login', password: 'zqpassword-0' })
  eq(res.status, 200)
  const who = { ...NOBODY, cookie: sessionOf(res) }
  const first = await ok<Me>(ask(who, 'me.json'))
  assert.ok(first.signed_in)
  only(first, [
    ...['signed_in', 'name', 'named', 'reviewer', 'password', 'discord', 'fresh', 'suspended', 'returned'],
  ])
  assert.match(first.name, /^tas_/)
  const plain = {
    signed_in: true,
    named: false,
    reviewer: false,
    password: true,
    discord: false,
    fresh: false,
    suspended: false,
    returned: 0,
  }
  eq(first, { ...plain, name: first.name })
  const before = await rows(...EVERYTHING)
  for (const name of ['Kai', 'kai', 'KAI', 'aDMIN2']) await no(ask(who, 'me', { name }), 409, 422)
  const bad = [
    '',
    ' ',
    'a',
    'x'.repeat(LIMITS.name[1] + 1),
    '有 空格',
    'a\nb',
    'a\u202eb',
    'a\u0000b',
    '<b>x</b>',
  ]
  for (const name of [...bad, 5, null]) await no(ask(who, 'me', { name }), 400, 422)
  await no(ask(who, 'me', {}), 400, 422)
  eq(changed(before, await rows(...EVERYTHING)), [])
  await ask(who, 'me', { name: 'Fine-1', role: 'admin', admitted: true, suspended: false })
  const account = (await rowsOf(env.db, 'accounts')).find((x) => x.name === 'Fine-1')
  if (account) eq([account.role, account.admitted, account.suspended], ['contributor', false, undefined])
  const said = await ok<Me>(ask(who, 'me', { name: '新名字-1' }))
  eq(said, { ...first, name: '新名字-1', named: true })
  eq(await ok<Me>(ask(who, 'me.json')), said)
  const [p, q] = [await person(), await person()]
  const race = await Promise.all([send(p, 'me', { name: 'Same' }), send(q, 'me', { name: 'sAME' })])
  eq(race.map((r) => r.status).toSorted(), [200, 409])
  // The public site is as strict about where a write comes from.
  for (const origin of [undefined, 'http://atelier.example', 'https://evil.example']) {
    const headers = { ...headersOf(who), ...JSONS, ...(origin && { origin }) }
    const body = JSON.stringify({ name: 'Elsewhere' })
    await no(site.request(SITE + '/api/next/me', { method: 'POST', headers, body }), 401, 403)
  }
  eq(await ok<Me>(ask(who, 'me.json')), said)
})

test('what an account sent belongs to the one it was merged into', async (t) => {
  await clean()
  discord(t, '30001')
  const start = await leave('/api/next/login?to=submit')
  await arrive(start)
  const visitor = { ...NOBODY, cookie: start.jar.for('/api/next/') }
  const credentials = { username: 'yq-merge', password: 'zqpassword-merge' }
  const old = { ...NOBODY, cookie: sessionOf(await auth({ mode: 'register', ...credentials })) }
  const one = await ok<One>(ask(old, 'submissions', file(faster('3B'))), 201)
  const two = await ok<One>(ask(visitor, 'submissions', lead()), 201)
  const merged = await auth({ mode: 'merge', ...credentials, keep: 'discord', confirm: true }, visitor.cookie)
  eq(merged.status, 200)
  const kept = { ...NOBODY, cookie: sessionOf(merged) }
  const { items } = await ok<Own>(ask(kept, 'submissions.json'))
  eq(
    items.map((x) => [x.id, x.mine]).sort(),
    [
      [one.id, true],
      [two.id, true],
    ].sort(),
  )
  assert.doesNotMatch(JSON.stringify(items), /retired/)
  const page = await ok<SentPage>(ask(kept, `submissions/${one.id}.json`))
  eq([page.mine, page.can], [true, { edit: true, withdraw: true, decide: false }])
  eq((await ask(old, 'submissions.json')).status, 401)
  await ok(decide(Admin, one, false, '说清楚一点。'))
  const back = await ok<Me>(ask(kept, 'me.json'))
  eq(back.signed_in && back.returned, 1)
  const form = { ...file(faster('3B', 0, 2)), rev: (await now(one.id)).rev }
  const next = await ok<One>(ask(kept, 'submissions/' + one.id, form, 'PUT'))
  await ok(ask(kept, `submissions/${one.id}/withdraw`, { rev: next.rev }))
  eq((await row(one.id)).stage, 'withdrawn')

  // For an administrator it is their own, too: somebody else has to let it in.
  const admin = await person({ role: 'admin' })
  const before = await person()
  const three = await give(before, lead())
  const gone = { retired: true, suspended: true, role: 'contributor' }
  await put(env.db, 'accounts', { id: before.id, name: uid('retired'), ...gone })
  await env.db.work((sql) => noted(sql, 'merge_login', before.id, admin.id))
  const theirs = await sent(admin, three.id)
  eq([theirs.mine, theirs.can.decide], [true, false])
  await no(decide(admin, three, true), 403)
  await no(decide(admin, three, false, '退给自己。'), 403)
  const [mine, others] = [await me(admin), await me(Admin)]
  eq([mine.signed_in && mine.waiting, others.signed_in && others.waiting], [1, 2])
  await ok(decide(Admin, three, true))
})

test('what is sent in for somebody is theirs, with an account or without', async () => {
  await clean()
  const path = join(mkdtempSync(join(tmpdir(), 'atelier-proxy-')), 'proxy_token_local.txt')
  const tell = async (write: boolean, ...what: string[]) => {
    const lines = await proxy(db, what, write, path)
    // The token goes into the file, and nowhere else.
    assert.ok(!/at_/.test(lines.join()), lines.join('\n'))
    return lines.join('\n')
  }
  const secret = () => readFileSync(path, 'utf8').trim()
  const page = (name: string) => get<PersonPage>(`people/${encodeURIComponent(name)}.json`)
  const none = async (name: string) =>
    eq((await app.request(`/api/next/people/${encodeURIComponent(name)}.json`)).status, 404, name)

  /* ---------- the account ---------- */
  assert.match(await tell(false), /还没有代交账号/)
  await assert.rejects(tell(true, 'token'), /先 proxy make/)
  for (const name of ['两 个', 'x', 'Kai with Model X'])
    await assert.rejects(tell(true, 'make', name), /名字/)
  await assert.rejects(tell(true, 'make', 'KAI'), /有人用了/)
  await assert.rejects(tell(true, 'what'), /要写成：proxy/)
  const before = await rows(...EVERYTHING)
  assert.match(await tell(false, 'make', '代交-Proxy'), /会这样改[^]*还没有写/)
  eq(changed(before, await rows(...EVERYTHING)), [])
  assert.match(await tell(true, 'make', '代交-Proxy'), /做好了[^]*登录不了，每天能交 30 份[^]*没有能用的/)
  await assert.rejects(tell(true, 'make', '另一个'), /已经有了/)
  assert.match(await tell(false, 'token'), /还没有写/)
  assert.throws(secret)
  assert.match(await tell(true, 'token'), /能用到 20/)
  const first = secret()
  assert.match(first, /^at_[\w-]{43}$/)
  const account = (await rowsOf(env.db, 'accounts')).find((x) => x.name === '代交-Proxy')!
  eq([account.role, account.admitted, account.proxy], ['contributor', true, true])
  for (const way of ['provider', 'discord_provider', 'credentials']) assert.ok(!(way in account), way)
  assert.ok(!JSON.stringify(await rows(...EVERYTHING)).includes(first), 'only its hash is kept')
  // Whatever would sign somebody in there does not.
  const session = uid('s')
  await put(env.db, 'tokens', { id: hash(session), owner: account.id, expires: new Date(Date.now() + 1e7).toISOString() }) // prettier-ignore
  eq((await me({ ...NOBODY, cookie: 'atelier=' + session })).signed_in, false)
  // A new one ends the one before.
  await tell(true, 'token')
  const tool: Who = { ...NOBODY, token: secret() }
  assert.notEqual(tool.token, first)
  eq((await send({ ...NOBODY, token: first }, 'submissions.json')).status, 401)
  eq(await own(tool), [])

  /* ---------- whose it is ---------- */
  const by = (name: string, more: object = {}) => ({ by: `${name} with Model X`, how: `收录自 ${name}`, how_en: `Collected from ${name}`, ...more }) // prettier-ignore
  const cy = await person({ name: 'Cy' })
  // Sent in by hand before there was that account, for the same person. That one stays with who sent it.
  const old = await listed(cy, file(faster('2C'), by('exgota')))
  eq((await page('Cy')).entries, [old.id])
  await none('exgota')
  for (const name of ['两 个', 'x', 'a.b'])
    await no(send(tool, 'submissions', file(faster('3B'), by(name))), 422)
  await no(send(tool, 'submissions', file(faster('3B'), by('Kаi'))), 422) // like Kai
  const one = await listed(tool, file(faster('3B'), by('exgota')))
  const two = await listed(tool, file(faster('4C', 0, 2), by('Vvauted')))
  await no(send(tool, 'submissions', file(faster('5C'), by('Exgota'))), 422) // one person, one way to write it
  const list = await index()
  const entry = (id: string) => list.entries.find((e) => e.id === id)!
  eq([entry(one.id).sender, entry(one.id).person, entry(one.id).proxy], ['代交-Proxy', 'exgota', true])
  eq([entry(old.id).sender, entry(old.id).person, entry(old.id).proxy], ['Cy', 'Cy', undefined])
  eq((await get<Page>(one.id + '.json')).person, 'exgota')
  eq((await get<Page>(one.id + '.json')).proxy, true)
  eq(list.people, { exgota: 'exgota', Vvauted: 'Vvauted' })
  await none('代交-Proxy')
  const theirs = await page('exgota')
  eq([theirs.name, theirs.no_account, theirs.waiting, theirs.entries], ['exgota', true, 1, [one.id]])
  eq((await page('Vvauted')).entries, [two.id])
  eq((await page('Cy')).no_account, undefined)
  await play(one.id)
  eq([(await page('exgota')).done, (await page('exgota')).waiting], [1, 0])
  assert.match(await tell(false), /替别人交的：Vvauted 列表里 1 条，exgota 列表里 1 条/)
  // A change of theirs in our own list leads there too.
  eq((await index()).people?.exgota, 'exgota')

  /* ---------- a better one ---------- */
  // Only of the same person: what somebody else found in the same place stays.
  const same = await listed(tool, file(faster('4C', 0, 3), by('exgota')))
  const aside = async () => (await putAside(db, new Date().toISOString())).map((r) => r.id)
  eq(await aside(), [])
  await listed(tool, file(faster('4C', 0, 4), by('Vvauted')))
  eq(await aside(), [two.id])
  await db.query('update atelier_next.state set rev=rev+1')
  eq([(await row(two.id)).stage, (await row(same.id)).stage], ['withdrawn', 'listed'])

  /* ---------- the administrators ---------- */
  await people(db, ['keep', 'Admin'], true)
  const at = async () => (await ok<AdminPage>(ask(Admin, 'admin.json'))).all!.accounts.find((a) => a.proxy)!
  const shown = await at()
  eq([shown.name, shown.listed, shown.sent, shown.password, shown.discord], ['代交-Proxy', 0, 3, false, false]) // prettier-ignore
  const change = async (action: string) =>
    ask(Admin, 'admin/' + shown.id, { action, reason: '试一下停用', confirm: true, rev: (await at()).rev })
  await no(change('admin'), 403)
  await ok(change('suspend'))
  await no(send(tool, 'submissions', lead(by('exgota'))), 403)
  await ok(change('resume'))
  await people(db, ['unkeep', 'Admin'], true)

  /* ---------- they come themselves ---------- */
  const newcomer = await person({ name: 'tas_new' })
  for (const name of ['exgota', 'EXGOTA', 'ехgota']) await no(send(newcomer, 'me', { name }), 409)
  await people(db, ['sign', 'exgota', 'tas_new'], true)
  await none('exgota')
  const now = await page('tas_new')
  eq([now.no_account, now.entries.toSorted()], [undefined, [one.id, same.id].sort()])
  eq((await index()).entries.find((e) => e.id === one.id)?.person, 'tas_new')
  await ok(send(newcomer, 'me', { name: 'exgota' }))
  eq((await page('exgota')).entries.length, 2)
  // It goes on, and what they send in themselves is with it.
  const more = await listed(tool, file(faster('5C'), by('exgota')))
  const self = await listed(newcomer, lead())
  eq((await page('exgota')).entries.toSorted(), [one.id, same.id, more.id, self.id].sort())
  eq((await page('Cy')).entries, [old.id])

  await people(db, ['unsign', 'exgota'], true)
  assert.match(await tell(true, 'off'), /没有能用的/)
  eq((await send(tool, 'submissions.json')).status, 401)
})

test('the page about somebody', async () => {
  await clean()
  const page = (name: string) => get<PersonPage>(`people/${encodeURIComponent(name)}.json`)
  const none = async (name: string) =>
    eq((await app.request(`/api/next/people/${encodeURIComponent(name)}.json`)).status, 404, name)
  const empty = { saved: 0, adopted: 0, done: 0, waiting: 0, leads: 0, leads_done: 0 }
  const tell = (...what: string[]) => people(db, what, true)
  const who = await person({ name: '阿达' })
  for (const name of ['阿达', 'Kai', 'nobody', 'Player A']) await none(name)
  eq((await index()).people, {})

  // The name in our own list, and the account.
  await assert.rejects(tell('sign', 'Player A', '没有'), /没有叫“没有”的账号/)
  await assert.rejects(tell('sign', 'Player A with Model X', '阿达'), /只写 with 前面的名字/)
  await assert.rejects(tell('sign', 'KАI', '阿达'), /和另一个账号“Kai”一样/)
  await assert.rejects(tell('what'), /要写成：people/)
  const before = await people(db, ['sign', 'Player A', '阿达'], false)
  assert.ok(
    before.includes('署名：还没填') && before.some((s) => /Player A（3 条）/.test(s)),
    before.join('\n'),
  )
  await none('阿达')
  const said = await tell('sign', 'Player A', '阿达')
  assert.ok(said.includes('署名：Player A 是账号 阿达'))
  assert.ok(!said.join().includes(who.id) && !before.join().includes(who.id), 'no account number')
  const theirs = await page('阿达')
  const ids = theirs.entries
  eq(
    { ...theirs, entries: ids.length },
    { ...empty, name: '阿达', saved: 3, adopted: 3, done: 2, leads: 1, entries: 3 },
  )
  const all = await index()
  eq(all.people, { 'Player A': '阿达' })
  eq(ids.toSorted(), all.entries.map((e) => e.id).toSorted())

  // Nobody else can take that name now.
  await tell('sign', 'Lola', '阿达')
  for (const name of ['Lola', 'lola', 'IoIa', 'Lоlа']) await no(send(Kai, 'me', { name }), 409)
  await tell('unsign', 'Lola')

  // A visitor may write any name there. It is theirs all the same.
  const own = await listed(Kai, file(faster('3B'), { by: 'Player A with Model X' }))
  const idea = await listed(Kai, lead())
  const waits = await give(Kai, lead())
  eq(await page('kAI'), { ...empty, name: 'Kai', waiting: 1, leads: 1, entries: (await page('Kai')).entries })
  eq((await page('Kai')).entries.toSorted(), [own.id, idea.id].sort())
  eq((await page('阿达')).entries.length, 3)
  eq((await index()).entries.find((e) => e.id === own.id)?.person, 'Kai')
  assert.ok(!JSON.stringify([await index(), await page('Kai')]).includes(waits.id))
  // The list of accounts says as many, and how many of them the account sent in itself. What waits is in no list.
  await tell('keep', 'Admin')
  const counted = async (name: string) => {
    const { all } = await ok<AdminPage>(ask(Admin, 'admin.json'))
    const { listed, sent } = all!.accounts.find((a) => a.name === name)!
    return [listed, sent]
  }
  eq([await counted('阿达'), await counted('Kai'), await counted('Mira')], [[3, 0], [2, 2], [0, 0]]) // prettier-ignore
  const both = await listed(who, lead())
  eq([await counted('阿达'), (await page('阿达')).entries.length], [[4, 1], 4])
  await withdraw(who, await now(both.id))
  eq(await counted('阿达'), [3, 0])
  await tell('unkeep', 'Admin')
  await withdraw(Kai, await now(own.id))
  eq((await page('Kai')).entries, [idea.id])

  // Another name leads to the same page, and the one before to nobody.
  await ok(send(who, 'me', { name: '新的阿达' }))
  await none('阿达')
  eq((await page('新的阿达')).saved, 3)
  eq((await index()).people, { 'Player A': '新的阿达' })
  // With the switch off there are no accounts to speak of.
  await turn('off')
  await none('新的阿达')
  eq((await index()).people, {})
  await turn('open')
  await tell('unsign', 'player a')
  await none('新的阿达')

  // Those nobody can change from a page. The account has to be an administrator already.
  await assert.rejects(tell('keep', 'Kai'), /还不是管理员/)
  assert.ok((await tell('keep', 'Admin')).includes('站长：Admin'))
  eq(((await me(Admin)) as { keeper?: boolean }).keeper, true)
  assert.ok((await tell('unkeep', 'Admin')).some((s) => /^站长：还没有/.test(s)))
})

test('nothing secret is written to the log', async (t) => {
  await clean()
  const said: string[] = []
  for (const way of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table'] as const)
    t.mock.method(console, way, (...all: unknown[]) => {
      said.push(all.map((x) => inspect(x, { depth: 9, showHidden: true })).join(' '))
    })
  const secrets = new Set(['zqdiscord-secret', 'zqbearer', 'zqcode', 'zqwrong-password'])
  for (const [on, origin] of [
    [app, ORIGIN],
    [site, SITE],
  ] as const) {
    await db.query('delete from atelier.quotas')
    const post = async (path: string, body: object | string, cookie = '', headers = {}) => {
      const res = await on.request(origin + path, {
        method: 'POST',
        headers: { ...JSONS, origin, cookie, ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      })
      const answer = (await res.json().catch(() => ({}))) as { recovery_code?: string; secret?: string }
      for (const c of res.headers.getSetCookie()) secrets.add(c.split(/[=;]/)[1])
      for (const x of [answer.recovery_code, answer.secret]) if (x) secrets.add(x)
      const [cookie_now = ''] = res.headers.getSetCookie()
      return { status: res.status, answer, cookie: cookie_now.split(';')[0] }
    }
    const word = '/api/auth/password'
    const username = 'zqlogin' + (on === app ? 1 : 2)
    const [one, two, three] = [1, 2, 3].map((n) => `zqpassword-${n}-${username}`)
    for (const p of [one, two, three]) secrets.add(p)
    eq((await post(word, { mode: 'register', username, password: one })).status, 200)
    await post(word, { mode: 'login', username, password: 'zqwrong-password' })
    await post(word, `{"mode":"login","username":"${username}","password":"${one}`)
    await post(word, { mode: 'login', username, password: one, more: one })
    const login = await post(word, { mode: 'login', username, password: one })
    const other = await post(word, { mode: 'change', current_password: one, password: two }, login.cookie)
    eq(other.status, 200)
    const recover = { mode: 'recover', username, password: three }
    await post(word, { ...recover, recovery_code: 'zqwrong-password' })
    const { status, cookie } = await post(word, { ...recover, recovery_code: other.answer.recovery_code })
    eq(status, 200)
    const tool = await post('/api/next/tokens', { name: 'Tool', days: 30 }, cookie)
    eq(tool.status, 201)
    const bearer = { authorization: 'Bearer ' + tool.answer.secret }
    for (const form of [lead(), file(official('3C')), file(holding('***')), '{"text":', lead({ how: '' })]) {
      await post('/api/next/submissions', form, cookie)
      await post('/api/next/submissions', form, '', bearer)
    }
    await post('/api/next/me', { name: 'Named-' + username }, cookie)
    // The database fails in the middle.
    await db.query(`alter table atelier_desk.submissions add constraint broken check(kind='tas') not valid;
      alter table atelier.accounts add constraint broken check(d->>'name'<>'Broken') not valid`)
    const mark = said.length
    eq((await post('/api/next/submissions', lead(), cookie)).status, 503)
    eq((await post('/api/next/me', { name: 'Broken' }, cookie)).status, 503)
    if (on === app) assert.ok(said.length > mark, 'these are written down for a developer')
    await db.query(`alter table atelier_desk.submissions drop constraint broken;
      alter table atelier.accounts drop constraint broken`)
    await post('/api/auth/logout', {}, cookie)
  }
  for (const fail of [undefined, () => new Response('zqbearer', { status: 500 })]) {
    discord(t, '20002', fail)
    for (const path of ['/api/next/login?to=submit', '/api/auth/login']) {
      const start = await leave(path)
      for (const c of start.jar.kept.values()) secrets.add(c.value)
      await arrive(start)
      for (const c of start.jar.kept.values()) secrets.add(c.value)
    }
  }
  secrets.delete('')
  secrets.delete('1') // whether anybody is signed in, for the page
  assert.ok(secrets.size > 20)
  const all = said.join('\n')
  for (const secret of secrets) {
    assert.ok(secret.length > 5, secret)
    const at = all.indexOf(secret)
    assert.ok(at < 0, `a secret is in the log: ${all.slice(Math.max(0, at - 200), at + 60)}`)
  }
})

/* ========== the end ========== */
test('the official repository does not answer', async () => {
  await clean()
  repo.down = true
  try {
    await no(send(Kai, 'submissions', file(faster('3C'))), 502)
    await give(Kai, lead())
  } finally {
    repo.down = false
  }
  eq(await count(), 1)
  await give(Kai, file(faster('3C')))
})

test('one connection to the database is enough', async () => {
  await clean()
  // As in public, where the pool has one: whoever asks for a second while holding it waits for nothing.
  process.env.VERCEL = '1'
  const single = new DB(pool(env.url))
  try {
    const small = makeApp(single, SITE, undefined, repo.fetch)
    const there = (who: Who, path: string, body?: unknown, method?: string) =>
      send(who, path, body, method, {
        site: small,
        headers: { 'x-vercel-forwarded-for': '192.0.2.1', origin: SITE },
      })
    const who = await person()
    const tool = await helper(who)
    for (const form of [file(faster('3B')), lead()]) {
      const one = await ok<One>(there(who, 'submissions', form), 201)
      const { rev } = await ok<One>(there(who, 'submissions/' + one.id, { ...form, rev: one.rev }, 'PUT'))
      await ok(there(Admin, `submissions/${one.id}.json`))
      await ok(there(Admin, `submissions/${one.id}/decision`, { rev, accept: true }))
      eq(await shows(one.id), true)
      for (const path of ['index.json', 'updates.json', 'chapters/3b.json', one.id + '.json'])
        await ok(small.request('/api/next/' + path))
      await ok(there(who, `submissions/${one.id}/withdraw`, { rev: (await now(one.id)).rev }))
    }
    await no(there(who, 'submissions', file(official('3B'))))
    await ok(there(who, 'me', { name: 'Single' }))
    const at_once = [
      ...[there(who, 'submissions', lead()), there(tool, 'submissions', lead()), there(who, 'me.json')],
      ...[there(who, 'submissions.json'), there(Admin, 'review.json'), small.request('/api/next/index.json')],
    ]
    eq(
      (await Promise.all(at_once)).map((r) => r.status),
      [201, 201, 200, 200, 200, 200],
    )
  } finally {
    delete process.env.VERCEL
    await single.pool.end()
  }
})

test('every refusal says what is wrong, in a sentence', () => eq([...silent].sort(), []))

test('answers for one person are not kept and not open to other sites', () => {
  eq([...loose].sort(), [])
  // All of these came up.
  for (const status of [200, 201, 302, 401, 403, 404, 409, 429]) assert.ok(statuses.has(status), `${status}`)
})

test('a long chapter is compared in time, whatever is in it', async () => {
  await clean()
  const quick = async (what: string, form: object, most = 1000) => {
    await calm()
    const start = performance.now()
    const res = await send(Kai, 'submissions', form)
    const time = performance.now() - start
    assert.ok(res.status < 500, `${what}: ${res.status}`)
    assert.ok(time < most, `${what}: ${Math.round(time)} ms`)
    return res
  }
  const good = long({ 0: 1 })
  const one = await ok<One>(await quick('one line', file(good)), 201)
  eq((await sent(Kai, one.id)).rooms, ['l-0'])
  const lines = split(good)
  const more = (l: string) => lines.flatMap((x, i) => (i < 780 ? [x, l] : [x])).join('\n')
  await quick('780 empty lines', file(more('')))
  await quick('780 lines like many others', file(more('   1')))
  const over = lines.flatMap((l) => (l[0] === '#' ? [l, ...Array(50).fill('   1')] : []))
  await quick('one line over and over', file([...over, lines.at(-2)!, ''].join('\n')), 2000)
  // Few lines, hundreds of millions of frames.
  await quick('frames', file(holding('Repeat 45', ...Array(780).fill('9999,R'), 'EndRepeat')))
})

test('the tables go while the site runs, and the site stays', async () => {
  await clean('off')
  const before = await look()
  await turn('open')
  const one = await listed(Kai, file(faster('3B')))
  eq(await shows(one.id), true)
  await db.query('drop schema atelier_desk cascade')
  mode = 'off'
  for (const s of [app, other]) {
    eq(differ(before, await look(s)), [])
    for (const [method, path, body] of PRIVATE(one.id, one.rev))
      eq((await send(Admin, path, body, method, { site: s })).status, 404, path)
  }
  eq((await signIn('Kai')).name, 'Kai')
  await db.query(TABLES)
  eq(differ(before, await look()), [])
})
