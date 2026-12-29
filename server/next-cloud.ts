// The simulator in the cloud: a program of its own, on an address of its own, that plays a file beside the official
// one it was made from. It has no way into the database, and nothing of it is in this repository. Two settings say
// where it is and hold the secret it wants to hear. Without one of them the site is what it is without all this,
// and files wait for the computer of whoever looks after it (scripts/next-judge.ts).
import { basename } from 'node:path'
import { z } from 'zod'
import { fingerprints, flat, rooms, split, times } from '../next/core.js'
import { CLOUD, type Event } from '../next/desk.js'
import { Problem } from './core.js'
import { again, framesNow, type Known } from './next-check.js'
import type { Brief, Detail } from './next-data.js'
import { apply, diff, type Files } from './next-diff.js'
import type { Track } from './next-routes.js'
import { officialText, roomsNow, type Text } from './next-official.js'
import {
  Answer,
  asPlayed,
  counted,
  gain,
  lacks,
  ready,
  retime,
  verdict,
  type Ran,
  type Retimed,
  type Unsure,
  type Verdict,
  type Waiting,
} from './next-verdict.js'

export type Cloud = { url: string; key: string }
/** From the environment, as somebody pasted it there. */
export function cloudOf(env: Record<string, string | undefined>): Cloud | undefined {
  const [url, key] = [env.JUDGE_URL?.trim(), env.JUDGE_KEY?.trim()]
  return url && key ? { url, key } : undefined
}

/* ---------- one question ---------- */
/** How long somebody waits for all of it, and the most that one question can take: it stops by itself then, so that is
 *  what one that nobody answered counts for. All of them together may take so much of the processor in a day. All in
 *  milliseconds. */
export const PATIENCE = 60_000
export const LOST = 40_000
export const A_DAY = 120_000
/** The same for the picture of a file that was let in: how long somebody waits for it, and the most that it takes.
 *  It is nice to have, so it leaves enough of the day to play one more file. */
export const DRAWING = { patience: 30_000, lost: 25_000, a_day: A_DAY - LOST }

/** Goes on with something after the answer is out. The host may not be able to: then this ends with the work, and the
 *  answer waits for it. The work itself never throws. */
export type Later = (work: () => Promise<void>) => Promise<void> | void

export type Question = { chapter: string; lines: string[]; official: Text & { path: string } }
/** Both files as they were played, and by which version. */
export type Played = { official: Ran; sent: Ran; sim: string }
/** `took`: of the processor, in milliseconds. `why`: for the log, when there is nothing to go by. */
export type Reply = { took: number; played?: Played; why?: string }

const Server = z.object({ ms: z.number().nonnegative(), waited_ms: z.number().nonnegative() })
const Said = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    runs: z.object({ official: Answer, sent: Answer }),
    server: Server,
    version: z.object({ commit: z.string().regex(/^[\w.-]{1,40}$/) }),
  }),
  z.object({ ok: z.literal(false), failed: z.enum(['cut', 'play', 'memory', 'time']), server: Server }),
])
/** One question to a program in the cloud. `lost`: what it counts for when nobody answers. Never throws, and what it
 *  says has neither the secret nor anything of the file in it. */
async function ask<T extends { server: z.infer<typeof Server> }>(
  { key }: Cloud,
  url: string | URL,
  body: object,
  shape: z.ZodType<T>,
  lost: number,
  signal: AbortSignal,
): Promise<{ took: number; data?: T; why?: string }> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      ...{ body: JSON.stringify(body), signal, redirect: 'error' },
    })
    // Turned away at the door, it was not played.
    if (!res.ok) return { took: res.status < 500 ? 0 : lost, why: `status ${res.status}` }
    const said = shape.safeParse(await res.json())
    if (!said.success) return { took: lost, why: 'an answer nobody understands' }
    const { ms, waited_ms } = said.data.server
    return { took: Math.max(0, Math.ceil(ms - waited_ms)), data: said.data }
  } catch {
    return { took: lost, why: signal.aborted ? 'too late' : 'no answer' }
  }
}
export async function put(cloud: Cloud, q: Question, signal: AbortSignal): Promise<Reply> {
  const text = (lines: string[]) => lines.join('\n')
  const [sent, official] = [q.lines, q.official.lines].map((l) => asPlayed(q.chapter, l, q.official))
  // A part it reads can name the chapter itself. There the two stand, each in its turn.
  const reads = Object.entries(official.reads)
    .map(([path, lines]) => [basename(path), text(lines)])
    .filter(([name]) => name !== q.chapter + '.tas')
  const body = {
    ...{ chapter: q.chapter, tas: text(sent.lines), base: text(official.lines) },
    ...(reads.length > 0 && { reads: Object.fromEntries(reads) }),
  }
  const { took, data, why } = await ask(cloud, cloud.url, body, Said, LOST, signal)
  if (!data) return { took, why }
  if (!data.ok) return { took, why: data.failed }
  return { took, played: { ...data.runs, sim: CLOUD + data.version.commit } }
}

const Drew = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    route: z.looseObject({ 格式: z.literal('celeste-route/2') }),
    /** Of a lead only: where she died, and which rooms she did not get to. */
    lead: z.looseObject({ missed: z.array(z.string()) }).optional(),
    server: Server,
  }),
  z.object({ ok: z.literal(false), failed: z.string().max(40).default('?'), server: Server }),
])
/** The route through some rooms, by their labels in the file, which comes with all that it reads written out. The
 *  program for that is beside the one that plays files. */
