// The files of the official repository that have a page here, of every kind: how long each takes today, when
// that last changed, and what a whole run is put together from. Also which of the changes found here each of
// them has: next.ts knows those.
import type { Pool } from 'pg'
import type { FileHead, FilePage, FileStep, OfficialBatch, Share } from '../next/api.js'
import { BASELINES, baseline, type Baseline } from '../next/baselines.js'
import { clock, roomOf, type Fingerprint } from '../next/core.js'
import type { Brief, Other, Ours, Pack } from './next-data.js'
import { REPOSITORY, moment, type Now, type Step } from './next-official.js'
import { fileUrl, there } from './next-view.js'

type File = {
  b: Baseline
  now: Omit<Now, 'rooms'>
  steps: FileStep[]
  updated: string
  /** Room and fingerprint. */
  rooms: Fingerprint[]
  /** Where the last room begins: file and line. */
  end: string
}
export type Files = Map<string, File>

/** When the commits were made that a page tells the time of: those that changed how long a file takes, and its
 *  newest one. */
export async function dates(pool: Pool, ids: string[]) {
  const { rows } = await pool.query<{ sha: string; date: string }>(
    `with o as (select now,steps,history from atelier_next.official where chapter=any($1))
     select v->>3 as sha,v->>0 as date from o,jsonb_array_elements(history->'v') v where v->>3 in
       (select s->>4 from o,jsonb_array_elements(steps) s union all select now->>'commit' from o)`,
    [ids],
  )
  const found = new Map(rows.map((r) => [r.sha, r.date]))
  return (sha: string) => moment(found.get(sha)!)
}

export async function files(pool: Pool): Promise<Files> {
  const all = BASELINES.map((b) => b.id)
  const [at, { rows }] = await Promise.all([
    dates(pool, all),
    pool.query<Pick<File, 'now' | 'rooms' | 'end'> & { id: string; steps: Step[] }>(
      `select chapter as id,now-'rooms' as now,steps,
         array(select jsonb_build_array(r->0,r->1) from jsonb_array_elements(now->'rooms') r) as rooms,
         concat(now->'rooms'->-1->2,now->'rooms'->-1->3) as end
       from atelier_next.official where chapter=any($1)`,
      [all],
    ),
  ])
  const found = new Map(
    rows.map(({ id, now, steps, rooms, end }): [string, File] => [
      id,
      {
        b: baseline(id)!,
        now,
        rooms,
        end,
        steps: steps.map(([, by, frames, change, commit]) => ({
          ...{ date: at(commit), by, frames, change },
          commit,
        })),
        updated: at(now.commit),
      },
    ]),
  )
  for (const f of found.values()) f.steps = traced(f, found)
  return new Map(all.filter((id) => found.has(id)).map((id) => [id, found.get(id)!]))
}

const BY_PATH = new Map(BASELINES.map((b) => [b.path, b]))
/** What a whole run plays, in its order. Where it goes to the map and back in the middle of a file, that is
 *  still one piece. `from` and `to` are rooms, and stand only where it is not the whole file. */
function partsOf({ now }: File) {
  const out: NonNullable<FilePage['parts']> = []
  const room = (label: string) => /^lvl_(.+)$/i.exec(label)?.[1]
  for (const [path, from, to] of now.parts ?? []) {
    const id = BY_PATH.get(path)?.id
    if (!id) continue
    const last = out.at(-1)
    if (last?.id === id && !last.to) last.to = room(to)
    else out.push({ id, from: room(from), to: room(to) })
  }
  return out
}

/** A whole run gets faster by what it is put together from, and then a program writes down its new time. Which
 *  files did it, and who: worked out from what changed in them since, and said only where one answer adds up
 *  to what the run saved. Not all of it has to be in there: a run can play half of a file. */
function traced(f: File, all: Files): FileStep[] {
  const parts = [...new Set(partsOf(f).map((p) => p.id))].flatMap((id) => all.get(id) ?? [])
  return f.steps.map((s, i) => {
    if (!i || s.by) return s
    const since = f.steps[i - 1].date
    const found = parts.flatMap(({ b, steps }) =>
      steps.flatMap((x, k) =>
        k && x.change && x.by && x.date > since && x.date <= s.date ? [{ ...x, id: b.id }] : [],
      ),
    )
    if (!found.length || found.length > 12) return s
    const adds = (list: typeof found) => list.reduce((n, x) => n + x.change, 0) === s.change
    const some = (set: number) => found.filter((_, k) => (set >> k) & 1)
    const fits = adds(found)
      ? [found]
      : Array.from({ length: 2 ** found.length }, (_, set) => some(set)).filter(
          (list) => list.length && adds(list),
        )
    // Two files of one chapter can have the same find. Then it is one answer, whichever of them it was.
    const names = (list: typeof found) => [...new Set(list.flatMap((x) => x.by.split('、')))]
    const answers = new Set(fits.map((list) => [...new Set(list.map((x) => x.id[0] + x.by))].sort().join()))
    if (answers.size !== 1) return s
    const through = parts.map(({ b }) => b.id).filter((id) => fits.flat().some((x) => x.id === id))
    return { ...s, by: names(fits[0]).join('、'), through }
  })
}

