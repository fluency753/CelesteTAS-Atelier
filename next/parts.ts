// What every page is put together from: safe text, times by the reader's clock, names and marks of the
// places, and the list of everything on the site.
import type { ChapterView, Head, Index, Standing, Status } from './api.js'
import { baseline, type Baseline } from './baselines.js'
import { OPENING, minus } from './core.js'
import { here as local, inEnglish, zone } from './time.js'
import { EN, t, word } from './words.js'

export { CHAPTERS } from './chapters.js'

export const REPOSITORY = 'https://github.com/VampireFlower/CelesteTAS'
export const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!
const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c])
export const ext = (url: string, text: string) =>
  `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>`
/** Files, routes and lists live on this site, whatever address the server thinks it has. */
export const here = (url: string) => {
  const { pathname, search } = new URL(url)
  return pathname + search
}

export let INDEX: Index
export const setIndex = (index: Index) => {
  INDEX = index
}
/** Of the chapters. What is only in a file of another kind is on the page of that. */
export const all = () => INDEX.entries
const every = () => [...all(), ...(INDEX.other_kinds ?? [])]
export const of = (chapter: string) => every().filter((e) => e.chapter === chapter)
/** Also what was sent in at once and stands in the lists in pieces: it still has its page. */
export const byId = (id: string) => [...every(), ...(INDEX.wholes ?? [])].find((e) => e.id === id)
/** What else a file needs. Those of the golden runs are in a folder, and read from the one above it. */
export const besides = (path: string, needs: string[]) =>
  !needs.length
    ? ''
    : path.includes('/')
      ? t`要放进官方仓库的 ${esc(path.split('/')[0])} 文件夹，它用到上一层的 ${needs.map(esc).join(t`、`)}。`
      : t`要和官方的 ${needs.map(esc).join(t`、`)} 放在一起。`
/** What a file is called there: 1A, 3HC, Any%. */
export const short = (id: string) => baseline(id)?.short ?? id
/** What it is, for its own page: 1A 心＋磁带. */
export const fullName = (b: Baseline) => (EN ? b.name_en : b.name)
/** Added to addresses, so that an answer can be kept until something on the site changes. */
export const rev = () => '?rev=' + INDEX.rev

/* ---------- times, by the clock of this computer ---------- */
/** A date, 2030-01-05 or 2030-01, the way it is written in the language of the page. */
export const dated = (date: string) => (EN ? inEnglish(date) : date)
const whole = (at: string) => {
  const [day, time] = local(at)
  return `${dated(day)} ${time}`
}
const timed = (at: string, text: string) =>
  `<time datetime="${at}" title="${t`${whole(at)}，UTC ${at.slice(0, 19).replace('T', ' ')}`}">${text}</time>`
/** Without the year while it is this one. */
export const recent = (day: string) =>
  dated(day.startsWith(new Date().getFullYear() + '-') ? day.slice(5) : day)
export const day = (at: string) => timed(at, recent(local(at)[0]))
export const date = (at: string) => timed(at, dated(local(at)[0]))
export const stamp = (at: string) =>
  timed(at, `<span>${recent(local(at)[0])}</span> <span>${local(at)[1]}</span>`)
export const moment = (at: string) => timed(at, whole(at))
/** To the minute, for lists of many. */
export const minute = (at: string) => timed(at, whole(at).slice(0, -3))
export const zoned = () => `${t`时间按你这边的时区显示：`}${zone(undefined, EN)}`

/* ---------- small parts ---------- */
const STATUS: Record<Status, string> = { verified: t`实机验过`, unverified: t`做成，待实机`, lead: t`线索` }
/** Gold: played in the real game. Blue: done, and waits for that. Purple: a lead. */
export const TONE = { verified: 'fast', unverified: 'wait', lead: 'lead' } as const
const MARK = { already_has_it: t`官方已有`, partly_has_it: t`官方已有`, base_changed: t`底稿变了` }
export type State = 'fast' | 'wait' | 'lead' | 'none'
const STATE: Record<ChapterView['state'], State> = {
  faster_than_official: 'fast',
  changes_waiting: 'wait',
  leads_only: 'lead',
  nothing_yet: 'none',
}
export const SAY: Record<State, string> = {
  fast: t`收录版比官方版快`,
  wait: t`有改动待实机`,
  lead: t`只有线索`,
  none: t`暂无线索`,
}
export const colourOf = (s: ChapterView['state']) => STATE[s]
export const state = (chapter: string) => colourOf(INDEX.chapters[chapter].state)
/** A tile of the first pages: how much faster it is, and how many there are of each. */
export function tile(o: {
  name: string
  to: string
  state: State
  ahead: number
  done: number
  waiting: number
  leads: number
}) {
  const up = o.ahead
    ? `<span class="n up">-${o.ahead}f<span class="vh">${t`，比官方版快 ${o.ahead} 帧`}</span></span>`
    : ''
  const some = [
    o.done
      ? `<span class="st verified"><span>${t`做成 ${o.done}`}<span class="vh"> ${t`处，实机验过`}</span></span></span>`
      : '',
    o.waiting ? `<span class="st unverified"><span>${t`待实机 ${o.waiting}`}</span></span>` : '',
    o.leads ? `<span class="st lead"><span>${t`线索 ${o.leads}`}</span></span>` : '',
  ].join('')
  return `<a class="ch" data-s="${o.state}" ${o.to}><span class="nm"><span class="n">${o.name}</span>${up}</span>${some || (up ? '' : `<span class="nil">${t`暂无线索`}</span>`)}</a>`
}
export const key = (say: Record<State, string>) =>
  `<p class="key">${(['fast', 'wait', 'lead', 'none'] as const).map((k) => `<span data-s="${k}">${say[k]}</span>`).join('')}</p>`
