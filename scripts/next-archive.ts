// The old site as files for reading: an index, the changes of every chapter with what was said about them,
// and their .tas files in one .zip per chapter. All of it is worked out from the old tables, so it can be
// made again at any time. What goes in is what the old site showed to everybody. What only its reviewers saw,
// and which account it was, stays out.
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Pool } from 'pg'
import type { Archive, ArchivePart, OldBase, OldChange, OldPlace } from '../next/api.js'
import { clock } from '../next/core.js'
import { hash } from '../server/core.js'
import { CHAPTERS, REPOSITORY } from '../server/next-official.js'
import { DB, type Row, type Store } from '../server/store.js'
import { Refused } from './next-build.js'
import { NOT_YET } from './next-desk.js'
import { unzip, zip, type Packed } from './zip.js'

const ABOUT =
  '旧版网站的内容，只读，不会再变。changes 是程序自动登记的改法，每一份都只比了一小段，没有一份确认过能让整章变快，' +
  '多半跑不到终点。试同一件事的归在一处，就是 places。reviews 是 AI 看过以后写的，grade 从高到低是 S、A、B、C、D。' +
  '每一份改好的整章 .tas 在那一章的压缩包里，file 是包里的路径，sha256 是它的指纹。' +
  'edits 写着改了哪里：start 是第几帧，从 1 数，before 换成 after，above 和 below 是前后几行。' +
  'source：sim 模拟器里看到的，native 实机里看到的，claim 没有验证。' +
  '有 AI 参与，按社区约定请不要提交到人类 TAS 仓库。时间都是 UTC。'
const README = (chapter: string, n: number, bases: OldBase[]) =>
  [
    `CelesteTAS Atelier 旧版归档，${chapter}，${n} 份`,
    '',
    '每一份都是整章的 .tas，按房间分文件夹，文件名是它在旧版里的编号。',
    '都是程序自动找的，只比了一小段，没有一份确认过能让整章变快，多半跑不到终点。',
    '有 AI 参与，按社区约定请不要提交到人类 TAS 仓库。',
    '',
    ...bases.map((b) => `改自 ${b.time}（${b.frames} 帧）的一版，${whence(b, chapter)}`),
    '每一份改了哪里、好在哪、还差什么，写在网站的归档页。',
    '',
  ].join('\r\n')

/** Only the address: files made by people are not handed out from here. */
const whence = (b: OldBase, chapter: string) =>
  b.commit
    ? `${b.patched ? '在官方文件上加了几处改动' : '就是官方文件'}：https://github.com/${REPOSITORY}/blob/${b.commit}/${chapter}.tas`
    : '不是官方仓库里的。'
/** The official file is named by its commit, and "+" is what was put in on top. */
const origin = (source: string): Pick<OldBase, 'commit' | 'patched'> => {
  const [, commit, more] = /^VampireFlower\/CelesteTAS @ ([0-9a-f]{7,40})\b(.*)/.exec(source) ?? []
  return commit ? { commit, ...(more.includes(' + ') && { patched: true }) } : {}
}

/** More changes than this, and a chapter has a page and a file for every room. */
const MOST = 1000
type File = { name: string; sha: string; body: Buffer }
/** What is inside, whatever the packing makes of it. */
const inside = (files: Packed[]) => hash(files.map((f) => `${f.name} ${hash(f.data)}`).join('\n'))
const json = (name: string, d: unknown): File => {
  const text = JSON.stringify(d)
  return { name: name + '.json', sha: hash(text), body: gzipSync(text, { level: 9 }) }
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const shown = (r: Row) => r.visibility === 'published'
type Dated = { id: string; time: string }
const early = (a: Dated, b: Dated) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id)
/** The named fields that are there. */
const some = (r: Row, ...names: string[]) =>
  Object.fromEntries(names.filter((k) => r[k] !== undefined && r[k] !== null).map((k) => [k, r[k]]))
const sum = (list: Counts[]) => ({
  changes: list.reduce((n, x) => n + x.changes, 0),
  places: list.reduce((n, x) => n + x.places, 0),
  reviews: list.reduce((n, x) => n + x.reviews, 0),
})
type Counts = Record<'changes' | 'places' | 'reviews', number>
const count = (places: OldPlace[]) =>
  sum(
    places.map((p) => ({
      changes: p.changes.length,
      places: 1,
      reviews: p.reviews.length,
    })),
  )

