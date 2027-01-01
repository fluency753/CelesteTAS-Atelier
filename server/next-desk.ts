// Sending things in, and looking at what was sent: whatever on the new site depends on who is asking.
// Only this file reads atelier_desk.submissions. The public pages read the view atelier_desk.listed, which
// has nothing in it that a reviewer or the simulator (see next-verdict.ts) did not let in, and the two
// questions below. As long as the switch is off none of these addresses exist.
import { randomInt } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Context, Hono } from 'hono'
import type { PoolClient } from 'pg'
import { SENDABLE, baseline } from '../next/baselines.js'
import { OPENING, flat, rooms, split } from '../next/core.js'
import {
  HIDDEN,
  LIMITS,
  WHOLE_RUN,
  movedTo,
  replacedBy,
  restoredIn,
  retimedOf,
  simulatedOf,
  type Ask,
  type Event,
  type Kind,
  type Me,
  type Mine,
  type Mode,
  type Review,
  type Sent,
  type SentPage,
  type Stage,
} from '../next/desk.js'
import {
  CLAIMED,
  SIGNER,
  accountById,
  isAdmin,
  isKeeper,
  maySend,
  nameTaken,
  save,
  signer,
  type Account,
  type Actor,
  type Person,
} from './accounts.js'
import { Problem, check, hash } from './core.js'
import { isFresh } from './login.js'
import { already, fromFile, fromLead, instead, type Known, type Made } from './next-check.js'
import {
  A_DAY,
  DRAWING,
  LOST,
  PATIENCE,
  bottom,
  judged,
  put,
  route,
  type Cloud,
  type Later,
  type Outcome,
  type Player,
} from './next-cloud.js'
import { IS_DRAWN, canDraw, drawing, undraw } from './next-drawn.js'
import { visitor, type Brief, type Detail } from './next-data.js'
import { moment, type Fetch } from './next-official.js'
import type { Score } from './next-people.js'
import { alike, fits } from './names.js'
import { asSent, tried } from './next-verdict.js'
import { isEnglish, told } from './next-words.js'
import { requestBody, source, whoIs } from './session.js'
import type { DB } from './store.js'

/* ---------- what else the public pages may know ---------- */
const last = (...what: Event['what'][]) => `(select e from jsonb_array_elements(log) with ordinality l(e,n)
  where e->>'what' in (${what.map((w) => `'${w}'`).join()}) order by n desc limit 1)`
/** Whether it was the simulator that let in a file of the list. */
export const SIMULATED = `select ${last('listed')} ? 'sim' as yes from atelier_desk.submissions
  where stage='listed' and id=$1`
/** Entries that gave way to a better one of the same person or count for another file now, and to which: old addresses
 *  lead there. */
export const MOVED = `select id,${last('replaced', 'back', 'moved')}->>'to' as "to" from atelier_desk.submissions
  where stage='withdrawn' and (log @> '[{"what":"replaced"}]' or log @> '[{"what":"moved"}]')`
/** One that counts for another file now. All that it is still there for is the file as it was sent. */
export const MOVED_ON = "(stage='withdrawn' and log->-1->>'what'='moved')"
/** The record without anything that was said about a file. */
export const BLANK = `(select jsonb_agg(e-'reason'-'sim'-'unsure'-'time' order by n)
    from jsonb_array_elements(log) with ordinality l(e,n))`
/** Whoever takes it back takes back that file as well, and what was said about it. */
const FORGET = `update atelier_desk.submissions set rev=rev+1,sha=null,body=null,
    d=jsonb_build_object('entry',jsonb_build_object('rooms',d->'entry'->'rooms','frames',d->'entry'->'frames')),
    log=${BLANK}
  where ${MOVED_ON} and log->-1->>'to'=$1`
/** The number of something: which file, the first room, and what tells it from others there. */
export const numberOf = (chapter: string, room: string, mark: string) => {
  const slug = (room || OPENING)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return [chapter.toLowerCase(), slug.slice(0, 30), mark].filter(Boolean).join('-')
}
/** Whose the entries are that were ever in the list: the public name of the account today, also when the one
 *  they were sent with was joined to it. What was sent in for somebody is theirs: `person` is the name in the credit then,
 *  or that of their account once they have one, and it is `open` as long as they have none. */
export const SENDERS = `select s.id,a.d->>'proxy'='true' as proxy,a.d->>'proxy'='true' and p.d is null as open,
    case when a.d->>'proxy'='true' then coalesce(p.d->>'name',nullif(${SIGNER},'')) else a.d->>'name' end as person
  from atelier_desk.submissions s
  join atelier.accounts a on a.id=coalesce((select e.d->>'owner' from atelier.events e
    where e.d->>'action'='merge_login' and e.d->>'target'=s.owner limit 1),s.owner)
  left join atelier.accounts p on p.id=${CLAIMED} and p.d->>'retired' is null
  where a.d->>'retired' is null and (s.stage='listed' or s.log @> '[{"what":"listed"}]')`
/** Those that gave way to one that leaves the list come back. Values: that one, and the event. */
export const COME_BACK = `update atelier_desk.submissions set stage='listed',rev=rev+1,log=log||$2::jsonb,
    listed=(log->-1->>'listed')::timestamptz,played=(log->-1->>'played')::boolean
  where stage='withdrawn' and log->-1->>'what'='replaced' and log->-1->>'to'=$1`

const creditOf = (s: string) => `lower(${SIGNER.replace('s.d', s + '.d')})`
/** One of the same person that saves more in the same place takes the place of the other: every spot the older
 *  one changes is changed by the better one too, on rooms that were the same. One that ran in the real game stays
 *  until the better one did, and one that is in our file until the better one is: the sync looks for it. For one that
 *  was made on our file the rooms are those in there. */
export const ASIDE = `select distinct on (a.id) a.id,a.rev,a.played,a.listed,b.id as "to",b.rev as "toRev"
  from atelier_desk.submissions a join atelier_desk.submissions b
    on b.owner=a.owner and b.chapter=a.chapter and b.id<>a.id and b.stage='listed' and b.kind='tas'
  where a.stage='listed' and a.kind='tas' and (b.played or not a.played)
    and (${creditOf('a')}=${creditOf('b')} or not exists(
      select from atelier.accounts o where o.id=a.owner and o.d->>'proxy'='true'))
    and (b.d->'entry'->>'frames')::int>(a.d->'entry'->>'frames')::int
    and b.d#>>'{entry,into,sha}' is not distinct from a.d#>>'{entry,into,sha}'
    and coalesce(b.d#>'{entry,on,keys}',b.d->'entry'->'before')
      @>coalesce(a.d#>'{entry,on,keys}',a.d->'entry'->'before')
    and not exists(select from jsonb_array_elements(a.d->'entry'->'blocks') x where not exists(
      select from jsonb_array_elements(b.d->'entry'->'blocks') y
      where y->>'room'=x->>'room' and y->>'file'=x->>'file'
        and (x->>'from')::int-(a.d#>>array['entry','places',x->>'room','1'])::int
          <=(y->>'to')::int-(b.d#>>array['entry','places',y->>'room','1'])::int
        and (y->>'from')::int-(b.d#>>array['entry','places',y->>'room','1'])::int
          <=(x->>'to')::int-(a.d#>>array['entry','places',x->>'room','1'])::int))
    and not exists(select from atelier_next.chapters c,jsonb_array_elements(c.d->'ours') o
      where c.id=a.chapter and (o->'sent' ? a.id) and not (o->'sent' ? b.id))
  order by a.id,(b.d->'entry'->>'frames')::int desc,b.id`
