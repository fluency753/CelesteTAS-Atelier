// What the simulator made of a file that somebody sent in, and what the site says about that. It is played in the
// cloud, or on the computer of whoever looks after the site (scripts/next-judge.ts). Both answer the same way.
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { baseline, isNoGlitch } from '../next/baselines.js'
import { TIME, clock, flat, split, type Fingerprint, type Kind } from '../next/core.js'
import { HOLDS, LIMITS, retimedOf, type Event } from '../next/desk.js'
import { Problem, hash } from './core.js'
import { collected, fromFile, type FromFile, type Known } from './next-check.js'
import type { Brief, Detail } from './next-data.js'
import { officialText, type Text } from './next-official.js'

/* ---------- how it went ---------- */
const Part = z.object({
  start: z.string(),
  stop: z.string(),
  detail: z.string(),
  room: z.string(),
  /** It came to an end: the level is left, or the heart taken. */
  over: z.boolean(),
  /** The two clocks of the game, in frames. */
  file: z.int(),
  chapter: z.int(),
  deaths: z.array(z.tuple([z.string(), z.int()])),
  /** How often the level was saved, left and entered again. */
  leaves: z.int(),
  /** A fingerprint of the keys that were left when it stopped. */
  rest: z.string(),
})
/** Something she got hold of for good: what, in which room, and its number there. */
const Got = z.tuple([z.string()], z.union([z.string(), z.int(), z.null()]))
export type Got = z.infer<typeof Got>
/** What the program that plays them says. */
export const Answer = z.union([
  z.object({ failed: z.enum(['cut', 'play', 'memory']) }),
  z.object({
    of: z.int(),
    parts: z.array(Part),
    got: z.array(Got).optional(),
  }),
])
export type Ran = z.infer<typeof Answer> | { failed: 'time' | 'silent' }

/* ---------- what came of it ---------- */
export type Verdict =
  /** `died`: where she died and the official one does not, on the way to everything that one gets. */
  | { is: 'passed'; died?: string[] }
  /** In which room, and how many frames after it was entered. */
  | { is: 'dead'; room: string; frame: number }
  | { is: 'unfinished'; room: string }
  /** The file says it saves so many frames, and it saves so many. */
  | { is: 'off'; says: number; saves: number }
  /** The same, and it is faster all the same: only the time in it is wrong. See `retime`. */
  | { is: 'mistimed'; says: number; saves: number }
  /** It gets there without something that the official one takes along. */
  | { is: 'missing'; what: Got[] }
  /** The site does not take it. `say`: what it tells whoever sends it in. */
  | { is: 'refused'; say: string }
  /** Nobody can tell. That says nothing against the file. */
  | { is: 'unsure'; why: Unsure; room?: string }
  /** It holds. Whether it may be done like that is not for the simulator to say. */
  | { is: 'unsure'; why: 'glitch'; saves: number }
export type Unsure =
  | 'cut'
  | 'play'
  | 'memory'
  | 'time'
  | 'official'
  | 'parts'
  | 'leaves'
  | 'scene'
  | 'beyond'
  | 'kept'
  | 'unsaid'

const unsure = (why: Unsure, room?: string): Verdict => ({ is: 'unsure', why, room })
/** How many frames the file is faster than the official one, when it gets to the end the way that one does, and
 *  whether it leaves the level more often on the way. Otherwise what became of it. Both are played, so that whatever
 *  the simulator counts differently is in both. `id`: which file it is, in the list of all of them. */