/** Every file of the archive. Each changed .tas is put together again and has to have its old SHA-256. */
export function gather(d: Store, most = MOST) {
  const group = (table: 'candidates' | 'reviews') =>
    Map.groupBy(d.rows(table).filter(shown).sort(early), (r) => String(r.opportunity))
  const [changes, reviews] = [group('candidates'), group('reviews')]
  const files: File[] = []
  const ids: Record<string, string[]> = {}
  const chapters: Archive['chapters'] = []
  let until = ''

  const projects = d.rows('projects').sort((a, b) => CHAPTERS.indexOf(a.map) - CHAPTERS.indexOf(b.map))
  for (const project of projects) {
    const tas: Packed[] = []
    const mine = d.rows('opportunities').filter((o) => o.project === project.id && changes.has(o.id))
    if (!mine.length) continue
    const bases = [...new Set(mine.flatMap((o) => changes.get(o.id)!.map((c) => String(c.baseline))))]
      .map((id) => d.get('baselines', id))
      .sort((a, b) => a.version - b.version)
    const place = (o: Row) => {
      const all = changes.get(o.id)!
      const { segments } = d.base(d.get('baselines', all[0].baseline))
      const at = segments.findIndex((s) => s.visit_id === o.visit_id)
      const room = segments[at]?.room ?? all[0].ranges[0].room
      const change = (c: Row): OldChange => {
        const { tas: text, diff } = d.materialize(c)
        const file = `${slug(room)}/${c.id}.tas`
        tas.push({ name: file, data: Buffer.from(text), time: c.time })
        const base = bases.findIndex((b) => b.id === c.baseline)
        return {
          id: c.id,
          file,
          sha256: c.result_sha256,
          by: c.name,
          time: c.time,
          advantage: c.advantage,
          blocker: c.blocker,
          ...some(c, 'next_step', 'tested_until'),
          source: c.source,
          ...(base && { base }),
          input_delta: c.input_delta,
          edits: diff.map((e) => ({
            room: e.room,
            start: e.start,
            before: e.before,
            after: e.insert,
            above: e.prefix.slice(-3),
            below: e.suffix.slice(0, 3),
          })),
          ...some(
            c,
            'scope',
            'advantage_types',
            'key_points',
            'tool',
            'model',
            'source_credit',
            'external_id',
          ),
          ...some(c, 'parent', 'actor_type'),
        }
      }
      const found: OldPlace = {
        id: o.id,
        room,
        title: o.title,
        by: o.name,
        time: o.time,
        ...some(o, 'tags', 'actor_type'),
        ...(o.status !== 'open' && { status: o.status }),
        reviews: (reviews.get(o.id) ?? []).map((r) => ({
          id: r.id,
          ...(r.candidate && { change: r.candidate }),
          grade: r.grade,
          reason: r.reason,
          by: r.name,
          time: r.time,
          ...some(r, 'basis', 'effort_hint', 'direction', 'input', 'model', 'actor_type'),
        })),
        changes: all.map(change),
      }
      return { at, found }
    }
    const places = mine
      .map(place)
      .sort((a, b) => a.at - b.at || a.found.title.localeCompare(b.found.title) || early(a.found, b.found))
      .map((p) => p.found)
    for (const p of places)
      for (const x of [p, ...p.reviews, ...p.changes]) if (x.time > until) until = x.time

    const id = project.map as string
    const about = bases.map((b): OldBase => ({
      id: b.id,
      sha256: b.sha256,
      time: clock(b.ticks),
      frames: b.ticks as number,
      source: b.source as string,
      ...origin(b.source as string),
    }))
    const split = count(places).changes > most
    const byRoom = split ? Map.groupBy(places, (p) => p.room) : new Map([['', places]])
    const parts = [...byRoom].map(([room, list]) => {
      const part = [slug(id), ...(split ? [slug(room)] : [])].join('-')
      if (ids[part]) throw new Refused(`${id} 有两间房的网址会一样：${room}`)
      ids[part] = list.flatMap((p) => [p.id, ...p.changes.map((c) => c.id)])
      const d: ArchivePart = { chapter: id, ...(split && { room }), bases: about, places: list }
      files.push(json(part, d))
      return { id: part, ...(split && { room }), ...count(list), url: part + '.json' }
    })
    const readme = README(id, tas.length, about)
    const all = [{ name: 'README.txt', data: Buffer.from('\uFEFF' + readme), time: until }, ...tas]
    files.push({ name: slug(id) + '.zip', sha: inside(all), body: zip(all) })
    chapters.push({ id, ...count(places), bases: about, tas: { url: slug(id) + '.zip', bytes: 0 }, parts })
  }
  files.push(json('ids', ids))
  // The site writes the whole addresses into it, and how big each .zip is.
  const index: Archive = { about: ABOUT, until, ...sum(chapters), ids: 'ids.json', chapters }
  files.push(json('index', index))
  return { files, index, closed: d.rows('candidates').length - index.changes }
}