/** The rooms a file plays, with their keys. A whole run plays those of other files. */
function played(f: File, all: Files): Set<string> {
  const keys = (list: Fingerprint[]) => list.map((r) => r.join('|'))
  if (!f.now.parts) {
    // The last room of a chapter goes on in many files, back to the map. What is ahead of that is the same.
    const own = f.b.of === undefined ? undefined : all.get(f.b.of)
    return new Set(keys([...f.rooms, ...(own && own.end === f.end ? own.rooms.slice(-1) : [])]))
  }
  return new Set(
    f.now.parts.flatMap(([path, from, to]) => {
      const part = all.get(BY_PATH.get(path)?.id ?? '')
      if (!part) return []
      if (part.now.parts) return [...played(part, all)]
      const at = (label: string) => {
        const room = /^lvl_(.+)$/i.exec(label)?.[1]
        return part.rooms.findIndex(([r]) => r === room || r.startsWith(room + ' ('))
      }
      // At any other label it goes to the map, somewhere in a room. It does not play all of that one.
      const half = (label: string) => part.now.labels?.[label.toLowerCase()] ?? -1
      const [start, end] = [Math.max(at(from), half(from) + 1), Math.max(at(to), half(to))]
      return keys(part.rooms.slice(start, end < 0 ? undefined : end))
    }),
  )
}
/** What was found in the chapters, or in another file, and is of use in a file of another kind too: every room it
 *  changes is played there with the same keys. `earlier`: what was in it when it was played before that, without
 *  what is new in the file itself. */
export function ours(
  f: File,
  all: Files,
  entries: Brief[],
  own?: Other,
  earlier: string[] = [],
): NonNullable<FileHead['ours']> {
  const rooms = played(f, all)
  const fits = entries.filter((e) => e.before.every((r) => rooms.has(r.join('|'))))
  const ready = fits.filter((e) => e.status !== 'lead')
  // A chapter gets faster, and nobody writes the new time into a file that plays it: then what the official one
  // took when it was played is right. Later a lower one can be written there.
  const theirs = Math.min(f.now.frames, own?.run?.official ?? f.now.frames)
  const faster_by = Math.max(0, own?.run ? theirs - own.run.frames : 0)
  // Some of these change a room of which this file plays only a part. So its keys are not the same.
  // Where it is not faster, a -0f can still be in it.
  const done = entries.filter((e) => own?.with.includes(e.id) && (faster_by || e.by_room))
  const stuck = entries.filter((e) => own?.not.includes(e.id))
  const open = (e: Brief) => !done.includes(e) && !stuck.includes(e) && !own?.gone?.includes(e.id)
  /** What is new in the file itself ran in there before it was put together with what is from the chapters. */
  const alone = (e: Brief) => e.chapter === f.b.id && e.status === 'verified' && ready.includes(e)
  const apart = entries.filter((e) => open(e) && (earlier.includes(e.id) || alone(e)))
  const waiting = ready.filter((e) => open(e) && !apart.includes(e))
  const leads = fits.filter((e) => e.status === 'lead' && !e.done_by)
  const state = faster_by
    ? 'faster_than_official'
    : apart.length + waiting.length
      ? 'changes_waiting'
      : stuck.length || leads.length
        ? 'leads_only'
        : 'nothing_yet'
  const ids = (list: Brief[]) => list.map((e) => e.id)
  const { frames, at: date } = own?.run ?? { frames: 0, at: '' }
  return {
    ...{ state, faster_by },
    run: faster_by ? { time: clock(frames), frames, date } : null,
    ...(faster_by && theirs < f.now.frames && { official: { time: clock(theirs), frames: theirs } }),
    ...{ done: ids(done), apart: ids(apart), waiting: ids(waiting), stuck: ids(stuck), leads: ids(leads) },
  }
}

/** Frames that two have in common are written down for one of them. Then the other one stands there with none, and this
 *  tells with which one they are. That one has all of its rooms, and in one of them the same keys became the same keys.
 *  Of one that is not in there with every room nothing is said: a part of it can save nothing. */
function countedWith(x: Share, all: Share[], known: Map<string, Brief>) {
  const e = known.get(x.id ?? '')
  if (x.frames || !e?.frames || !e.rooms.every((r) => x.rooms.includes(r))) return undefined
  const was = new Map(e.before)
  const found = all.filter((y) => {
    const other = known.get(y.id ?? '')
    if (!other || y.frames < e.frames || !x.rooms.every((r) => y.rooms.includes(r))) return false
    if (!(x.through ?? []).every((f) => y.through?.includes(f))) return false
    const [from, to] = [new Map(other.before), new Map(other.after)]
    return e.after?.some(([r, h]) => h !== was.get(r) && to.get(r) === h && from.get(r) === was.get(r))
  })
  return found.length === 1 ? found[0].id : undefined
}
/** Where the frames of a file come from, as long as they add up to what its page says at the top: the official one can
 *  have become faster since it was played. What was in it and has no frames of its own there saved none. */