export function gain(
  id: string,
  official: Ran,
  sent: Ran,
  kind: Kind,
): { saves: number; leaves: boolean; died: string[] } | Verdict {
  const [o, s] = [official, sent].map((r) => ('failed' in r ? undefined : r.parts.at(-1)))
  // A chapter is played to its end. Many of the others go back to the map as soon as they have what they came for.
  const early = o?.stop === 'return_to_map' && baseline(id)!.kind !== 'side'
  // Where the official one does not get to the end, nobody knows about the rest of the other.
  const ends = o && (o.over ? early || !GAVE_UP.includes(o.stop) : o.detail === LAST_SCENE)
  if ('failed' in official || !ends || official.parts.length < official.of) return unsure('official')
  if ('failed' in sent) return unsure(sent.failed === 'silent' ? 'play' : sent.failed)
  if (!s) return unsure('cut')
  // An official file can die on purpose, because that is faster. That one may be in here too.
  const fine = official.parts.flatMap((p) => p.deaths.map(([room]) => room))
  const more = sent.parts
    .flatMap((p) => p.deaths)
    .filter(([room]) => {
      const n = fine.indexOf(room)
      if (n >= 0) fine.splice(n, 1)
      return n < 0
    })
  const astray =
    s.stop !== o.stop ||
    s.detail !== o.detail ||
    sent.parts.length < sent.of ||
    ((!o.over || early) && s.room !== o.room)
  // And it can be somebody's own idea: what she touches in the frame she dies in is hers all the same. Only where
  // `lacks` sees whether all of it is there in the end, and only on the way to that end.
  if (more.length && (astray || baseline(id)!.kind !== 'collect'))
    return { is: 'dead', room: more[0][0], frame: more[0][1] }
  if (astray) return GAVE_UP.includes(s.stop) ? { is: 'unfinished', room: s.room } : unsure('beyond', s.room)
  if (!o.over && s.rest !== o.rest) return unsure('scene')
  // Where the way in begins with a scene, the simulator starts behind that, with one of several states that are kept,
  // the one that has the keys of the file. Outside the chapters another one of them is as good, as long as the time
  // that is told has what lies before it.
  const loose = baseline(id)!.kind !== 'side' && kind === '文件计时'
  const start = ({ start }: (typeof sent.parts)[number]) => (loose && !start.includes('/') ? '' : start)
  const starts = (r: typeof sent) => r.parts.map(start).join()
  if (starts(sent) !== starts(official)) return unsure('parts')
  const gained = (what: 'file' | 'chapter' | 'leaves') => {
    const total = (r: typeof sent) => r.parts.reduce((n, p) => n + p[what], 0)
    return total(official) - total(sent)
  }
  return {
    saves: gained(kind === '文件计时' ? 'file' : 'chapter'),
    leaves: gained('leaves') < 0,
    died: more.map(([room]) => room),
  }
}
/** Whether it does everything that the official one is there for. The chapters are only about the time. */
export function lacks(id: string, official: Ran, sent: Ran): Verdict | undefined {
  const { kind } = baseline(id)!
  if ('failed' in official || 'failed' in sent) return undefined
  if (kind !== 'collect' && kind !== 'golden') return undefined
  if (!official.got || !sent.got) return unsure('unsaid')
  const keys = new Set(sent.got.map(String))
  const what = official.got.filter((x) => !keys.has(String(x)))
  return what.length ? { is: 'missing', what } : undefined
}
/** The file against the official one it was made from, `id` in the list of all of them. `says`: how many frames
 *  faster it is by what is written in the two. `had`: how many of these our file has already, for one that was made
 *  on that. Only the rest is told. */
export function verdict(id: string, official: Ran, sent: Ran, says: number, kind: Kind, had = 0): Verdict {
  const g = gain(id, official, sent, kind)
  if ('is' in g) return g
  // Before the time: whoever leaves something out is faster than that.
  const less = lacks(id, official, sent)
  if (less) return less
  // It can skip a scene or carry her to a door. The game allows that and the community does not.
  if (g.saves === says && g.leaves) return unsure('leaves')
  if (g.saves !== says || says <= 0) {
    // Somebody has to look at one that leaves more often or could be a glitch, whatever its time.
    const fine = says > 0 && g.saves > had && !g.leaves && !isNoGlitch(id)
    return { is: fine ? 'mistimed' : 'off', says: says - had, saves: g.saves - had }
  }
  return isNoGlitch(id)
    ? { is: 'unsure', why: 'glitch', saves: says - had }
    : { is: 'passed', ...(g.died.length && { died: g.died }) }
}
/** The end of the last chapter, which the simulator does not have. Whoever stands before it and has the same keys
 *  left as the official one ends like that one. */
const LAST_SCENE = 'ch9_end_golden'
/** The keys are used up, or the level is left before it is over. */
const GAVE_UP = ['done', 'return_to_map', 'restart', 'save_quit']