/** What is there already, or null as long as the table is missing. */
async function have(db: Pool) {
  try {
    const { rows } = await db.query('select name,sha from atelier_archive.files')
    return new Map<string, string>(rows.map((r) => [r.name, r.sha]))
  } catch (e) {
    if (/^(42P01|3F000)$/.test((e as { code?: string }).code ?? '')) return null
    throw e
  }
}
/** Reads all of it back and holds it against the old tables, one file after the other. */
async function proof(db: Pool, from: Pool) {
  const { rows } = await db.query<{ name: string; body: Buffer }>(
    'select name,body from atelier_archive.files',
  )
  const files = new Map(rows.map((r) => [r.name, r.body]))
  const read = <T>(name: string) => JSON.parse(gunzipSync(files.get(name)!).toString()) as T
  const left = new Map<string, string>(
    (
      await from.query(
        "select id,encode(result,'hex') as sha from atelier.candidates where d->>'visibility'='published'",
      )
    ).rows.map((r) => [r.id, r.sha]),
  )
  const [want] = (
    await from.query<Counts>(`with open as (
        select id,opportunity from atelier.candidates where d->>'visibility'='published')
      select (select count(*) from open)::int as changes,
        (select count(distinct opportunity) from open)::int as places,
        (select count(*) from atelier.reviews where d->>'visibility'='published'
          and d->>'opportunity' in (select opportunity from open))::int as reviews`)
  ).rows
  const wrong: string[] = []
  const seen: Counts[] = []
  for (const chapter of read<Archive>('index.json').chapters) {
    const tas = new Map(unzip(files.get(chapter.tas.url)!).map((f) => [f.name, f.data]))
    for (const part of chapter.parts) {
      const { places } = read<ArchivePart>(part.url)
      seen.push(count(places))
      for (const c of places.flatMap((p) => p.changes)) {
        const file = tas.get(c.file)
        const sha = left.get(c.id)
        if (!file || !sha || hash(file) !== sha || c.sha256 !== sha) wrong.push(c.id)
        left.delete(c.id)
      }
    }
  }
  const got = sum(seen)
  const names = { changes: '改法', places: '机会', reviews: '评价' }
  const lines = Object.entries(names).map(([key, name]) => {
    const [a, b] = [got[key as keyof Counts], want[key as keyof Counts]]
    if (a !== b) wrong.push(`${name}少了`)
    return `  ${a === b ? '✓' : '✗'} ${name}：旧表 ${b}，归档 ${a}`
  })
  if (wrong.length || left.size)
    throw new Refused(
      `归档和旧表对不上：${[...wrong, ...left.keys()].slice(0, 5).join('、')}，一共 ${wrong.length + left.size} 处`,
    )
  return [...lines, '  ✓ 每一份 .tas 从压缩包里取出来，SHA-256 都和旧表记的一样']
}

const size = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`
/** Makes the archive out of the old tables, lists what is new, and writes it. `from`: the database that has
 *  them, when that is another one. */
export async function archive(db: Pool, go: boolean, { from = db, most = MOST } = {}) {
  const there = await have(db)
  const { files, index, closed } = await new DB(from).tx(false, (d) => gather(d, most))
  const says = (c: Counts) => `${c.changes} 份改法，${c.places} 个机会`
  const lines = [
    `旧版一共 ${says(index)}，${index.reviews} 条评价。`,
    ...index.chapters.map((c) => {
      const pack = files.find((f) => f.name === c.tas.url)!
      return `  ${c.id}：${says(c)}${c.parts.length > 1 ? `，分 ${c.parts.length} 间房` : ''}，压缩包 ${size(pack.body.length)}`
    }),
    `归档一共 ${files.length} 个文件，${size(files.reduce((n, f) => n + f.body.length, 0))}。`,
    ...(closed ? [`另有 ${closed} 份改法在旧版里没有公开，不放进去。`] : []),
  ]
  if (!there) {
    const say = '这个库里还没有放归档的表，先跑一次 migrations/004-archive.sql'
    if (go) throw new Refused(say)
    return [...lines, say + '。']
  }
  const fresh = files.filter((f) => there.get(f.name) !== f.sha)
  if (!fresh.length) return [...lines, '和库里一样，不用写。读回来核对：', ...(await proof(db, from))]
  const isNew = fresh.filter((f) => !there.has(f.name)).length
  lines.push(`要加 ${isNew} 个，换 ${fresh.length - isNew} 个。`)
  if (!go) return [...lines, NOT_YET]
  const sql = await db.connect()
  try {
    await sql.query('begin')
    for (const { name, sha, body } of fresh)
      await sql.query(
        `insert into atelier_archive.files(name,sha,body) values ($1,$2,$3)
         on conflict(name) do update set sha=excluded.sha,body=excluded.body,made=now()`,
        [name, sha, body],
      )
    await sql.query('commit')
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
  return [...lines, '写好了，读回来核对：', ...(await proof(db, from))]
}

/** For a database that was made out of a backup: an older one does not have the archive, only the old tables
 *  that it is made of. */
export async function archiveOf(db: Pool) {
  const { rows } = await db.query(`select exists(select from atelier.candidates) as old,
    exists(select from atelier_archive.files) as made`)
  return rows[0].old && !rows[0].made ? archive(db, true) : []
}
