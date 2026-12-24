// The files of the official repository that have a page here, of every kind: how long each takes today, when
// that last changed, and what a whole run is put together from. Only the official side: what was found here
// is in next.ts, for the 25 chapters.
import type { Pool } from 'pg'
import type { FileHead, FilePage, FileStep } from '../next/api.js'
import { BASELINES, baseline, type Baseline } from '../next/baselines.js'
import { moment, type Now, type Step } from './next-official.js'
import { there } from './next-view.js'

type File = { b: Baseline; now: Omit<Now, 'rooms'>; steps: FileStep[]; updated: string }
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
    pool.query<{ id: string; now: File['now']; steps: Step[] }>(
      "select chapter as id,now-'rooms' as now,steps from atelier_next.official where chapter=any($1)",
      [all],
    ),
  ])
  const found = new Map(
    rows.map(({ id, now, steps }): [string, File] => [
      id,
      {
        b: baseline(id)!,
        now,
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

export function fileHead(origin: string, { b, now, steps, updated }: File): FileHead {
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
  }
}
export const filePage = (origin: string, f: File): FilePage => ({
  ...fileHead(origin, f),
  steps: f.steps,
  ...(f.now.parts && { parts: partsOf(f) }),
  reads: f.now.reads.flatMap((path) => BY_PATH.get(path)?.id ?? []),
})