const WHY: Record<Unsure, string> = {
  cut: '模拟器读不了这份稿子的写法',
  play: '模拟器放到一半自己出错了',
  memory: '模拟器放的时候占的内存太多，停掉了',
  time: '模拟器放得太久，停掉了',
  official: '官方版的这一份，模拟器自己也放不到底，没法比',
  parts: '出图再进的地方和官方版不一样，模拟器比不了',
  leaves: '保存并退出的次数比官方版多，社区不收这样省的帧，要管理员看',
  scene: '结尾那一段的按键和官方版不一样，模拟器放不了那一段，要管理员看',
  beyond: '后面的内容模拟器还放不了',
  kept: '网站记下来的和文件对不上',
  unsaid: '模拟器没说拿到了什么',
}
const WHAT: Record<string, string> = {
  strawberry: '草莓',
  golden: '金草莓',
  winged_golden: '带翅膀的金草莓',
  moon: '月莓',
  cassette: '磁带',
  heart: '水晶之心',
  gem: '宝石',
}
/** The only sentences that come of what a program said. A room is let through when it looks like the name of one. */
export function told(v: Verdict, sent?: Ran): string {
  const at = (room?: string) => (room && /^[\w-]{1,30}$/.test(room) ? room : '')
  switch (v.is) {
    case 'passed': {
      const parts = sent && !('failed' in sent) ? sent.parts : []
      const end = parts.at(-1)
      if (!end) return '计时对得上'
      const notes: string[] = []
      if (!end.over && end.detail === LAST_SCENE) notes.push('放到结尾过场，剩下的按键和官方版一样')
      const more = v.died ?? []
      const where = [...new Set(more.map(at).filter(Boolean))].join('、')
      if (more.length) notes.push(`比官方版多死 ${more.length} 次${where && `，在 ${where}`}`, '东西一样不少')
      else if (parts.some((p) => p.deaths.length)) notes.push('死亡都在官方版也死过的房间')
      if (notes.length || !end.over) return [...notes, '计时对得上'].join('，')
      return '从头放到尾，没死，计时对得上'
    }
    case 'dead':
      return at(v.room) ? `死在 ${at(v.room)}，进房后第 ${v.frame} 帧` : '半路死了'
    case 'unfinished':
      return `按键放完了，没到结尾${at(v.room) && `，停在 ${at(v.room)}`}`
    case 'off':
    case 'mistimed':
      return `文件里写的是快 ${v.says} 帧，放出来${v.saves > 0 ? `快 ${v.saves} 帧` : v.saves ? `慢 ${-v.saves} 帧` : '一样快'}`
    case 'missing': {
      const all = new Map<string, number>()
      for (const [what, room] of v.what) {
        const from = typeof room === 'string' && at(room)
        const thing = WHAT[what] ?? '东西'
        const name = from ? `${from} 的${thing}` : thing
        all.set(name, (all.get(name) ?? 0) + 1)
      }
      const list = [...all].map(([name, n]) => (n > 1 ? `${name} ${n} 颗` : name))
      const some = list.slice(0, 6).join('、')
      return `少拿了 ${list.length > 6 ? `${some} 等，一共 ${v.what.length} 样` : some}`
    }
    case 'refused':
      return v.say.replace(/。$/, '').slice(0, 300)
    case 'unsure':
      if (v.why === 'glitch') return `${HOLDS}快 ${v.saves} 帧；用没用大漏洞要管理员看`
      return at(v.room) ? `放到 ${at(v.room)}，${WHY[v.why]}` : WHY[v.why]
  }
}
/** How it is written down that a file did not get through. `sim`: the version of the simulator. */
export const tried = (v: Verdict, sim: string): Omit<Event, 'at'> => ({
  ...{ what: 'tried', reason: told(v), sim },
  ...(v.is === 'unsure' && { unsure: true }),
})

/* ---------- before it is played ---------- */
/** A file that waits, the way it is stored. */
export type Waiting = {
  chapter: string
  sha: string | null
  body: Buffer | null
  d: { entry: Brief & Detail }
}
export type Ready = {
  made: FromFile
  lines: string[]
  /** The official version under it. */
  official: Text & { path: string }
  /** How many frames faster than that one it says it is, and how many of these our file has that it was made on. */
  says: number
  had: number
}
/** Makes every check of the site once more. Nothing that is stored about the file is believed. */
export async function ready(row: Waiting, known: Known): Promise<Ready | Verdict> {
  const kept = unsure('kept')
  const text = row.sha === null ? undefined : unpack(row.body, row.sha)
  if (text === undefined) return kept
  // Our file can have become another one since it was sent. It is held against the one it was then.
  const on = row.d.entry.on?.sha ?? null
  if (on && !collected(known.chapters.get(row.chapter)).some((f) => f.sha === on)) return kept
  let made: FromFile
  try {
    made = await fromFile(text, { chapter: row.chapter }, { ...known, on })
  } catch (e) {
    if (!(e instanceof Problem) || e.status >= 500) throw e
    return { is: 'refused', say: String(e.details.say ?? '网站不收这样的文件') }
  }
  const { entry } = made
  if (entry.chapter !== row.chapter || !same(entry, row.d.entry)) return kept
  const { base, chapter } = entry
  return {
    made,
    lines: split(text),
    official: await officialText(known.github, await known.history(chapter), base.commit),
    says: base.frames - entry.download!.frames,
    had: entry.on ? base.frames - entry.on.frames : 0,
  }
}
/** The way a file goes to a simulator, and the official one as well. A chapter comes with what it reads. The others
 *  read from many places, some of them one folder up, so there everything is written out, without the times that
 *  belong to the other files. */
