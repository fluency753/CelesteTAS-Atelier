// The picture of a file that a visitor sent in, right after it was let in: the way through its rooms, made by a program
// in the cloud and cut like the routes of a sync. Once a sync brings those of the file, they are shown instead. The keys
// that came with a lead are drawn as well, up to where she dies. Nobody played those before.
import { gunzipSync } from 'node:zlib'
import type { PoolClient } from 'pg'
import { CHAPTERS } from '../next/chapters.js'
import { flat, split } from '../next/core.js'
import { check, hash } from './core.js'
import type { Known } from './next-check.js'
import type { Brief, Detail, TrackInfo } from './next-data.js'
import { officialText } from './next-official.js'
import { cut, kept, mapOf, type RoomMap, type Track } from './next-routes.js'

type Rows = <T>(sql: string, values?: unknown[]) => Promise<T[]>
/** `sha`: the first twelve of it, by which routes go. */
export type Drawn = { sha: string; d: TrackInfo; pieces: Buffer[] }

/** What visitors may see of them: those of files that are in the list. */
export const DRAWN = 'atelier_desk.drawn w join atelier_desk.listed l on l.id=w.id'
/** Whether there is one of a file already, by its whole SHA-256. */
export const IS_DRAWN = `select exists(select from atelier_next.tracks where sha=left($1,12))
  or exists(select from atelier_desk.drawn where sha=left($1,12)) as yes`
/** Takes away the one of a file that is no longer in the list, or without `id` all that a sync has brought since. */
export async function undraw(sql: Pick<PoolClient, 'query'>, id?: string) {
  // A database can be one that did not get this table yet.
  const { rows } = await sql.query("select to_regclass('atelier_desk.drawn') is not null as ok")
  if (!rows[0].ok) return
  if (id) await sql.query('delete from atelier_desk.drawn where id=$1', [id])
  else await sql.query('delete from atelier_desk.drawn where sha in (select sha from atelier_next.tracks)')
}
/** Of the chapters. The program does not know the starts of the others. A lead need not have come with a file. */
export const canDraw = (r: { stage: string; chapter: string; sha: string | null }) =>
  r.stage === 'listed' && !!r.sha && CHAPTERS.includes(r.chapter)

/** The question for the cloud, and how the answer becomes what is stored. */
export async function drawing(
  { chapter, sha, body, entry }: { chapter: string; sha: string; body: Buffer; entry: Brief & Detail },
  known: Pick<Known, 'history' | 'github'>,
  rows: Rows,
) {
  const o = await officialText(known.github, await known.history(chapter), entry.base.commit)
  const lines = flat(split(gunzipSync(body).toString()), o.reads, o.path)
  // What comes before the first label has no name to ask for.
  const rooms = entry.before.map(([room]) => room).filter(Boolean)
  const lead = entry.status === 'lead'
  // With `lead` it stops where she dies, and has only the rooms that she gets to.
  const ask = { chapter, tas: lines.map(([l]) => l).join('\n'), rooms, ...(lead && { lead }) }
  async function store(track: Track): Promise<Drawn> {
    const names = [...new Set([...track.房间.map(([name]) => name), ...Object.keys(track.mv)])]
    const maps = await rows<{ room: string; body: Buffer }>(
      'select room,body from atelier_next.maps where chapter=$1 and room=any($2)',
      [chapter, names],
    )
    const all = cut(
      track,
      lines,
      new Map(maps.map((m) => [m.room, asMap(JSON.parse(gunzipSync(m.body).toString()))])),
      lead,
    )
    const { d, pieces, lost } = kept(all, rooms)
    check(pieces.length > 0, 'NOTHING_DRAWN', 500)
    // Somebody's browser keeps a piece for a while. Drawn in another way it has another address.
    const made = 'cloud-' + hash(Buffer.concat(pieces)).slice(0, 12)
    const info = {
      made,
      source: 'atelier' as const,
      frames: track.总计时,
      ...d,
      ...(lead && { without: lost }),
    }
    return { sha: sha.slice(0, 12), d: info, pieces }
  }
  return { ask, store }
}
/** What the site has of the map of a room, as it was before it was cut for that. */
export const asMap = (m: ReturnType<typeof mapOf>): RoomMap => ({
  ...m,
  ents: m.ents.map((e) => ({ ...e, id: +e.id.slice(e.id.lastIndexOf('#') + 1) })),
})