/** What stands ahead of the first label has no name of its own. */
export const roomName = (r: string) => r || t`开头§房`
export const room = (r: string) => `<span class="r">${esc(roomName(r))}</span>`
export const roomList = (r: string[]) => r.map(room).join(t`、`)
export const few = (r: string[], n = 6) =>
  roomList(r.slice(0, n)) + (r.length > n ? t` 等 ${r.length} 间` : '')
/** Where a place is. A change that collects something can reach into dozens of rooms, and then the first ones will do:
 *  its page has all of them, over the picture. */
const first = (r: string[]) => (r.length > 12 ? r.slice(0, 6) : r)
const rest = (r: string[]) => (r.length > 12 ? t`等 ${r.length} 间` : '')
export const placeList = (r: string[]) => roomList(first(r)) + (rest(r) && ' ' + rest(r))
/** The same without a tag. */
export const placeName = (r: string[], between = t`、`, last = ' ') =>
  first(r).map(roomName).join(between) + (rest(r) && last + rest(r))
export const partOf = (e: Head) => (e.part ? `<em>${esc(word(e.part))}</em>` : '')
export const name = (e: Head) =>
  `${short(e.chapter)} ${placeName(e.rooms)}${e.part ? ' ' + word(e.part) : ''}`
/** A lead that nobody made come true yet. */
export const isOpen = (e: Head) => e.status === 'lead' && !e.done_by
/** Nobody measured how far off it is: behind those where somebody did. */
const far = (e: Head) => e.gap_size ?? 1e9
/** What is done, then leads, then those that came true. */
const rank = (e: Head) => (e.status !== 'lead' ? 0 : isOpen(e) ? 1 : 2)
/** Newest first. Then what is done, most frames first, then leads, the closest first. */
export const order = (a: Head, b: Head) =>
  b.uploaded.localeCompare(a.uploaded) ||
  rank(a) - rank(b) ||
  (a.status === 'lead' ? far(a) - far(b) : b.frames - a.frames)
/** On the page of a chapter or a file: what is done comes before the leads, however new those are. */
export const onPage = (a: Head, b: Head) => rank(a) - rank(b) || order(a, b)
export const titled = (id: string) => esc(byId(id) ? name(byId(id)!) : id)
export const link = (id: string) => {
  const e = byId(id)
  return e ? `<a href="#${e.id}">${esc(name(e))}</a>` : esc(id)
}
const CHINESE = /[\u3001\u3002\u4e00-\u9fff\uff00-\uffef]/
/** What somebody wrote, in the language of the page. As long as nobody put it into English it stays Chinese. */
export const written = (zh: string, en?: string | null) =>
  !EN || !CHINESE.test(zh) ? esc(zh) : en ? esc(en) : `<span lang="zh-CN">${esc(zh)}</span>`
/** Stands behind what is still Chinese, on the page that has all of it. */
export const open = (zh?: string, en?: string | null) =>
  EN && zh && !en && CHINESE.test(zh) ? ' <small class="noen">No English yet</small>' : ''
/** Sentences come with and without a full stop. This is without one. */
export const bare = (zh: string, en?: string | null) => written(zh.replace(/。$/, ''), en?.replace(/\.$/, ''))
/** The full stop behind it, in the language that the sentence is in. */
export const stop = (zh: string, en?: string | null) =>
  EN && !en && CHINESE.test(zh) ? '<span lang="zh-CN">&#x3002;</span>' : t`。`
export const how = (e: { how: string; how_en?: string }) => bare(e.how, e.how_en)
/** What a list has room for: the short explanation where there is one. */
export const gist = (e: Head) =>
  e.by_room ? byRoom(e.by_room) : e.short ? bare(e.short, e.short_en) : how(e)
/** A time and who it was, when that is known. */
/** Keeps the name of a model on one line. */
export const signed = (s: string) =>
  s
    .split('、')
    .map((name) => esc(name).replace(/ with (.+)/, (_, m) => ' with ' + m.replace(/ /g, '&nbsp;')))
    .join(t`、`)
/** The page about somebody. A public name has only letters, digits, _ and -. */
export const about = (person: string) => '#u-' + person
/** A name as it was written. It leads to whoever that is, when they have something here. */
export const named = (written: string, person?: string) =>
  person ? `<a class="by" href="${esc(about(person))}">${signed(written)}</a>` : signed(written)
