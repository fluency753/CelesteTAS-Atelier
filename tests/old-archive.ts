// An archive of the old site for the tests: one chapter on one page and one that has a page for every room.
// All of it is made up. What made the real one is in the code under the tag old-site.
import { gzipSync } from 'node:zlib'
import type { Pool } from 'pg'
import type { Archive, ArchivePart, OldBase, OldChange, OldPlace } from '../next/api.js'
import { hash } from '../server/core.js'

const time = '2026-12-20T10:00:00.000Z'
const change = (id: string, room: string, more: Partial<OldChange> = {}): OldChange => ({
  id,
  file: `${room}/${id}.tas`,
  sha256: hash(id),
  by: 'Lin',
  time,
  advantage: '第一次接触的位置比对照更有利。',
  blocker: '第二次抓跳仍然差一点距离。',
  source: 'sim',
  input_delta: -1,
  edits: [{ room, start: 9, before: ['4,R,J'], after: ['3,J', '1,K'], above: ['8,R'], below: ['12'] }],
  ...more,
})
const place = (id: string, room: string, changes: OldChange[]): OldPlace => ({
  ...{ id, room, title: `${room} · 提前出泡后保住移动块借速`, by: 'Lin', time, changes },
  reviews: [{ id: 'r_' + id, grade: 'A', reason: '可以先复查第一次碰墙时的速度。', by: 'Kai', time }],
})
const base = (id: string, more: Partial<OldBase> = {}): OldBase => ({
  ...{ id, sha256: hash(id), time: '0:52.700', frames: 3100, source: 'Synthetic fixture / CC0' },
  ...more,
})
const PARTS: Record<string, ArchivePart> = {
  '4a': {
    chapter: '4A',
    bases: [base('b_1')],
    places: [
      place('o_1', 'd-02', [change('c_1-a', 'd-02'), change('c_1-b', 'd-02', { input_delta: 2 })]),
      place('o_2', 'd-03', [change('c_2', 'd-03')]),
    ],
  },
  ...Object.fromEntries(
    ['01', '02'].map((room) => [
      '1a-' + room,
      {
        chapter: '1A',
        room,
        bases: [base('b_2', { commit: '0123abcd', patched: true })],
        places: [place('o_3-' + room, room, [change('c_3-' + room, room)])],
      },
    ]),
  ),
}
const count = (places: OldPlace[]) => ({
  changes: places.reduce((n, p) => n + p.changes.length, 0),
  places: places.length,
  reviews: places.reduce((n, p) => n + p.reviews.length, 0),
})
const chapters: Archive['chapters'] = ['1A', '4A'].map((id) => {
  const mine = Object.entries(PARTS).filter(([, p]) => p.chapter === id)
  const url = id.toLowerCase() + '.zip'
  return {
    ...{ id, bases: mine[0][1].bases, tas: { url, bytes: 0 } },
    ...count(mine.flatMap(([, p]) => p.places)),
    parts: mine.map(([part, { room, places }]) => ({
      ...{ id: part, ...(room && { room }), url: part + '.json' },
      ...count(places),
    })),
  }
})
const ids = Object.fromEntries(
  Object.entries(PARTS).map(([id, p]) => [
    id,
    p.places.flatMap((x) => [x.id, ...x.changes.map((c) => c.id)]),
  ]),
)
const all = Object.values(PARTS).flatMap((p) => p.places)
const index: Archive = {
  about: '旧版网站的内容，只读。',
  until: time,
  ...count(all),
  ids: 'ids.json',
  chapters,
}
/** Whatever is in a .zip, the site only hands it out. */
export const ZIP = Buffer.from('PK\x03\x04 not really one')

export async function archived(db: Pool) {
  const json = Object.entries({ ...PARTS, ids, index }).map(([name, d]): [string, string, Buffer] => {
    const text = JSON.stringify(d)
    return [name + '.json', hash(text), gzipSync(text)]
  })
  const files = [...json, ...chapters.map((c) => [c.tas.url, hash(c.id), ZIP] as const)]
  for (const file of files)
    await db.query('insert into atelier_archive.files(name,sha,body) values ($1,$2,$3)', [...file])
  return { index, parts: PARTS, names: files.map(([name]) => name).sort() }
}