export function asPlayed(
  id: string,
  lines: string[],
  { path, reads }: Pick<Ready['official'], 'path' | 'reads'>,
) {
  if (baseline(id)!.kind === 'side') return { lines, reads }
  const all = flat(lines, reads, path).filter(([l, file]) => file === path || !TIME.test(l))
  return { lines: all.map(([l]) => l), reads: {} }
}
/** The text, if it is what its checksum says and no longer than the site takes. */
function unpack(body: Buffer | null, sha: string) {
  try {
    const text = gunzipSync(body!, { maxOutputLength: LIMITS.file })
    return hash(text) === sha ? text.toString() : undefined
  } catch {
    return undefined
  }
}
/* ---------- a file with the wrong time in it ---------- */
/** A file with another time in the last line that tells one of this kind. Everything else stays, to the byte. */
export function withTime(text: string, kind: Kind, frames: number): string | undefined {
  // Every other part is what ends a line.
  const parts = text.split(/(\r\n|\r|\n)/)
  const at = parts.findLastIndex((line, i) => {
    const m = i % 2 ? null : TIME.exec(line)
    return m && !m[1] && (m[2].toLowerCase() === 'filetime') === (kind === '文件计时')
  })
  if (at < 0) return undefined
  // Keep leading zeros with the opening parenthesis so asSent can restore the exact original digits.
  parts[at] = parts[at].replace(
    /^([^:]*:\s*)[\d:.]+(\s*\(0*)\d+/,
    (_, before: string, open: string) => before + clock(frames) + open + frames,
  )
  return parts.join('')
}
export type Retimed = { body: Buffer; made: FromFile; time: NonNullable<Event['time']> }
/** The file with the time that it takes, and its entry worked out anew. Nothing where the site would not take that one
 *  or anything but the time is another: then somebody has to look at it. */
export async function retime(
  row: Waiting & { log: Event[] },
  { made: { entry } }: Pick<Ready, 'made'>,
  v: { says: number; saves: number },
  known: Known,
): Promise<Retimed | undefined> {
  const now = entry.download!.frames
  const is = now + v.says - v.saves
  const text = withTime(unpack(row.body, row.sha!)!, entry.base.timing, is)
  if (text === undefined) return undefined
  const made = await fromFile(text, { chapter: row.chapter }, { ...known, on: entry.on?.sha ?? null }).catch(
    (e) => {
      if (!(e instanceof Problem) || e.status >= 500) throw e
    },
  )
  const rest = (e: FromFile['entry']) =>
    JSON.stringify([e.chapter, e.rooms, e.before, e.after, e.blocks, e.base, e.on?.sha])
  if (!made || rest(made.entry) !== rest(entry) || made.entry.download!.frames !== is) return undefined
  // Another version of the simulator can have put it right before. What was sent is what it said first.
  const { was, sha } = retimedOf(row.log) ?? { was: now, sha: row.sha! }
  return { body: Buffer.from(text), made, time: { was, is, sha } }
}
/** The file as it was sent. */
export function asSent(body: Buffer, kind: Kind, log: Event[]): Buffer {
  const time = retimedOf(log)
  if (!time) return body
  const sent = Buffer.from(withTime(body.toString(), kind, time.was) ?? '')
  if (hash(sent) !== time.sha) throw Error('the file as it was sent cannot be had any more')
  return sent
}

const same = (a: Pick<Brief, 'chapter' | 'rooms' | 'frames' | 'after' | 'on'>, b: typeof a) =>
  [a, b]
    .map((e) => JSON.stringify([e.chapter, e.rooms, e.frames, e.after, e.on?.sha]))
    .every((s, _, all) => s === all[0])

/* ---------- what it is worth in ours ---------- */
/** The entry with what it saves once it is put into our file: `rooms` are another way there, and that is `frames`
 *  faster. `into`: our file before that, or the official one where there is none of ours. */
export function counted(
  entry: Brief & Detail,
  rooms: string[],
  frames: number,
  into: NonNullable<Brief['into']>,
): Brief & Detail {
  const keep = (room: string) => rooms.includes(room.split('#')[0])
  const keys = (list: Fingerprint[]) => list.filter(([r]) => keep(r))
  const only = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([r]) => keep(r)))
  return {
    ...entry,
    ...{ rooms, frames, before: keys(entry.before), after: keys(entry.after!) },
    ...(entry.on && { on: { ...entry.on, keys: keys(entry.on.keys) } }),
    into,
    blocks: entry.blocks!.filter((b) => keep(b.room)),
    places: only(entry.places),
    starts: entry.starts && only(entry.starts),
  }
}