/** Who is meant in our own list by what stands before the model. */
export const behind = (written: string) => INDEX.people?.[written.split(' with ')[0]]
/** The account that sent it in. One that does so for others has no page. */
export const sender = (e: { sender?: string; person?: string; proxy?: boolean }) =>
  named(e.sender!, e.proxy ? undefined : e.person)
/** Who found it. What a visitor sent in is theirs, whatever they wrote as the credit. */
export const credit = (e: { id: string; by: string[] }, by = e.by, between = t`、`) => {
  const own = byId(e.id)
  return by.map((name) => named(name, own?.sender ? own.person : behind(name))).join(between)
}
/** When something was changed last, and by whom. Of our file of a chapter each name leads to its person. */
export const when = (time: string, by: string, ours = '') => {
  const sent = (name: string) => {
    const all = of(ours).filter((e) => e.sender && e.by.includes(name))
    // The name is somebody else's where they sent it in for that person.
    return (all.find((e) => e.proxy) ?? all[0])?.person
  }
  const names = ours ? by.split('、').map((name) => named(name, behind(name) ?? sent(name))) : [signed(by)]
  return time + (by ? t`，${names.join(t`、`)}` : '')
}
/** `zero`: a lead whose file goes to the end and takes as long as before, the way the official repository says it. */
export const status = (s: Status, zero = false) =>
  `<span class="st ${s}"${zero ? t` title="放得到底，总计时不变"` : ''}>${STATUS[s]}${zero ? ' -0f' : ''}</span>`
export const marked = (o: Standing) =>
  o.state === 'unchanged'
    ? ''
    : `<span class="mk ${o.state === 'base_changed' ? '' : 'has'}">${MARK[o.state]}${o.rooms ? ' ' + placeList(o.rooms) : ''}</span>`
/** The official version did it as well, or enough of it that ours has it no more. */
const past = ({ official: { state } }: Head) => state === 'already_has_it' || state === 'partly_has_it'
export function saves(e: Head & { pending?: boolean }) {
  if (e.pending) return `<span class="fr wait">${t`待算`}</span>`
  if (e.status === 'lead')
    return `<span class="fr lead">${isOpen(e) && e.frames ? t`<small>可能省</small> ${e.frames}f` : ''}</span>`
  const kind = past(e) ? ' out' : e.status === 'verified' ? '' : ' wait'
  return `<span class="fr${kind}"${e.by_room ? t` title="整份计时不变"` : ''}>-${e.frames}f</span>`
}
/** A -0f room by room, a line for each: "-1f [b-04] what is new", "+1f [c-01] what it waits for". */
const byRoom = (rooms: NonNullable<Head['by_room']>) =>
  rooms
    .map(
      (x) => `<span class="each"><b>${minus(x.frames)}</b> [${room(x.room)}] ${bare(x.say, x.say_en)}</span>`,
    )
    .join('')
/** The leads that go on from a -0f: with a few frames more these are no longer lost. */
export const goesOn = (id: string) => every().filter((e) => e.zero_by === id && isOpen(e))
/** How a time changed: "-3f" is green, "+3f" is slower than before, and red. */
export const change = (frames: number) =>
  `<span class="fr${frames > 0 ? ' slow' : ''}">${frames > 0 ? '+' : '-'}${Math.abs(frames)}f</span>`
/** Told apart by shape as well as by colour. */
export const CHECK = {
  pass: ['yes', t`对`, t`从头跑到尾，计时对得上`, 'm5.6 10.4 3 3 5.9-6.5'],
  fail: ['no', t`错`, t`跑过，没对上`, 'm6.8 6.8 6.4 6.4m0-6.4-6.4 6.4'],
  unknown: [
    'not',
    t`问号`,
    t`还没跑，或者判不了`,
    'M7.5 7.8a2.55 2.55 0 1 1 3.8 2.3c-.9.5-1.3.9-1.3 1.8m0 2.7v.01',
  ],
}
export const checked = (k: keyof typeof CHECK) => {
  const [kind, word, means, shape] = CHECK[k]
  return `<span class="ck ${kind}" role="img" aria-label="${t`${word}：${means}`}" title="${means}"><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10"/><path d="${shape}"/></svg></span>`
}
/** The colour of an entry: what makes a chapter gold is gold, and so on. */
export const tone = (e: Head) => (past(e) || e.done_by ? 'out' : TONE[e.status])
export const slug = (r: string) => (r || OPENING).toLowerCase().replace(/[^a-z0-9]+/g, '-')

/** The address of the page that is open, the way it is written: browsers spell other letters out. */
export const place = () => {
  const h = location.hash || '#home'
  try {
    return decodeURIComponent(h)
  } catch {
    return h // half of a letter: no page is called that
  }
}
/** `head` stands in the sky, `html` in the snow below. */
export type Html = { title: string; head: string; html: string; nav?: string; after?: () => void }
export const paint = (head: string, html: string) =>
  `<div class="hero"><div class="in">${head}</div></div><div class="page">${html}</div>`
export const empty = (title: string, text: string) =>
  `<div class="empty"><h2>${title}</h2><p>${text}</p></div>`
/** Says beside a button what came of it. */
export const did = (text: string) => {
  const e = document.querySelector('#did')
  if (e) e.textContent = text
}