/** Puts them aside, and says which. Only while nobody else decides on anything. */
export async function putAside(sql: Pick<PoolClient, 'query'>, at: string) {
  type Gone = { id: string; to: string; listed: Date; played: boolean }
  const rows = (await sql.query(ASIDE)).rows as (Gone & { rev: number; toRev: number })[]
  const gone: Gone[] = []
  // Either file can change after the selection. Both stay as they are from here until this is written down, and they
  // are locked in the order in which `played` does it, or the two would wait for each other.
  const ids = [...new Set(rows.flatMap((r) => [r.id, r.to]))]
  const still = await sql.query(
    "select id,rev from atelier_desk.submissions where id=any($1) and stage='listed' order by id for update",
    [ids],
  )
  const now = new Map((still.rows as { id: string; rev: number }[]).map((r) => [r.id, r.rev]))
  for (const { id, to, listed, played, rev, toRev } of rows) {
    if (now.get(id) !== rev || now.get(to) !== toRev) continue
    const { rowCount } = await sql.query(
      `update atelier_desk.submissions set stage='withdrawn',listed=null,played=false,rev=rev+1,log=log||$2::jsonb
       where id=$1 and rev=$3 and stage='listed'`,
      [id, JSON.stringify({ at, what: 'replaced', to, listed, played }), rev],
    )
    if (rowCount) gone.push({ id, to, listed, played })
  }
  return gone
}

/** What is kept about one submission besides its columns. After it was withdrawn only `entry` with the
 *  rooms and the frames is left. */
type Kept = {
  entry: Brief & Detail
  sender: string
  agent?: string
  video?: string
  comments?: [line: number, text: string][]
  bytes?: number
  lines?: number
}
type Row = {
  id: string
  owner: string
  agent: string | null
  kind: Kind
  stage: Stage
  played: boolean
  chapter: string
  rev: number
  sent: Date
  listed: Date | null
  d: Kept
  /** The public name of the account today. */
  person: string | null
  /** `by`: the account. Nobody else is told which. */
  log: (Event & { by?: string })[]
  sha: string | null
  body: Buffer | null
}
/** What the public side of the new site lends to this one. */
export type Site = {
  mode: () => Promise<Mode>
  known: () => Promise<Omit<Known, 'github'>>
  /** The page of an entry, as visitors see it or would see it. */
  page: (e: Brief & Detail, uploaded: string) => Promise<NonNullable<SentPage['entry']>>
  /** By public name: what their page counts and lists. Whoever has nothing there at all is not in it. */
  people: () => Promise<Map<string, Score>>
}
const COLUMNS = `id,owner,agent,kind,stage,played,chapter,rev,sent,listed,d,log,sha,
  (select a.d->>'name' from atelier.accounts a where a.id=owner) as person`
const DAY = 86400
/** Bytes all submissions may take, and how many may wait: of one account, and altogether. */
const ROOM = 60e6
const WAITING = { own: 60, all: 500 }

/* ---------- what is written into the form ---------- */
export const bad = (field: string, say: string): never => {
  throw new Problem('BAD_FIELD', 422, { field, say })
}
export function words(value: unknown, field: string, name: string, [min, max]: readonly [number, number]) {
  if (typeof value !== 'string') return bad(field, `${name}没写。`)
  const text = value.replace(/\r\n?/g, '\n')
  if (HIDDEN.test(text)) bad(field, `${name}里有看不见的字符，重新打一遍。`)
  const line = text.replace(/\s+/g, ' ').trim()
  const n = [...line].length
  if (!n) bad(field, `${name}没写。`)
  if (n < min) bad(field, `${name}太短了，至少 ${min} 个字。`)
  if (n > max) bad(field, `${name}最多 ${max} 个字，现在有 ${n} 个。`)
  return line
}
const empty = (value: unknown) => value === undefined || value === null || value === ''
function address(value: unknown) {
  if (empty(value)) return undefined
  const text = words(value, 'video', '录像链接', [1, LIMITS.video])
  const url = URL.canParse(text) ? new URL(text) : undefined
  const fine =
    url && /^https?:$/.test(url.protocol) && !url.username && !url.password && url.hostname.includes('.')
  return fine && url.href.length <= LIMITS.video
    ? url.href
    : bad('video', '录像链接要是 http 或 https 开头的网址。')
}
const FIELDS = {
  tas: ['kind', 'text', 'name', 'chapter', 'how', 'how_en', 'by', 'video', 'rev'],
  lead: [
    ...['kind', 'chapter', 'rooms', 'how', 'how_en', 'by', 'gap', 'gap_en', 'frames', 'tried', 'tried_en'],
    ...['text', 'rev'],
  ],
}
/** What is said in Chinese and in English. The English stands in a field with _en behind the name. */
const SAID = { how: '怎么省的', gap: '还差多少', tried: '试过什么' }
type Said = keyof typeof SAID
const side = (field: Said, english: boolean) =>
  english ? `英文的“${SAID[field]}”（${field}_en）` : `中文的“${SAID[field]}”（${field}）`
const there = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(there) : typeof value === 'string' ? !!value.trim() : !empty(value)
/** Whether both are there, each in its own language. All that is missing is told at once: a program would come back
 *  for each. How good a translation is nobody looks at. */