export async function route(
  cloud: Cloud,
  q: { chapter: string; tas: string; rooms: string[]; lead?: boolean },
  signal: AbortSignal,
): Promise<{ took: number; track?: Track; why?: string }> {
  const { took, data, why } = await ask(cloud, new URL('route', cloud.url), q, Drew, DRAWING.lost, signal)
  if (!data) return { took, why }
  if (!data.ok) return { took, why: data.failed }
  // One that does not know leads goes on where she is dead.
  if (q.lead && !data.lead) return { took, why: 'knows no leads' }
  return { took, track: data.route as unknown as Track }
}

/* ---------- what came of it ---------- */
/** `later`: nobody knows anything about the file now, and nothing is written down. The other simulator plays it.
 *  `passed`: it holds, and what it saves in ours has to be counted elsewhere. */
export type Outcome =
  | { is: 'later' }
  | { is: 'tried'; v: Verdict; sim: string }
  /** `right`: the file with the time that it takes, where it had another one. */
  | { is: 'passed'; sim: string; entry?: Entry; right?: Retimed }
type Entry = Brief & Detail
/** Without an answer: there is none to be had now. */
export type Player = (q: Question) => Promise<Played | undefined>

/** For these somebody has to look at the file. The others are about the simulator, or for the other one to say. */
const FOR_PEOPLE: (Unsure | 'glitch')[] = ['leaves', 'scene', 'beyond', 'parts', 'glitch']
export async function judged(row: Waiting & { log: Event[] }, known: Known, play: Player): Promise<Outcome> {
  const r = await ready(row, known)
  if ('is' in r) return { is: 'later' }
  const { lines, official } = r
  const { chapter, base } = r.made.entry
  const played = await play({ chapter, lines, official })
  if (!played) return { is: 'later' }
  let v = verdict(chapter, played.official, played.sent, r.says, base.timing, r.had)
  const right = v.is === 'mistimed' ? await retime(row, r, v, known) : undefined
  if (right) v = { is: 'passed' }
  const { made } = right ?? r
  if (v.is === 'unsure' && !FOR_PEOPLE.includes(v.why)) return { is: 'later' }
  if (v.is !== 'passed') return { is: 'tried', v, sim: played.sim }
  const entry = await worth(again(made, row.d.entry), lines, known, play).catch((e) => {
    if (e instanceof Problem) return undefined // GitHub does not answer. It holds all the same.
    throw e
  })
  return { is: 'passed', sim: played.sim, entry, right }
}

/** What it is put into: our file of today, or the official one where there is none. A file of another kind can also
 *  have what was found in the chapters and nothing of its own. Of that only the time is here, and what is in it. */
export async function bottom(chapter: string, known: Pick<Known, 'chapters' | 'others' | 'history'>) {
  const { now } = await known.history(chapter)
  const [ours] = known.chapters.get(chapter)?.ours ?? []
  const { run, with: has = [] } = known.others.get(chapter) ?? {}
  const real = framesNow(chapter, now, known)
  const frames = ours?.frames ?? Math.min(run?.frames ?? real, real)
  return {
    ours,
    now,
    real,
    has: ours || !run ? [] : has,
    into: ours ? { sha: ours.sha, frames } : { frames },
  }
}
/** The entry with what the file saves in ours. Nothing where that is not plain to see: ours plays these rooms in some
 *  other way by now, or it is no faster there. Then several ways to put the two together have to be played, and that
 *  is not done here. */
async function worth(entry: Entry, lines: string[], known: Known, play: Player): Promise<Entry | undefined> {
  const { chapter } = entry
  const { ours, now, real, has, into } = await bottom(chapter, known)
  // One of those that are in there already plays the same room.
  const taken = known.entries.filter((e) => has.includes(e.id)).flatMap((e) => e.after ?? [])
  if (taken.some(([room]) => entry.after!.some(([r]) => r === room))) return undefined
  // Made on that very file, so what was played is what ours becomes.
  if (ours ? entry.on?.sha === ours.sha : !entry.on && entry.base.text === now.text)
    return counted(entry, entry.rooms, entry.frames, into)

  const there = new Map(ours?.rooms ?? roomsNow(now))
  const before = entry.on?.keys ?? entry.before
  if (!before.every(([room, keys]) => there.get(room) === keys)) return undefined
  const commit = ours?.base.commit ?? now.commit
  const under = await officialText(known.github, await known.history(chapter), commit)
  const text = ours && (await known.file(ours.sha))
  const kind = ours?.timing ?? now.kind
  const official = times(under.lines)[kind]
  if ((ours && text === undefined) || !official) return undefined
  const file = { name: under.path, lines: text === undefined ? under.lines : split(text), reads: under.reads }
  const both = swapped(file, lines, new Map(entry.after))
  const played = both && (await play({ chapter, lines: both, official: under }))
  if (!played) return undefined
  const g = gain(chapter, played.official, played.sent, kind)
  if ('is' in g || g.leaves || lacks(chapter, played.official, played.sent)) return undefined
  const frames = g.saves - (ours ? (commit === now.commit ? real : official.frames) - ours.frames : 0)
  return frames > 0 ? counted(entry, entry.rooms, frames, into) : undefined
}
/** A file with these rooms the way another one plays them, and everything else as it was. Nothing when the two can
 *  not be told apart line by line, or when such a room is in a part that the file reads from somewhere else. */
function swapped(file: Files, lines: string[], after: Map<string, string>): string[] | undefined {
  try {
    const blocks = diff(file, lines).filter((b) => after.has(b.room))
    if (blocks.some((b) => b.file !== file.name)) return undefined
    const done = apply(file, blocks)
    const keys = (f: Files) => fingerprints(rooms(flat(f.lines, f.reads, f.name)))
    const want = keys(file).map(([room, h]) => [room, after.get(room) ?? h])
    return JSON.stringify(keys(done)) === JSON.stringify(want) ? done.lines : undefined
  } catch (e) {
    if (e instanceof Problem) return undefined
    throw e
  }
}
