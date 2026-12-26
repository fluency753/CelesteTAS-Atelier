// What the simulator made of a file that somebody sent in, and what the site says about that. It is played in the
// cloud, or on the computer of whoever looks after the site (scripts/next-judge.ts). Both answer the same way.
import { gunzipSync } from 'node:zlib'
import { z } from 'zod'
import { split, type Fingerprint, type Kind } from '../next/core.js'
import { LIMITS, type Event } from '../next/desk.js'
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
/** What the program that plays them says. */
export const Answer = z.union([
  z.object({ failed: z.enum(['cut', 'play', 'memory']) }),
  z.object({ of: z.int(), parts: z.array(Part) }),
])
export type Ran = z.infer<typeof Answer> | { failed: 'time' | 'silent' }

/* ---------- what came of it ---------- */
export type Verdict =
  | { is: 'passed' }
  /** In which room, and how many frames after it was entered. */
  | { is: 'dead'; room: string; frame: number }
  | { is: 'unfinished'; room: string }
  /** The file says it saves so many frames, and it saves so many. */
  | { is: 'off'; says: number; saves: number }
  /** The site does not take it. `say`: what it tells whoever sends it in. */
  | { is: 'refused'; say: string }
  /** Nobody can tell. That says nothing against the file. */
  | { is: 'unsure'; why: Unsure; room?: string }
export type Unsure =
  'cut' | 'play' | 'memory' | 'time' | 'official' | 'parts' | 'leaves' | 'scene' | 'beyond' | 'kept'

const unsure = (why: Unsure, room?: string): Verdict => ({ is: 'unsure', why, room })
/** How many frames the file is faster than the official one, when it gets to the end the way that one does, and
 *  whether it leaves the level more often on the way. Otherwise what became of it. Both are played, so that whatever
 *  the simulator counts differently is in both. */
export function gain(official: Ran, sent: Ran, kind: Kind): { saves: number; leaves: boolean } | Verdict {
  const [o, s] = [official, sent].map((r) => ('failed' in r ? undefined : r.parts.at(-1)))
  // Where the official one does not get to the end, nobody knows about the rest of the other.
  const ends = o && (o.over ? !GAVE_UP.includes(o.stop) : o.detail === LAST_SCENE)
  if ('failed' in official || !ends || official.parts.length < official.of) return unsure('official')
  if ('failed' in sent) return unsure(sent.failed === 'silent' ? 'play' : sent.failed)
  if (!s) return unsure('cut')
  // An official file can die on purpose, because that is faster. That one may be in here too.
  const fine = official.parts.flatMap((p) => p.deaths.map(([room]) => room))
  for (const [room, frame] of sent.parts.flatMap((p) => p.deaths)) {
    const n = fine.indexOf(room)
    if (n < 0) return { is: 'dead', room, frame }
    fine.splice(n, 1)
  }
  if (
    s.stop !== o.stop ||
    s.detail !== o.detail ||
    sent.parts.length < sent.of ||
    (!o.over && s.room !== o.room)
  )
    return GAVE_UP.includes(s.stop) ? { is: 'unfinished', room: s.room } : unsure('beyond', s.room)
  if (!o.over && s.rest !== o.rest) return unsure('scene')
  const starts = (r: typeof sent) => r.parts.map((p) => p.start).join()
  if (starts(sent) !== starts(official)) return unsure('parts')
  const gained = (what: 'file' | 'chapter' | 'leaves') => {
    const total = (r: typeof sent) => r.parts.reduce((n, p) => n + p[what], 0)
    return total(official) - total(sent)
  }
  return { saves: gained(kind === '文件计时' ? 'file' : 'chapter'), leaves: gained('leaves') < 0 }
}
/** The file against the official one it was made from. `says`: how many frames faster it is by what is written in
 *  the two. `had`: how many of these our file has already, for one that was made on that. Only the rest is told. */
export function verdict(official: Ran, sent: Ran, says: number, kind: Kind, had = 0): Verdict {
  const g = gain(official, sent, kind)
  if ('is' in g) return g
  // It can skip a scene or carry her to a door. The game allows that and the community does not.
  if (g.saves === says && g.leaves) return unsure('leaves')
  return g.saves === says && says > 0
    ? { is: 'passed' }
    : { is: 'off', says: says - had, saves: g.saves - had }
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
  official: '官方版的这一章，模拟器自己也放不到底，没法比',
  parts: '出图再进的地方和官方版不一样，模拟器比不了',
  leaves: '保存并退出的次数比官方版多，社区不收这样省的帧，要管理员看',
  scene: '结尾那一段的按键和官方版不一样，模拟器放不了那一段，要管理员看',
  beyond: '后面的内容模拟器还放不了',
  kept: '网站记下来的和文件对不上',
}
/** The only sentences that come of what a program said. A room is let through when it looks like the name of one. */
export function told(v: Verdict): string {
  const at = (room?: string) => (room && /^[\w-]{1,30}$/.test(room) ? room : '')
  switch (v.is) {
    case 'passed':
      return '从头放到尾，没死，计时对得上'
    case 'dead':
      return at(v.room) ? `死在 ${at(v.room)}，进房后第 ${v.frame} 帧` : '半路死了'
    case 'unfinished':
      return `按键放完了，没到结尾${at(v.room) && `，停在 ${at(v.room)}`}`
    case 'off':
      return `文件里写的是快 ${v.says} 帧，放出来${v.saves > 0 ? `快 ${v.saves} 帧` : v.saves ? `慢 ${-v.saves} 帧` : '一样快'}`
    case 'refused':
      return v.say.replace(/。$/, '').slice(0, 300)
    case 'unsure':
      return `${v.room && at(v.room) ? `放到 ${at(v.room)}，` : ''}${WHY[v.why]}`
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
    made = await fromFile(text, row.chapter, { ...known, on })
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
/** The text, if it is what its checksum says and no longer than the site takes. */
function unpack(body: Buffer | null, sha: string) {
  try {
    const text = gunzipSync(body!, { maxOutputLength: LIMITS.file })
    return hash(text) === sha ? text.toString() : undefined
  } catch {
    return undefined
  }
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