export function sharesOf(
  entries: Brief[],
  { shares: all, run }: Partial<Other> = {},
  found?: FileHead['ours'],
): FilePage['shares'] {
  if (!all || !found?.run || found.run.frames !== run?.frames) return undefined
  if (all.reduce((n, x) => n + x.frames, 0) !== found.faster_by) return undefined
  const known = new Map(entries.map((e) => [e.id, e]))
  const rest = found.done.filter((id) => !all.some((x) => x.id === id))
  return [
    // One that the list has no more stays as a place, for the sum.
    ...all.map(({ id, ...x }) => ({ ...(id && known.has(id) && { id }), ...x })),
    ...rest.map((id) => ({ id, rooms: known.get(id)!.rooms, frames: 0 })),
  ].map((x: Share) => {
    const within = countedWith(x, all, known)
    return within ? { ...x, within } : x
  })
}

export function fileHead(
  origin: string,
  { b, now, steps, updated }: File,
  found?: FileHead['ours'],
): FileHead {
  const last = steps.at(-1)
  return {
    id: b.id,
    kind: b.kind,
    name: b.short,
    name_zh: b.name,
    chapter: b.of,
    trip: b.trip,
    time: now.time || null,
    frames: now.time ? now.frames : null,
    timing: now.time ? now.kind : null,
    date: last?.date ?? null,
    by: last?.by ?? '',
    through: last?.through,
    change: last && steps.length > 1 ? last.change : null,
    updated,
    commit: now.commit,
    ...there(b.path),
    json: `${origin}/api/next/official/${b.id.toLowerCase()}.json`,
    ours: found,
  }
}
/** What the official repository did after a moment: a batch for each commit that changed how long a file takes,
 *  or how it is played in the same time. */
export async function since(pool: Pool, all: Files, from: string): Promise<OfficialBatch[]> {
  // `own`: the file itself is another one, and not only one that it reads. Days without an offset are not in
  // the time of the database, so what is on the edge is looked at again below.
  const { rows } = await pool.query<{
    id: string
    commit: string
    date: string
    who: string
    frames: number | null
    own: boolean
    rooms: string[] | null
  }>(
    `with o as materialized
       (select chapter as id,history->'h' as h,history->'v' as v from atelier_next.official where chapter=any($1)),
     x as (select id,h,e.v,o.v->(n::int-2) as was from o,jsonb_array_elements(o.v) with ordinality e(v,n)
       where n>1 and (e.v->>0)::timestamptz>$2::timestamptz-interval '1 day')
     select id,v->>3 as commit,v->>0 as date,v->>1 as who,(v->>2)::int as frames,
       split_part(v->>6,'-',1)<>split_part(was->>6,'-',1) as own,
       (select jsonb_agg(h->k::int order by i) from jsonb_array_elements_text(v->5) with ordinality r(k,i)
         where not was->5 @> k::jsonb) as rooms from x`,
    [[...all.keys()], from],
  )
  const order = [...all.keys()]
  const time = (frames: number) => ({ time: clock(frames), frames })
  const out = new Map<string, OfficialBatch>()
  for (const row of rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))) {
    const { id, commit, who, own, rooms } = row
    const at = moment(row.date)
    const { b, steps } = all.get(id)!
    const step = steps.find((s, i) => i && s.commit === commit)
    const frames = step?.frames ?? row.frames
    if (at <= from || !frames || !(step?.change || (own && rooms))) continue
    const url = `https://github.com/${REPOSITORY}/commit/${commit}`
    const batch = out.get(commit) ?? { at, by: who, commit, url, files: [] }
    batch.files.push({
      id,
      name: b.short,
      was: time(frames - (step?.change ?? 0)),
      now: time(frames),
      rooms: b.kind === 'full' ? [] : (rooms ?? []).map((key) => roomOf(key)[0]),
    })
    out.set(commit, batch)
  }
  return [...out.values()].sort((x, y) => y.at.localeCompare(x.at))
}
const packed = (origin: string, id: string, { sha, name, bytes, files, commit }: Pack) => ({
  url: `${origin}/api/next/official/${id.toLowerCase()}.zip?sha=${sha.slice(0, 12)}`,
  ...{ name, bytes, files, sha256: sha, commit },
})
export const filePage = (
  origin: string,
  f: File,
  found?: FileHead['ours'],
  own?: Ours,
  zip?: Pack,
  shares?: FilePage['shares'],
): FilePage => ({
  ...fileHead(origin, f, found),
  ...(shares && { shares }),
  ...(own && { file: { url: fileUrl(origin, own), name: own.name, needs: own.reads } }),
  ...(zip && { zip: packed(origin, f.b.id, zip) }),
  steps: f.steps,
  ...(f.now.parts && { parts: partsOf(f) }),
  reads: f.now.reads.flatMap((path) => BY_PATH.get(path)?.id ?? []),
})