function inBoth(body: any, fields: Said[]) {
  const gone = fields.flatMap((f) => {
    const chinese = there(body[f])
    return chinese === there(body[`${f}_en`]) ? [] : [{ at: chinese ? `${f}_en` : f, name: side(f, chinese) }]
  })
  if (gone.length)
    bad(
      gone[0].at,
      `中英两种都要写，还缺${gone.map((g) => g.name).join('、')}。不会写的话，用翻译工具或者让 AI 翻一下，补上再交。`,
    )
  for (const f of fields) {
    const [chinese, english] = [body[f], body[`${f}_en`]].map((value) =>
      [value]
        .flat()
        .filter((x) => typeof x === 'string')
        .join('\n'),
    )
    // 0.3 px is the same in both.
    if (chinese && !/[\u4e00-\u9fff]/.test(chinese) && (f === 'how' || /\p{L}{3}/u.test(chinese)))
      bad(f, `${side(f, false)}里没有汉字。中文写在 ${f}，英文写在 ${f}_en。`)
    if (english && !isEnglish(english))
      bad(`${f}_en`, `${side(f, true)}大半是汉字。中文写在 ${f}，英文写在 ${f}_en。`)
  }
}
/** Without the mark that some programs begin a file with. */
const bare = (text: string) => text.replace(/^\uFEFF/, '')
function readForm(body: any) {
  const kind: Kind = body?.kind
  if (kind !== 'tas' && kind !== 'lead') return bad('kind', '没写交的是文件还是线索。')
  const odd = Object.keys(body).find((k) => !FIELDS[kind].includes(k))
  if (odd) bad(odd.slice(0, 40), '这份表单里有认不得的一栏。')
  // From the top of the form to its end: the first thing that is wrong is the one that is told.
  const { chapter } = body
  if (!empty(chapter) && !SENDABLE.includes(chapter))
    bad('chapter', baseline(String(chapter)) ? WHOLE_RUN : '官方仓库里没有这一份。')
  if (kind === 'lead') {
    const { rooms: r } = body
    if (empty(chapter)) bad('chapter', '没选是哪一份。')
    if (!Array.isArray(r) || !r.length || r.length > 4 || !r.every((x) => x && typeof x === 'string'))
      bad('rooms', '没选是哪间房，最多写四间。')
  }
  inBoth(body, kind === 'lead' ? ['how', 'gap', 'tried'] : ['how'])
  const [how, how_en] = (['how', 'how_en'] as const).map((f) => {
    const name = f === 'how' ? SAID.how : side('how', true)
    return words(body[f], f, name, LIMITS[f]).replace(/[\s。．.；;，,、]+$/, '') || bad(f, `${name}没写。`)
  })
  const shared = { how, how_en, by: words(body.by, 'by', '归属', LIMITS.by) }
  if (kind === 'tas') {
    if (typeof body.text !== 'string' || !body.text.trim()) bad('text', '没有文件。')
    const name = typeof body.name === 'string' ? body.name.slice(0, 100) : ''
    const of = { name, chapter: empty(chapter) ? undefined : (chapter as string) }
    return { kind, ...shared, text: bare(body.text), of, video: address(body.video) }
  }
  const { rooms, frames, text } = body
  if (!empty(frames) && !(Number.isInteger(frames) && frames > 0 && frames <= LIMITS.frames))
    bad('frames', `可能省几帧要写 1 到 ${LIMITS.frames} 的整数，不知道就空着。`)
  const lines = (f: 'tried' | 'tried_en') => {
    const [many, long] = LIMITS[f]
    const name = f === 'tried' ? SAID.tried : side('tried', true)
    const list: unknown[] = body[f] ?? []
    if (!Array.isArray(list) || list.length > many) bad(f, `${name}最多写 ${many} 行。`)
    return list.filter((t) => !empty(t)).map((t) => words(t, f, name, [1, long]))
  }
  const [tried, tried_en] = [lines('tried'), lines('tried_en')]
  if (tried.length !== tried_en.length)
    bad('tried_en', `试过什么，中文 ${tried.length} 行，英文 ${tried_en.length} 行，要一行对一行。`)
  const gap = (f: 'gap' | 'gap_en') =>
    empty(body[f])
      ? undefined
      : words(body[f], f, f === 'gap' ? SAID.gap : side('gap', true), [1, LIMITS[f]]).replace(/[。.]+$/, '')
  if (!empty(text) && (typeof text !== 'string' || !text.trim())) bad('text', '没有文件。')
  return {
    kind,
    ...shared,
    chapter: chapter as string,
    rooms: [...new Set(rooms as string[])],
    frames: empty(frames) ? 0 : (frames as number),
    ...{ gap: gap('gap'), gap_en: gap('gap_en') },
    ...{ tried, tried_en: tried_en.length ? tried_en : undefined },
    text: empty(text) ? undefined : bare(text as string),
  }
}

/* ---------- who may do what ---------- */
/** A program sees and changes only what it sent itself. */
const own = (r: Pick<Row, 'owner' | 'agent'>, a: Person) =>
  a.ids.includes(r.owner) && (!a.agent || r.agent === a.agent.id)
/** Reviewers are the administrators, and only when they sit at a browser: a program never decides. */
export const reviewer = isAdmin
const MADE_UP = /^tas_[\w-]{12}$/
/** The first way in is `provider`. For an account that began with a password that is the user name. */
export const withDiscord = (user: Account) =>
  !!user.discord_provider || (!!user.provider && user.provider !== user.credentials?.login)

export function deskRoutes(
  app: Hono,
  db: DB,
  origin: string,
  github: Fetch,
  site: Site,
  /** On the computer of a developer: accounts to try. */
  tryOut?: string[],
  /** Where files are played at once. */
  cloud?: Cloud,
  later: Later = (work) => void work(),
) {
  const rows = async <T>(sql: string, values: unknown[] = [], on: Pick<PoolClient, 'query'> = db.pool) =>
    (await on.query(sql, values)).rows as T[]
  const tx = <T>(f: (sql: PoolClient) => Promise<T>) => db.work(f)
  /** Something visitors see has changed: answers kept under the last number are out of date. */
  const changed = (sql: PoolClient) => sql.query('update atelier_next.state set rev=rev+1')

  const who = (c: Context) =>
    whoIs(db.pool, c).catch((e) => {
      const say = '令牌不对，或者已经作废了。'
      throw e instanceof Problem ? new Problem(e.code, e.status, { say, ...e.details }) : e
    })
  async function form(c: Context, max: number) {
    const say = '发来的不是一份 JSON，或者里面缺东西。'
    const body = await requestBody(c, max).catch((e) => {
      if (!(e instanceof Problem)) throw e
      throw new Problem(e.code, e.status, {
        ...e.details,
        say: e.status === 413 ? '发来的东西太大了。' : say,
      })
    })
    check(body && typeof body === 'object' && !Array.isArray(body), 'INVALID_INPUT', 422, { say })
    return body
  }
  const missing = (): never => {
    throw new Problem('NOT_FOUND', 404, { say: '没有这一条，可能已经撤了。' })
  }
  async function person(c: Context) {
    const a = await who(c)
    check(a, 'AUTH_REQUIRED', 401, { say: '要先登录。' })
    await db.quota(a.user.id, 'desk-read', 240)
    return a
  }
  /** Somebody who may change something. A browser says which page the request comes from. */
  async function writer(c: Context) {
    const a = await who(c)
    check(a, 'AUTH_REQUIRED', 401, { say: '登录以后才能交。' })
    check(a.agent || c.req.header('origin') === origin, 'SCOPE_DENIED', 403, { say: '要在本站的页面上做。' })
    check(!a.user.suspended, 'SUSPENDED', 403, { say: '这个账号停用了，不能交，也不能改。' })
    check(maySend(a), 'SCOPE_DENIED', 403, { say: '这个令牌没有“提交改法”的权限。' })
    return a
  }
  /** For an address that is only there while the switch is not off. */
  const on = (f: (c: Context) => Promise<Response>) => async (c: Context) => {
    if ((await site.mode()) === 'off') return c.notFound()
    c.header('Access-Control-Allow-Origin', undefined) // for the eyes of one person
    return f(c)
  }

  /* ---------- the account ---------- */
  async function me(a?: Person): Promise<Me> {
    if (!a)
      return {
        signed_in: false,
        discord: !!process.env.DISCORD_CLIENT_ID && !tryOut,
        ...(tryOut && { try: await toTry(tryOut) }),
      }
    const boss = reviewer(a)
    const [n] = await rows<{ returned: number; waiting: number }>(
      `select count(*) filter(where owner=any($1) and stage='returned')::int as returned,
         count(*) filter(where owner<>all($1) and stage='waiting')::int as waiting from atelier_desk.submissions`,
      [a.ids],
    )
    const [asks, keeper] = boss
      ? await Promise.all([
          rows<{ n: number }>(
            "select count(*)::int as n from atelier_desk.asks where stage='waiting' and account<>all($1)",
            [a.ids],
          ),
          isKeeper(db.pool, a.user.id),
        ])
      : []
    const [ask] = boss
      ? []
      : await rows<{ stage: Ask['stage']; why: string; asked: Date; answer: string | null }>(
          'select stage,why,asked,answer from atelier_desk.asks where account=$1 order by asked desc limit 1',
          [a.user.id],
        )
    return {
      signed_in: true,
      name: a.user.name,
      named: !MADE_UP.test(a.user.name),
      reviewer: boss,
      password: !!a.user.credentials,
      discord: withDiscord(a.user),
      fresh: isFresh(a.token),
      suspended: !!a.user.suspended,
      returned: n.returned,
      ...(boss && { waiting: n.waiting, asks: asks![0].n, ...(keeper && { keeper }) }),
      ...(ask && {
        ask: { stage: ask.stage, why: ask.why, at: time(ask.asked), answer: ask.answer ?? undefined },
      }),
    }
  }
  const toTry = async (ids: string[]) =>
    (
      await rows<{ id: string; role: string }>(
        "select id,d->>'role' as role from atelier.accounts where id=any($1) order by array_position($1,id)",
        [ids],
      )
    ).map(({ id, role }) => ({ id, is: role === 'admin' ? ('reviewer' as const) : ('user' as const) }))

  app.get(
    '/api/next/me.json',
    on(async (c) => c.json(await me(await who(c)))),
  )
  app.post(
    '/api/next/me',
    on(async (c) => {
      const a = await writer(c)
      check(!a.agent, 'SCOPE_DENIED', 403, { say: '名字要自己在网页上改，令牌改不了。' })
      const body = await form(c, 1024)
      const name = typeof body.name === 'string' ? body.name.trim().normalize('NFKC') : ''
      const [min, max] = LIMITS.name
      if (!fits(name, LIMITS.name)) bad('name', `名字要 ${min} 到 ${max} 个字，只能用文字、数字、_ 和 -。`)
      await db.quota(a.user.id, 'desk-name', 10, DAY)
      await tx(async (sql) => {
        const say = '这个名字有人用了，或者太像别人的名字，换一个。'
        const user = await accountById(sql, a.user.id, true)
        const taken = await nameTaken(sql, name, a.user.id)
        check(user && !taken, 'NAME_TAKEN', 409, { field: 'name', say })
        await save(sql, 'accounts', { ...user, name }).catch((e) => {
          throw e instanceof Problem ? new Problem(e.code, e.status, { field: 'name', say }) : e
        })
        await changed(sql) // it stands on pages that everybody sees
      })
      return c.json(await me(await who(c)))
    }),
  )

  /* ---------- looking ---------- */
  const time = (at: Date) => moment(at.toISOString())
  function sent(r: Row, a: Person, known?: Set<string>): Sent {
    const { entry, sender, agent } = r.d
    const back = r.stage === 'returned' ? r.log.findLast((e) => e.reason) : undefined
    const from = r.log.findLast((e) => e.from)?.from
    const right = retimedOf(r.log)
    const file = (id: string) => `${origin}/api/next/submissions/${id}/sent.tas`
    return {
      id: r.id,
      kind: r.kind,
      stage: r.stage,
      played: r.played,
      rev: r.rev,
      chapter: r.chapter,
      rooms: entry.rooms,
      frames: entry.frames,
      how: entry.how ?? '',
      how_en: entry.how_en,
      by: entry.by?.[0] ?? '',
      sender: sender ?? '',
      person: (r.person && known?.has(r.person) && r.person) || undefined,
      agent,
      mine: own(r, a),
      pending: (r.stage === 'waiting' && r.kind === 'tas') || undefined,
      sent: time(r.sent),
      listed: r.listed ? time(r.listed) : undefined,
      reason: back?.reason,
      simulated: r.stage === 'withdrawn' ? undefined : told(simulatedOf(r.log)),
      replaced_by: replacedBy(r.log),
      moved_from: from && { id: from.id, chapter: from.chapter, url: file(from.id) },
      retimed: right && { was: right.was, is: right.is, url: file(r.id) },
      restored: (r.stage === 'listed' && !r.played && restoredIn(r.log)) || undefined,
    }
  }
  /** Only for its owner and for reviewers. For everybody else it does not exist. */
  const visible = (r: Row | undefined, a: Person) =>
    r && (own(r, a) || (reviewer(a) && (r.stage !== 'withdrawn' || movedTo(r.log)))) ? r : missing()
  async function one(c: Context, a: Person, sql?: PoolClient) {
    const [r] = await rows<Row>(
      `select ${COLUMNS},body from atelier_desk.submissions where id=$1${sql ? ' for update' : ''}`,
      [c.req.param('id')],
      sql,
    )
    return visible(r, a)
  }
  /** Asked for by its old number, one that counts for another file now is what it became. */
  async function onward(r: Row, sql?: PoolClient) {
    const to = movedTo(r.log)
    if (!to) return r
    const q = `select ${COLUMNS},body from atelier_desk.submissions where id=$1${sql ? ' for update' : ''}`
    return (await rows<Row>(q, [to], sql))[0]
  }

  app.get(
    '/api/next/submissions.json',
    on(async (c) => {
      const a = await person(c)
      const mine = await rows<Row>(
        `select ${COLUMNS} from atelier_desk.submissions
         where owner=any($1) and ($2::text is null or agent=$2) and not ${MOVED_ON} order by sent desc,id limit 200`,
        [a.ids, a.agent?.id ?? null],
      )
      return c.json({ items: mine.map((r) => sent(r, a)) } satisfies Mine)
    }),
  )
  app.get(
    '/api/next/review.json',
    on(async (c) => {
      const a = await person(c)
      check(reviewer(a), 'SCOPE_DENIED', 403, { say: '只有管理员能看。' })
      const known = new Set((await site.people()).keys())
      const [waiting, listed] = await Promise.all([
        rows<Row>(
          `select ${COLUMNS} from atelier_desk.submissions where stage='waiting' order by sent,id limit 200`,
        ),
        rows<Row>(
          `select ${COLUMNS} from atelier_desk.submissions where stage='listed' order by listed desc,id limit 100`,
        ),
      ])
      return c.json({
        waiting: waiting.map((r) => sent(r, a, known)),
        listed: listed.map((r) => sent(r, a, known)),
      } satisfies Review)
    }),
  )
  app.get(
    '/api/next/submissions/:id{[0-9][a-z0-9-]*\\.json}',
    on(async (c) => c.json(await pageFor(c, await person(c)))),
  )
  /** Names can look alike, so a reviewer also sees which account it is. */
  async function account(id: string) {
    const [found] = await rows<{ since: string }>(
      "select d->>'time' as since from atelier.accounts where id=$1",
      [id],
    )
    return { id, since: found?.since && moment(found.since) }
  }
  async function pageFor(c: Context, a: Person): Promise<SentPage> {
    const id = c.req.param('id')!.slice(0, -5)
    const [found] = await rows<Row>(`select ${COLUMNS},body from atelier_desk.submissions where id=$1`, [id])
    const r = visible(await onward(visible(found, a)), a)
    const base = sent(r, a, new Set((await site.people()).keys()))
    const log = r.log.map(({ at, what, reason, sim, unsure, to }) => ({ at, what, reason, sim, unsure, to }))
    const may = own(r, a) && !a.user.suspended
    const other = !a.ids.includes(r.owner)
    const can = {
      edit: may && (r.stage === 'waiting' || r.stage === 'returned'),
      withdraw: may && (r.stage !== 'withdrawn' || !!base.replaced_by),
      decide: reviewer(a) && other && (r.stage === 'waiting' || r.stage === 'listed'),
    }
    if (r.stage === 'withdrawn' && !base.replaced_by)
      return { ...base, entry: null, comments: [], same_room: [], also_waiting: [], log, can }
    const text = r.body ? gunzipSync(r.body).toString() : undefined
    const { entry, video, comments = [], bytes, lines } = r.d
    // Where the time is the one that the simulator took, that one played it from start to end.
    const simulated = base.simulated?.is === 'passed' && (r.stage === 'listed' || !!base.retimed)
    const page = await site.page(visitor({ ...r, simulated, sender: r.d.sender, entry }), base.sent)
    if (video) page.video = video
    if (base.pending) page.pending = true
    const url = `${origin}/api/next/submissions/${r.id}/file.tas`
    if (text !== undefined) {
      // Nobody else can fetch these keys yet, so they come along.
      const played = new Map(rooms(flat(split(text), {}, baseline(r.chapter)!.path)).map((x) => [x.id, x]))
      for (const place of page.compare)
        for (const v of place.versions)
          if (v.id === 'new' && played.has(place.room))
            Object.assign(v, { raw: played.get(place.room)!.raw, first: played.get(place.room)!.line })
      if (page.download) page.download.url = url
    }
    const known = await site.known()
    const entries = known.entries.filter((x) => x.id !== r.id)
    const near = (list: string[]) => list.some((x) => entry.rooms.includes(x))
    const others = reviewer(a)
      ? await rows<{ id: string; rooms: string[] }>(
          `select id,d->'entry'->'rooms' as rooms from atelier_desk.submissions
           where stage='waiting' and chapter=$1 and id<>$2`,
          [r.chapter, r.id],
        )
      : []
    return {
      ...base,
      entry: page,
      video,
      ...(text !== undefined && {
        text,
        file: {
          url,
          name: entry.download!.name,
          time: entry.download!.time,
          frames: entry.download!.frames,
          bytes: bytes ?? 0,
          lines: lines ?? 0,
          sha256: r.sha!,
        },
      }),
      ...{ gap: entry.gap, gap_en: entry.gap_en },
      ...{ tried: entry.tried, tried_en: entry.tried_en },
      comments,
      ...(reviewer(a) && {
        account: await account(r.owner),
        same: (entry.after && already(entry.after, r.chapter, { ...known, entries })) ?? [],
      }),
      same_room: entries.filter((x) => x.chapter === r.chapter && near(x.rooms)).map((x) => x.id),
      also_waiting: others.filter((x) => near(x.rooms)).map((x) => x.id),
      log,
      can,
    }
  }
  /** The file. `came`: as it was sent, with the time that was in it. */
  const file = (came: boolean) =>
    on(async (c) => {
      const r = await one(c, await person(c))
      if (!r.body) return missing()
      const now = gunzipSync(r.body)
      const { base, download } = r.d.entry
      const time = came ? retimedOf(r.log) : undefined
      const body = time ? asSent(now, base.timing, r.log) : now
      // The frames that it saves are in the name.
      const name = download!.name.replace(/_(\d+)f\.tas$/, (all, n: string) =>
        time ? `_${+n + time.is - time.was}f.tas` : all,
      )
      c.header('Content-Type', 'text/plain; charset=utf-8')
      c.header('Content-Disposition', `attachment; filename="${name.replace(/[^\w .-]/g, '_')}"`)
      c.header('X-SHA256', time ? time.sha : r.sha!)
      return c.body(new Uint8Array(body))
    })
  app.get('/api/next/submissions/:id{[0-9][a-z0-9-]*}/file.tas', file(false))
  app.get('/api/next/submissions/:id{[0-9][a-z0-9-]*}/sent.tas', file(true))

  /* ---------- sending ---------- */
  /** Limits a person runs into are said in words. */
  async function quota(
    sql: PoolClient | undefined,
    a: Person,
    kind: string,
    max: number,
    seconds: number,
    what: string,
  ) {
    await db.quota(a.user.id, kind, max, seconds, 1, sql).catch((e) => {
      if (!(e instanceof Problem)) throw e
      const left = Number(e.details.retry_after)
      const wait =
        left > 5400 ? `${Math.ceil(left / 3600)} 小时` : `${Math.max(1, Math.ceil(left / 60))} 分钟`
      throw new Problem(e.code, e.status, { ...e.details, say: `${what}，${wait}以后再来。` })
    })
  }
  /** What is sent in for somebody counts for the name in the credit, which leads to the page about them. So it has to be
   *  one that they could have here, and none that somebody else has. */
  async function credited(by: string) {
    const name = signer(by)
    const [min, max] = LIMITS.name
    if (!fits(name, LIMITS.name))
      bad('by', `归属里 with 前面要是一个人的名字，${min} 到 ${max} 个字，只能用文字、数字、_ 和 -。`)
    const known = await rows<{ name: string; claimed: boolean }>(
      `select d->>'name' as name,false as claimed from atelier.accounts where d->>'retired' is null
         and id is distinct from (select account from atelier_desk.names where lower(name)=lower($1)) union all
       select distinct ${SIGNER},true from atelier_desk.submissions s
         join atelier.accounts a on a.id=s.owner where a.d->>'proxy'='true'
           and (s.stage<>'withdrawn' or s.log @> '[{"what":"listed"}]')`,
      [name],
    )
    const other = known.find((r) => r.name && alike(r.name, name) && !(r.claimed && r.name === name))
    if (other?.claimed) bad('by', `“${name}”和交过的“${other.name}”太像，是同一个人就写得一样。`)
    if (other) bad('by', `已经有叫“${other.name}”的账号，分不清是不是同一个人。是的话，先由站长写明。`)
  }
  /** Checks what was sent and works out its entry. Nothing is written yet. */
  async function read(c: Context, a: Person) {
    check((await site.mode()) === 'open', 'DESK_PAUSED', 503, { say: '现在暂停收稿，过一阵再来。' })
    await quota(undefined, a, 'desk-try', 40, 600, '试得太勤了')
    await db.quota(source(c), 'desk-try-ip', 200, 600)
    const body = await form(c, LIMITS.file * 2)
    const sent = readForm(body)
    if (a.user.proxy) await credited(sent.by)
    const known = { ...(await site.known()), github }
    const made = sent.kind === 'tas' ? await fromFile(sent.text, sent.of, known) : await fromLead(sent, known)
    const { chapter } = made.entry
    check(maySend(a, chapter), 'SCOPE_DENIED', 403, { say: `这个令牌不能交 ${chapter}。` })
    const { entry, ...found } = made
    const kept: Omit<Kept, 'entry'> & { entry: Made & Pick<Brief, 'how' | 'how_en' | 'by'> } = {
      entry: {
        ...entry,
        ...(sent.kind === 'lead' && {
          ...{ gap: sent.gap, gap_en: sent.gap_en },
          ...{ tried: sent.tried, tried_en: sent.tried_en },
        }),
        ...{ how: sent.how, how_en: sent.how_en, by: [sent.by] },
      },
      sender: a.user.name,
      agent: a.agent?.name,
      video: sent.kind === 'tas' ? sent.video : undefined,
      ...found,
    }
    const file = sent.text === undefined ? null : Buffer.from(sent.text)
    return { kind: sent.kind, chapter, kept, file, rev: body.rev as unknown }
  }
  type Sending = Awaited<ReturnType<typeof read>>
  /** The same thing twice, from the same person. Whether others sent it is not said, and a program is not
   *  told what its owner did. */
  async function twice(sql: PoolClient, a: Person, s: Sending, except = '') {
    const { entry } = s.kept
    const [old] = await rows<{ id: string }>(
      `select coalesce(n.id,s.id) as id from atelier_desk.submissions s
         left join atelier_desk.submissions n on s.log->-1->>'what'='moved' and n.id=s.log->-1->>'to'
       where s.owner=any($1) and s.id<>$2 and s.kind=$3 and s.chapter=$4
         and coalesce(n.stage,s.stage) in ('waiting','listed') and s.d->'entry'->$5=$6::jsonb
         and ($7::text is null or s.agent=$7) limit 1`,
      s.kind === 'tas'
        ? [a.ids, except, s.kind, s.chapter, 'after', JSON.stringify(entry.after), a.agent?.id ?? null]
        : [a.ids, except, s.kind, s.chapter, 'how', JSON.stringify(entry.how), a.agent?.id ?? null],
      sql,
    )
    check(!old, 'ALREADY_SENT', 409, { ids: [old?.id], say: '你已经交过一样的了。' })
  }
  /** One after the other: what one person sends, and what reviewers decide. */
  const lock = (sql: PoolClient, whose: string) =>
    sql.query("select pg_advisory_xact_lock(hashtextextended('desk '||$1,0))", [whose])

  app.post(
    '/api/next/submissions',
    on(async (c) => {
      const a = await writer(c)
      const s = await read(c, a)
      const id = await tx(async (sql) => {
        await lock(sql, a.user.id)
        await twice(sql, a, s)
        const [n] = await rows<{ own: number; all: number; listed: number; bytes: number }>(
          `select count(*) filter(where owner=any($1) and stage='waiting')::int as own,
             count(*) filter(where stage='waiting')::int as all,
             count(*) filter(where owner=any($1) and stage='listed')::int as listed,
             pg_total_relation_size('atelier_desk.submissions')::float8 as bytes from atelier_desk.submissions`,
          [a.ids],
          sql,
        )
        check(n.own < WAITING.own, 'TOO_MANY_WAITING', 409, {
          say: `你有 ${n.own} 条还在等审核，先等审完一些再交。`,
        })
        check(n.all < WAITING.all && n.bytes < ROOM, 'DESK_FULL', 503, {
          say: '等审核的已经堆满了，过几天再来。',
        })
        const max = a.user.admitted || n.listed ? 30 : 5
        await quota(sql, a, 'desk', max, DAY, `一天最多交 ${max} 条，已经满了`)
        const id = numberOf(s.chapter, s.kept.entry.rooms[0], 'u' + code())
        await sql.query(
          `insert into atelier_desk.submissions(id,owner,agent,kind,chapter,d,log,sha,body)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, a.user.id, a.agent?.id ?? null, s.kind, s.chapter, ...stored(id, s, a, [])],
        )
        return id
      })
      if (s.kind === 'tas') await atOnce(id)
      return c.json({ id, rev: 1 }, 201)
    }),
  )
  const code = () =>
    Array.from({ length: 5 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('')
  const stored = (id: string, s: Sending, a: Actor, log: Row['log']) => {
    const event = { at: moment(new Date().toISOString()), what: 'sent' as const, by: a.user.id }
    const d: Kept = { ...s.kept, entry: { ...s.kept.entry, id } }
    return [
      JSON.stringify(d),
      JSON.stringify([...log, event]),
      s.file && hash(s.file),
      s.file && gzipSync(s.file, { level: 9 }),
    ]
  }
  const stale = '这一份刚刚变过，刷新以后再看一遍。'
  app.put(
    '/api/next/submissions/:id{[0-9][a-z0-9-]*}',
    on(async (c) => {
      const a = await writer(c)
      const mine = (r: Row) => {
        if (!own(r, a)) return missing()
        const listed = r.stage === 'listed'
        const to = movedTo(r.log)
        check(!to, 'NOT_NOW', 409, { say: `这一份换成 ${to}了，改那一份。` })
        check(r.stage !== 'withdrawn' && !listed, 'NOT_NOW', 409, {
          say: listed ? '已经进列表了。要改的话，先撤回，再重新交。' : '已经撤回了，重新交一份。',
        })
        return r
      }
      mine(await one(c, a)) // before the file, which would be told that it is here already
      const s = await read(c, a)
      const rev = await tx(async (sql) => {
        await lock(sql, a.user.id)
        const r = mine(await one(c, a, sql))
        check(r.rev === s.rev, 'CHANGED', 409, { say: stale })
        if (r.kind !== s.kind || r.chapter !== s.chapter)
          bad(s.kind === 'tas' ? 'text' : 'chapter', '换成了别的一章或者别的一种，撤回这一份，重新交。')
        await twice(sql, a, s, r.id)
        await quota(sql, a, 'desk-again', 20, DAY, '今天改得太多次了')
        await sql.query(
          `update atelier_desk.submissions set chapter=$2,d=$3,log=$4,sha=$5,body=$6,stage='waiting',
             sent=now(),rev=rev+1 where id=$1`,
          [r.id, s.chapter, ...stored(r.id, s, a, r.log)],
        )
        return r.rev + 1
      })
      if (s.kind === 'tas') await atOnce(c.req.param('id')!)
      return c.json({ id: c.req.param('id'), rev })
    }),
  )
  app.post(
    '/api/next/submissions/:id{[0-9][a-z0-9-]*}/withdraw',
    on(async (c) => {
      const a = await writer(c)
      const { rev } = await form(c, 1024)
      await tx(async (sql) => {
        const r = await onward(await one(c, a, sql), sql)
        if (!own(r, a)) return missing()
        if (r.stage === 'withdrawn' && !replacedBy(r.log)) return
        check(r.rev === rev, 'CHANGED', 409, { say: stale })
        const { rooms, frames } = r.d.entry
        const at = moment(new Date().toISOString())
        const log = [
          ...r.log.map(({ at, what, by, to }) => ({ at, what, by, to })),
          { at, what: 'withdrawn', by: a.user.id },
        ]
        await sql.query(
          `update atelier_desk.submissions set stage='withdrawn',played=false,listed=null,rev=rev+1,
             d=$2,log=$3,sha=null,body=null where id=$1`,
          [r.id, JSON.stringify({ entry: { rooms, frames } }), JSON.stringify(log)],
        )
        await sql.query(FORGET, [r.id])
        await undraw(sql, r.id)
        if (r.stage !== 'listed') return
        await sql.query(COME_BACK, [r.id, JSON.stringify({ at, what: 'back' })])
        await changed(sql)
      })
      return c.json({ id: c.req.param('id') })
    }),
  )

  /* ---------- played in the cloud ---------- */
  /** Entries with the same keys. Read once more: somebody may just have let one in. */
  async function here(sql: PoolClient, { id, chapter, d }: Row, known: Pick<Known, 'chapters' | 'entries'>) {
    const sent = await rows<Pick<Brief, 'id' | 'chapter' | 'after'>>(
      `select id,chapter,entry->'after' as after from atelier_desk.listed
       where chapter=$1 and kind='tas' and id<>$2`,
      [chapter, id],
      sql,
    )
    const entries = [...known.entries.filter((e) => !e.sender), ...sent]
    return d.entry.after && already(d.entry.after, chapter, { ...known, entries })
  }
  /** Whether so much of it is left. */
  const left = (whose: string, kind: string, max: number, seconds: number, cost: number) =>
    db.quota(whose, kind, max, seconds, cost).then(
      () => true,
      (e) => {
        if (e instanceof Problem) return false
        throw e
      },
    )
  const spend = (ms: number, max = A_DAY) => left('cloud', 'judge-ms', max, DAY, ms)
  /** Takes as much of the day as one question can cost, so that of those that come in the same moment no more get
   *  through than there is room for. What it did not cost is given back once it is answered. */
  async function take(ms = LOST, max = A_DAY) {
    if (await spend(ms, max)) return true
    await spend(-ms)
    return false
  }
  /** Has a file played and writes down what came of it. While it is played no connection to the database is held. */
  async function playNow(r: Row, cloud: Cloud) {
    const say = (what: string, ms?: number) => {
      if (!tryOut) console.log('Atelier judge', { id: r.id, what, ms })
    }
    let taken = await take()
    if (!taken) return say('nothing left')
    const signal = AbortSignal.timeout(PATIENCE)
    const play: Player = async (q) => {
      taken ||= await take()
      if (!taken) return void say('nothing left')
      const { took, played, why } = await put(cloud, q, signal)
      taken = false
      await spend(took - LOST)
      say(why ?? 'played', took)
      return played
    }
    const known = async () => ({ ...(await site.known()), github })
    let out: Outcome = { is: 'later' }
    try {
      // Without an answer it is asked once more, and not at once: the page comes right after what is sent in.
      const turn = (kind: string, max: number, seconds: number) =>
        left(`${r.id} ${r.rev}`, kind, max, seconds, 1)
      if ((await turn('judge-soon', 1, 600)) && (await turn('judge-try', 2, 30 * DAY)))
        out = await judged(r, await known(), play)
    } catch (e) {
      if (!(e instanceof Problem)) throw e
      say(e.code) // GitHub does not answer
    } finally {
      if (taken) await spend(-LOST) // It never came to a question.
    }
    if (out.is === 'later') return
    // Ours can have become another file in the meantime. Then it has to be counted anew, and not here.
    const now = await known()
    const { into } = await bottom(r.chapter, now)
    const entry =
      out.is === 'passed' && JSON.stringify(out.entry?.into) === JSON.stringify(into) ? out.entry : undefined
    await tx(async (sql) => {
      await lock(sql, 'decisions')
      const [is] = await rows<Row>(
        `select ${COLUMNS} from atelier_desk.submissions where id=$1 for update`,
        [r.id],
        sql,
      )
      // Sent once more, taken back, decided on, or played by somebody else.
      if (is?.rev !== r.rev || is.stage !== 'waiting' || simulatedOf(is.log)) return
      if (out.is === 'passed' && (await here(sql, is, now))) return
      const at = moment(new Date().toISOString())
      const add = (events: Omit<Event, 'at'>[]) => JSON.stringify(events.map((e) => ({ at, ...e })))
      const right = out.is === 'passed' ? out.right : undefined
      if (right) {
        const { made, body, time } = right
        await sql.query(
          'update atelier_desk.submissions set d=$2,sha=$3,body=$4,rev=rev+1,log=log||$5::jsonb where id=$1',
          [
            ...[r.id, JSON.stringify(instead(is.d, made)), hash(body), gzipSync(body, { level: 9 })],
            add([{ what: 'retimed', sim: out.sim, time }]),
          ],
        )
      }
      if (!entry) {
        const event = out.is === 'tried' ? tried(out.v, out.sim) : { what: 'passed' as const, sim: out.sim }
        await sql.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [
          r.id,
          add([event]),
        ])
        return
      }
      await sql.query(
        `update atelier_desk.submissions set d=jsonb_set(d,'{entry}',$2::jsonb),log=log||$3::jsonb,rev=rev+1,
           stage='listed',listed=now(),played=false where id=$1`,
        [r.id, JSON.stringify(entry), add([{ what: 'counted' }, { what: 'listed', sim: out.sim }])],
      )
      await putAside(sql, at)
      await changed(sql)
    })
  }
  /** Has the rooms of a file drawn that the simulator let in, or that came with a lead, once. It is only a picture:
   *  whatever goes wrong with it, the file stays in the list. For one that saves something the sync brings one later. */
  async function drawNow(r: Row, cloud: Cloud) {
    const say = (what: string, ms?: number) => {
      if (!tryOut) console.log('Atelier draw', { id: r.id, what, ms })
    }
    const done = async () => (await rows<{ yes: boolean }>(IS_DRAWN, [r.sha]))[0].yes
    if (!canDraw(r) || (r.kind === 'tas' && simulatedOf(r.log)?.is !== 'passed') || (await done())) return
    if (!(await take(DRAWING.lost, DRAWING.a_day))) return say('nothing left')
    let cost = 0
    try {
      if (!(await left(r.sha!, 'draw-try', 2, 30 * DAY, 1))) return
      const { chapter, d } = r
      const file = { chapter, sha: r.sha!, body: r.body!, entry: d.entry }
      const { ask, store } = await drawing(file, { ...(await site.known()), github }, rows)
      cost = DRAWING.lost
      const { took, track, why } = await route(cloud, ask, AbortSignal.timeout(DRAWING.patience))
      cost = took
      say(why ?? 'drawn', took)
      if (!track) return
      const { sha, d: info, pieces } = await store(track)
      await tx(async (sql) => {
        // Sent once more or taken back in the meantime.
        const [is] = await rows<Row>(
          `select ${COLUMNS} from atelier_desk.submissions where id=$1 for update`,
          [r.id],
          sql,
        )
        if (!is || !canDraw(is) || is.sha !== r.sha) return
        const { rowCount } = await sql.query(
          'insert into atelier_desk.drawn(sha,id,d,pieces) values ($1,$2,$3,$4) on conflict do nothing',
          [sha, r.id, JSON.stringify(info), pieces],
        )
        if (rowCount) await changed(sql)
      })
    } catch (e) {
      say(e instanceof Problem ? e.code : 'cannot be cut')
    } finally {
      await spend(cost - DRAWING.lost)
    }
  }
  /** What is being played or drawn here, so that somebody who asks in the meantime waits for the same answer. */
  const playing = new Map<string, Promise<void>>()
  const once = (key: string, work: () => Promise<void>) => {
    const now = playing.get(key) ?? work().finally(() => playing.delete(key))
    playing.set(key, now)
    return now
  }
  /** The same with every other computer that the site runs on. Whoever comes second only waits, at most so long. */
  const alone = (key: string, patience: number, work: () => Promise<void>) =>
    once(key, async () => {
      const turn = (n: number, max: number) => left(key, 'cloud-now', max, 600, n)
      if (await turn(1, 1)) return work().finally(() => turn(-1, 0))
      await turn(-1, 0)
      for (const end = Date.now() + patience; Date.now() < end && !(await turn(0, 0));)
        await new Promise((done) => setTimeout(done, 1000))
    })
  const fresh = async (id: string) =>
    (await rows<Row>(`select ${COLUMNS},body from atelier_desk.submissions where id=$1`, [id]))[0]
  const unplayed = (r?: Row) => r?.stage === 'waiting' && r.kind === 'tas' && !simulatedOf(r.log)
  /** Has it played, unless somebody knows already how it goes. */
  const settle = async (r: Row, cloud: Cloud) =>
    unplayed(r) &&
    alone(`${r.id} ${r.rev}`, PATIENCE, async () => {
      const now = await fresh(r.id)
      if (unplayed(now) && now.rev === r.rev) await playNow(now, cloud)
    })
  const picture = (id: string, cloud: Cloud) =>
    alone('draw ' + id, DRAWING.patience, async () => {
      const now = await fresh(id)
      if (now) await drawNow(now, cloud)
    })
  /** What is sent in is played by itself, and drawn when that lets it in. Nobody has to come back and ask for it: not
   *  every program does, and a page can be closed. A lead is only drawn, once somebody let it in. */
  const atOnce = (id: string) =>
    cloud &&
    later(async () => {
      const begun = Date.now()
      try {
        await settle(await fresh(id), cloud)
        if (Date.now() - begun < PATIENCE - DRAWING.lost) await picture(id, cloud)
      } catch (e) {
        // Then it waits for the other simulator.
        console.error('Atelier judge', { id, what: e instanceof Problem ? e.code : (e as Error).name })
      }
    })
  if (cloud) {
    /** One that whoever asks can see: their own, or for a reviewer any. */
    const seen = async (c: Context) => {
      const a = await writer(c)
      await db.quota(a.user.id, 'desk-read', 240)
      return { a, r: await onward(await one(c, a)) }
    }
    app.post(
      '/api/next/submissions/:id{[0-9][a-z0-9-]*}/judge',
      on(async (c) => {
        const begun = Date.now()
        const { a, r } = await seen(c)
        if (!own(r, a)) return missing()
        await settle(r, cloud)
        const now = await fresh(r.id)
        // A page says how it went and asks for the picture then. A program does not come back for that.
        if (a.agent && Date.now() - begun < PATIENCE - DRAWING.lost) await picture(r.id, cloud)
        return c.json(sent(now, a) satisfies Sent)
      }),
    )
    app.post(
      '/api/next/submissions/:id{[0-9][a-z0-9-]*}/draw',
      on(async (c) => {
        const { r } = await seen(c)
        await picture(r.id, cloud)
        const [{ yes }] = await rows<{ yes: boolean }>(IS_DRAWN, [r.sha])
        return c.json({ drawn: yes })
      }),
    )
  }

  /* ---------- reviewing ---------- */
  app.post(
    '/api/next/submissions/:id{[0-9][a-z0-9-]*}/decision',
    on(async (c) => {
      const a = await writer(c)
      if (!reviewer(a)) return missing()
      const { rev, accept, reason } = await form(c, 8192)
      check(typeof accept === 'boolean' && Number.isInteger(rev), 'INVALID_INPUT', 422, {
        say: '要写明 rev 和 accept。',
      })
      const why = accept ? undefined : words(reason, 'reason', '退回的原因', LIMITS.reason)
      const known = await site.known()
      const { kind } = await tx(async (sql) => {
        await lock(sql, 'decisions')
        const r = await one(c, a, sql)
        check(!a.ids.includes(r.owner), 'SELF_REVIEW', 403, { say: '自己交的不能自己审，要另一位管理员来。' })
        check(r.rev === rev, 'CHANGED', 409, { say: stale })
        check(r.stage === 'waiting' || (!accept && r.stage === 'listed'), 'CHANGED', 409, { say: stale })
        const same = accept && (await here(sql, r, known))
        check(!same, 'ALREADY_HERE', 409, {
          ids: same || [],
          say: '同样的按键已经收过了，退回时写上是哪一处。',
        })
        const at = moment(new Date().toISOString())
        const event = { at, what: accept ? 'listed' : 'returned', by: a.user.id, reason: why }
        await sql.query(
          `update atelier_desk.submissions set stage=$2,listed=$3,played=false,rev=rev+1,log=$4 where id=$1`,
          [r.id, accept ? 'listed' : 'returned', accept ? at : null, JSON.stringify([...r.log, event])],
        )
        if (r.stage === 'listed') {
          await sql.query(COME_BACK, [r.id, JSON.stringify({ at, what: 'back' })])
          await undraw(sql, r.id)
        }
        if (accept || r.stage === 'listed') await changed(sql)
        return r
      })
      if (accept && kind === 'lead') await atOnce(c.req.param('id')!)
      return c.json({ id: c.req.param('id') })
    }),
  )
  return { on, person, writer, form, people: site.people }
}
/** What the other private addresses need as well. */
export type Desk = ReturnType<typeof deskRoutes>
