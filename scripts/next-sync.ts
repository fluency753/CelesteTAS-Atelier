// Compares the rows worked out from the folder with what the database has, and writes the difference.
import { gunzipSync } from 'node:zlib'
import type { Pool } from 'pg'
import type { Spot } from '../next/api.js'
import { BASELINES } from '../next/baselines.js'
import { HEAD, minus, writeRooms } from '../next/core.js'
import {
  visitor,
  type Brief,
  type Chapter,
  type Detail,
  type Entry,
  type Log,
  type Other,
  type OurVersion,
  type RoomFrames,
} from '../server/next-data.js'
import { undraw } from '../server/next-drawn.js'
import { checkOfficial, moment, saveOfficial, type Fetch, type Official } from '../server/next-official.js'
import { Refused, type Rows } from './next-build.js'
import { known } from './next-copy.js'
import { hasDesk } from './next-desk.js'
import { spoken, wanted, type readEnglish } from './next-english.js'

/** The history of the official repository a new database starts with, file by file. */
export type Seeds = { at: string; head: string; chapters: Record<string, Official> }

/** The same content gives the same string, whatever order the keys come in. */
const plain = (o: unknown): string =>
  JSON.stringify(o, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  )
const brief = (e: Entry): Brief => {
  const { id, chapter, rooms, part, order, frames, status, how, by, base, before, after } = e
  const { taken, alone, with: others, gap, gap_size, done_by, on, plays_through } = e
  const { short, short_en, short_by, by_room, zero_by } = e
  const all = { id, chapter, rooms, part, order, frames, status, how, by, base, before, after, taken }
  return {
    ...all,
    short,
    short_en,
    short_by,
    alone,
    with: others,
    gap,
    gap_size,
    done_by,
    on,
    plays_through,
    by_room,
    zero_by,
    split: e.split,
  }
}
const detail = (e: Entry): Detail => {
  const { detail, caught, flag, alone_note, checked_with, blocks, places, starts, download, tried, sure } = e
  return { detail, caught, flag, alone_note, checked_with, blocks, places, starts, download, tried, sure }
}
const NAMES: Record<string, string> = {
  rooms: '房间',
  status: '状态',
  how: '说明',
  short: '短说明',
  short_en: '短说明',
  short_by: '短说明',
  by: '署名',
  frames: '帧数',
  part: '第几处',
  checked_with: '和哪几处一起验的',
  order: '先后',
  flag: '哪面旗',
  blocks: '按键',
  after: '按键',
  before: '底稿',
  base: '底稿',
  places: '底稿',
  taken: '官方已有',
  caught: '官方追上了一部分',
  download: '下载的文件',
  alone: '能不能单独用',
  alone_note: '能不能单独用',
  with: '要和谁一起用',
  checks: '核对日期',
  date: '找到的日期',
  detail: '说明',
  starts: '从哪一行开始',
  gap: '还差多少',
  gap_size: '还差多少',
  tried: '试过什么',
  sure: '怎么量的',
  done_by: '已做成，见哪一处',
  by_room: '哪间早几帧、哪间等几帧',
  zero_by: '并成了哪一处 -0f',
  on: '底稿',
  plays_through: '放不放得到底',
  ours: '收录版',
  older: '以前的收录版',
  versions: '收录版更新记录',
  tested: '实机验证',
  commands: '指令表',
  run: '整份实机的结果',
  not: '走不通的几处',
  gone: '被后来的换掉的几处',
  shares: '每处省几帧',
  split: '拆成几条',
}
const differ = (a: object, b: object) => {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  const at = (o: object, k: string) => plain((o as Record<string, unknown>)[k])
  return [...new Set(keys.filter((k) => at(a, k) !== at(b, k)).map((k) => NAMES[k] ?? k))].join('、')
}

/** Has the site look at the official repository. Nobody may have opened it for a while, and a list that was made
 *  with the official version of today has to be held against that one. */
export async function look(db: Pool, now = false, fetcher?: Fetch) {
  const changed = await checkOfficial(db, fetcher, now)
  const { checked, error } = (await db.query('select checked,error from atelier_next.state')).rows[0]
  return error
    ? `没查成官方仓库：${error}`
    : `官方仓库查到 ${checked.toLocaleString('zh-CN')}${changed ? '，有更新' : ''}`
}
/** Whether the database knows the official repository. A new one gets that from official.json. */
export async function started(db: Pool) {
  const ready = (await db.query("select to_regclass('atelier_next.state') is not null as ok")).rows[0].ok
  if (!ready) throw new Refused('库里还没有新表。先跑 migrations/002-next.sql')
  return (await db.query('select exists(select from atelier_next.official) as ok')).rows[0].ok as boolean
}

const isZip = (name: string) => name.endsWith('.zip')
/** What the database has. `folder`: where the long rows are kept for the next time. */
export async function load(db: Pool, folder?: string) {
  const sql = await db.connect()
  try {
    await sql.query('begin isolation level repeatable read read only')
    const rows = async (q: string) => (await sql.query(q)).rows
    const long = <T>(table: string) => known<T>(sql, 'atelier_next.' + table, folder)
    const entries = await long<{ brief: Brief; d: Detail }>('entries')
    const chapters = await long<{ id: string; d: Chapter }>('chapters')
    const official = await long<Official & { chapter: string }>('official')
    const all = await rows('select sha,chapter,name from atelier_next.files')
    const [zips, files] = [true, false].map((is) => all.filter((r) => isZip(r.name) === is))
    const tracks = await rows("select sha,chapter,d->>'made' as made from atelier_next.tracks")
    const maps = await rows('select chapter,room,sha from atelier_next.maps')
    const [{ head, rev }] = await rows('select head,rev from atelier_next.state')
    // In the same order in every database: without one the rows come as they were last changed, and a whole run
    // would name the same places in another order. By bytes, because each computer sorts letters its own way.
    const sent = (await hasDesk(sql))
      ? await rows(
          `select id,entry,sender,played,listed from atelier_desk.listed where kind='tas' order by id collate "C"`,
        )
      : []
    const [{ told }] = await rows("select to_regclass('atelier_next.words') is not null as told")
    const words = told ? await long<{ zh: string; en: string }>('words') : undefined
    const theirs = (await hasDesk(sql))
      ? await rows(
          `select id,entry->>'how' as how,entry->>'gap' as gap,entry->>'sure' as sure,entry->'tried' as tried,
             entry->>'how_en' as how_en,entry->>'gap_en' as gap_en,entry->'tried_en' as tried_en
           from atelier_desk.listed order by id collate "C"`,
        )
      : []
    return {
      entries: new Map<string, Entry>(entries.map((r) => [r.brief.id, { ...r.brief, ...r.d }])),
      chapters: new Map<string, Chapter>(chapters.map((r) => [r.id, r.d])),
      official: new Map<string, Official>(official.map(({ chapter, ...o }) => [chapter, o])),
      files: new Map<string, string>(files.map((r) => [r.sha, r.name])),
      /** Kept in the same table: what was played of the files of other kinds. */
      zips: new Map<string, string>(zips.map((r) => [r.sha, r.name])),
      tracks: new Map<string, string>(tracks.map((r) => [r.sha, r.made])),
      /** Which chapter a file or a route belongs to. */
      home: new Map<string, string>([...files, ...tracks].map((r) => [r.sha, r.chapter])),
      maps: new Map<string, string>(maps.map((r) => [`${r.chapter} ${r.room}`, r.sha])),
      /** The commit of the official repository that it has been followed up to. */
      head: head as string | null,
      rev: rev as number,
      /** Only read here: what visitors sent in and is on the site. */
      sent: new Map<string, Entry>(sent.map((r) => [r.id, visitor<Entry>(r)])),
      came: new Map<string, string>(sent.map((r) => [r.id, moment(r.listed.toISOString())])),
      /** English by the name of the Chinese sentence. Undefined where there is no table for it yet. */
      words: words && new Map<string, string>(words.map((w) => [w.zh, w.en])),
      /** What visitors say about theirs, leads too. */
      said: theirs.map((r) => ({ ...r, tried: r.tried ?? undefined })) as Parameters<
        typeof spoken
      >[0][number][],
    }
  } finally {
    await sql.query('rollback').catch(() => {})
    sql.release()
  }
}
export type Stored = Awaited<ReturnType<typeof load>>
/** What a visitor sent in and is on the site, as it came. */
export const theirsOf = (db: Pool) => async (id: string) => {
  const [row] = (await db.query('select body from atelier_desk.listed where id=$1', [id])).rows
  return row?.body && gunzipSync(row.body as Buffer).toString()
}
/** One of the files, by its checksum. The folder no longer has that of a change the official version has by now. */
export const fileOf = (db: Pool) => async (sha: string) =>
  (await db.query('select body from atelier_next.files where sha=$1', [sha])).rows[0]?.body as
    Buffer | undefined
/** The site looks only at what comes after the commit it knows. If the histories that are put in end at another
 *  one, what lies between the two would be missing for good. */
function fits(seeds: Seeds, head: string | null) {
  if (!head || seeds.head === head) return
  const [made, known] = [seeds.head, head].map((sha) => sha.slice(0, 7))
  throw new Refused(
    `official.json 记到官方的 ${made}，库里查到 ${known}，对不上，放进去会漏掉中间的更新。` +
      '先更新官方仓库的副本，再跑一遍 history',
  )
}
/** The files of the official repository that the database has nothing about yet. */
export function missing(have: Stored, seeds: Seeds) {
  const ids = BASELINES.map((b) => b.id).filter((id) => !have.official.has(id) && seeds.chapters[id])
  if (ids.length && have.official.size) fits(seeds, have.head)
  return ids
}

/** New, changed and gone rows of one kind. */
function compare<T>(want: Map<string, T>, have: Map<string, unknown>, same: (a: T, b: any) => boolean) {
  return {
    add: [...want.keys()].filter((k) => !have.has(k)),
    change: [...want.keys()].filter((k) => have.has(k) && !same(want.get(k)!, have.get(k))),
    gone: [...have.keys()].filter((k) => !want.has(k)),
  }
}
/** Writes down with each chapter which files of ours there were. A file with other contents than the last one is one
 *  more, and what is new about it is what visitors are told about this sync. The time is put in when it is written. */
function remember(rows: Rows, have: Stored, entries: Plan['entries']) {
  const { by, add, change } = log({ entries }, rows, have)
  /** What it saved before, with those that it took the place of: it covers their rooms. */
  const lost = entries.gone.map((id) => have.entries.get(id)!).filter((e) => e.status !== 'lead' && !e.split)
  const before = (e: { chapter: string; rooms: string[]; was?: number }) => {
    const those = lost.filter((l) => l.chapter === e.chapter && l.rooms.every((r) => e.rooms.includes(r)))
    if (e.was === undefined && !those.length) return {}
    return { was: those.reduce((n, l) => n + l.frames, e.was ?? 0) }
  }
  const moved = rows.entries
    .filter((e) => rows.relabelled.includes(e.id))
    .map((e) => ({ ...e, was: e.frames, label: true as const }))
  for (const c of [...rows.chapters, ...rows.others] as (Other & Partial<Chapter>)[]) {
    const was = have.chapters.get(c.id)
    const known = was?.versions
    const own = c.ours?.[0]
    if (known) c.versions = known
    if (!own || (known ? known.at(-1) : was?.ours?.[0])?.sha === own.sha) continue
    const places = [...add, ...change, ...moved]
      .filter((e) => e.chapter === c.id && e.status !== 'lead')
      .map((e): OurVersion['places'][number] & { by: string[] } => {
        const { id, rooms, part, flag, frames, by, by_room } = e
        return {
          id,
          rooms,
          part,
          flag,
          frames,
          ...bare(by_room),
          by,
          ...before(e),
          ...('label' in e && { label: true }),
        }
      })
    // Whoever found what makes it faster, or a -0f where nothing does. Else the time is the same as before, and it is
    // whoever put it here.
    const faster = own.frames !== known?.at(-1)?.frames
    const better = places.filter((e) => faster && e.frames > (e.was ?? 0))
    const level = places.filter((e) => e.by_room && e.was === undefined)
    const found = (better.length ? better : level).flatMap((e) => e.by)
    const { sha, time, frames, base } = own
    c.versions = [
      ...(known ?? []),
      {
        ...{ sha, time, frames, at: '', base: base.commit },
        by: found.length ? [...new Set(found)] : [by],
        places: places.map(({ by, ...e }) => (new Set(found).size > 1 ? { ...e, by } : e)),
      },
    ]
  }
}
export function plan(rows: Rows, have: Stored, seeds: string[]) {
  const by = <T>(list: T[], key: (x: T) => string) => new Map(list.map((x) => [key(x), x]))
  const same = (a: unknown, b: unknown) => plain(a) === plain(b)
  const entry = (e: Entry) => ({ ...brief(e), ...detail(e) })
  const left = <T extends { gone: string[] }>(q: T): T => ({
    ...q,
    gone: q.gone.filter((sha) => !rows.stays.includes(have.home.get(sha)!)),
  })
  const entries = compare(
    by(rows.entries, (e) => e.id),
    have.entries,
    (a, b) => same(entry(a), entry(b)),
  )
  remember(rows, have, entries)
  /** A file that was ever ours is kept, whether the folder still has it or not. */
  const ever = [...rows.chapters, ...rows.others, ...have.chapters.values()].flatMap((c) => c.versions ?? [])
  // Neither is one gone that an entry still needs, although this time nobody could read it.
  const needed = rows.entries.flatMap((e) => [e.download, e.on].flatMap((f) => f?.sha ?? []))
  const kept = new Set([...ever.map((v) => v.sha), ...needed])
  const files = compare(
    by(rows.files, (f) => f.sha),
    have.files,
    (a, name) => a.name === name,
  )
  const tracks = compare(
    by(rows.tracks, (t) => t.sha),
    have.tracks,
    (a, made) => a.d.made === made,
  )
  // Of each file the site has only the .zip of now. What this sync says nothing about keeps the one it has.
  const said = new Map([...rows.chapters, ...rows.others].map((c) => [c.id, c.zip?.sha]))
  const still = [...have.chapters.values()].map((c) => (said.has(c.id) ? said.get(c.id) : c.zip?.sha))
  const zips = {
    add: rows.zips.map((z) => z.sha).filter((sha) => !have.zips.has(sha)),
    change: [],
    gone: [...have.zips.keys()].filter((sha) => !still.includes(sha)),
  }
  return {
    entries,
    zips,
    // What is not in the list any more stays: it is what was played last.
    chapters: {
      ...compare(
        by<Chapter | Other>([...rows.chapters, ...rows.others], (c) => c.id),
        have.chapters,
        same,
      ),
      gone: [],
    },
    files: left({ ...files, gone: files.gone.filter((sha) => !kept.has(sha)) }),
    tracks: left({ ...tracks, gone: tracks.gone.filter((sha) => !rows.keeps.includes(sha)) }),
    maps: compare(
      by(rows.maps, (m) => `${m.chapter} ${m.room}`),
      have.maps,
      (a, sha) => a.sha === sha,
    ),
    official: seeds,
    words: { add: [], change: [], gone: [] },
  }
}
type Changes = { add: string[]; change: string[]; gone: string[] }
export type Plan = Record<
  'entries' | 'chapters' | 'files' | 'zips' | 'tracks' | 'maps' | 'words',
  Changes
> & {
  official: string[]
}
/** Everything that will be said on the pages once this is written, and what has to be done to the English of it.
 *  `list`: what the folder has, or why that cannot be read: then the English of the site stays as it is. */
export function translate(
  p: Plan,
  rows: Rows,
  have: Stored,
  list: ReturnType<typeof readEnglish>,
  remove = false,
) {
  const stays = remove ? [] : p.entries.gone.map((id) => have.entries.get(id)!)
  const all = spoken(
    [...rows.entries.filter((e) => !e.split), ...stays, ...have.said],
    rows.chapters.flatMap(({ id, tested }) => (tested.note ? [[id, tested.note]] : [])),
  )
  if (typeof list !== 'string') {
    rows.english = wanted(all, list)
    if (have.words) p.words = compare(new Map(rows.english), have.words, (a, b) => a === b)
  }
  return all
}

/** What visitors sent in and our files have now, but did not have before. */
const joined = (rows: Rows, have: Stored) =>
  rows.chapters.flatMap(({ id, ours: [file] }) => {
    const was = have.chapters.get(id)?.ours?.[0]?.sent ?? []
    return (file?.sent ?? []).filter((e) => !was.includes(e))
  })
const keysOf = (e: Entry) => e.blocks?.map((b) => b.new) ?? []
/** What is told about a -0f later: its frames, and not what was said about them. */
const bare = (by_room?: RoomFrames[]) =>
  by_room ? { by_room: by_room.map(({ room, frames }) => ({ room, frames })) } : {}
/** What somebody wrote down about a lead. Where it is comes from the official file. */
const told = (e: Entry) => {
  const { rooms, frames, how, by, gap, gap_size, tried, sure, done_by, base, after, plays_through } = e
  return plain([
    ...[rooms, frames, how, by, gap, gap_size, tried, sure, done_by, base.commit],
    ...(after ? [after, plays_through] : []),
    ...(e.zero_by ? [e.zero_by] : []),
  ])
}
const nth = (chapter: string) => BASELINES.findIndex((b) => b.id === chapter)
/** What visitors are told about a sync. */
export function log(p: Pick<Plan, 'entries'>, rows: Rows, have: Stored, remove = false): Log {
  const entries = new Map(rows.entries.map((e) => [e.id, e]))
  const chapters = new Map(rows.chapters.map((c) => [c.id, c]))
  const spots = (ids: string[], all: Map<string, Entry>, files: Map<string, Chapter>) =>
    ids
      .map((id) => all.get(id)!)
      .sort((a, b) => nth(a.chapter) - nth(b.chapter) || a.order - b.order)
      .map(({ id, chapter, rooms, part, flag, frames, by_room, status, by, base, sender }): Spot => {
        const apart = status !== 'lead' && !sender && base.text !== files.get(chapter)?.ours?.[0]?.base.text
        const more = { ...bare(by_room), ...(apart && { apart }) }
        return { id, chapter, rooms, part, flag, frames, status, by, ...more }
      })
  /** Not when the same keys are only written down in other lines, or a label was moved. Of a lead it is what is said
   *  about it that counts, and its keys where it has a file. */
  const other = (id: string) => {
    if (rows.relabelled.includes(id)) return false
    const [was, is] = [have.entries.get(id)!, entries.get(id)!]
    if (is.status === 'lead') return told(was) !== told(is)
    return plain(keysOf(was)) !== plain(keysOf(is)) && plain(was.after) !== plain(is.after)
  }
  /** Not one of several that somebody sent in at once. What was sent in is told as it came. */
  const own = (id: string) => !(entries.get(id) ?? have.entries.get(id))?.split
  /** The chapters with a new -0f: these are told with their time, although that is the one they had. */
  const level = new Set(
    p.entries.add.flatMap((id) => (entries.get(id)!.by_room ? [entries.get(id)!.chapter] : [])),
  )
  return {
    by: rows.uploader,
    add: spots([...p.entries.add.filter(own), ...joined(rows, have)], new Map([...have.sent, ...entries]), chapters), // prettier-ignore
    change: spots(p.entries.change.filter(own).filter(other), entries, chapters).map((e) => ({
      ...e,
      was: have.entries.get(e.id)!.frames,
    })),
    gone: spots(remove ? p.entries.gone.filter(own) : [], have.entries, have.chapters),
    files: rows.chapters.flatMap(({ id, ours: [file] }) => {
      const [old] = have.chapters.get(id)?.ours ?? []
      if (!file || (file.frames === old?.frames && !level.has(id))) return []
      const own = rows.entries.find((e) => e.chapter === id && e.base.text === file.base.text)
      const base = own?.base ?? have.official.get(id)!.now
      const time = ({ time, frames }: { time: string; frames: number }) => ({ time, frames })
      return [{ chapter: id, was: time(old && old.frames < base.frames ? old : base), now: time(file) }]
    }),
  }
}

/** The plan in words, a line for each thing that would change. */
export function describe(p: Plan, rows: Rows, have: Stored, remove = false) {
  const out: string[] = []
  const entry = new Map(rows.entries.map((e) => [e.id, e]))
  const line = (e: Entry) => {
    const where = `${e.chapter} ${writeRooms(e.rooms)}${e.part ? '，' + e.part : ''}`
    const how = e.split ? `${e.split.of} 拆成的第 ${e.split.nth} 条，一共 ${e.split.all} 条` : e.how
    const each = e.by_room?.map((x) => `${x.room || HEAD} ${minus(x.frames)}`)
    const saves = `${e.status === 'lead' ? '可能省 ' : '-'}${e.frames}f${each ? `（${each.join('，')}）` : ''}`
    return `${where}  ${saves}  ${how || e.short}`
  }
  const { add, change, gone } = p.entries
  const left = remove ? '删掉' : '清单里没有了'
  out.push(`优化点：新增 ${add.length}，改 ${change.length}，${left} ${gone.length}`)
  const [more, other] = [add, change].map(
    (ids) => ids.filter((id) => entry.get(id)!.status === 'lead').length,
  )
  if (more || other) out.push(`  其中线索：新增 ${more} 条，改 ${other} 条`)
  if (add.length > 12) out.push(`  新增的里面，做成的 ${add.length - more} 处`)
  else for (const id of add) out.push(`  + ${id}：${line(entry.get(id)!)}`)
  if (change.length) out.push('  改的都是原来那几处，网址不变：')
  for (const id of change) {
    const [was, e] = [have.entries.get(id)!, entry.get(id)!]
    const [before, now] = [was, e].map((x) => keysOf(x).flat())
    const keys = rows.relabelled.includes(id)
      ? '（按键没变，只挪了房间标签）'
      : plain(before) === plain(now)
        ? ''
        : `（按键原来 ${before.length} 行，现在 ${now.length} 行）`
    out.push(`  ~ ${id}：${differ(was, { ...brief(e), ...detail(e) })}${keys}`)
    if (was.how !== e.how) out.push(`      现在写成：${e.how}`)
  }
  for (const id of gone) {
    const e = have.entries.get(id)!
    const near = (x: Entry) => x.chapter === e.chapter && x.rooms.some((r) => e.rooms.includes(r))
    const next = add.find((k) => entry.get(k)!.status !== 'lead' && near(entry.get(k)!))
    const other = next ? `（同一间房新增了 ${next}，没认成同一处）` : ''
    out.push(`  ${remove ? '-' : '?'} ${id}：${line(e)}${other}`)
  }
  const chapter = new Map(rows.chapters.map((c) => [c.id, c]))
  const time = ({ ours: [own] = [] }: Partial<Chapter>) =>
    own ? `收录版 ${own.time}（${own.frames}）` : '没有收录版'
  const [added, changed] = [p.chapters.add, p.chapters.change].map((ids) =>
    ids.filter((id) => chapter.has(id)),
  )
  out.push(`各章：新增 ${added.length}，改 ${changed.length}`)
  for (const id of changed) {
    const [was, is] = [have.chapters.get(id)!, chapter.get(id)!]
    const same = time(was) === time(is)
    out.push(`  ~ ${id}：${same ? `${time(is)}，改了${differ(was, is)}` : `${time(was)} -> ${time(is)}`}`)
  }
  for (const id of joined(rows, have)) {
    const { chapter, rooms, frames } = have.sent.get(id)!
    out.push(`  收录版里并进了别人交的 ${id}：${chapter} ${writeRooms(rooms)}  -${frames}f`)
  }
  const count = (name: string, q: Plan['files'], unit: string) => {
    const old = q.gone.length ? `，${remove ? '删掉' : '用不着了'} ${q.gone.length} ${unit}` : ''
    out.push(`${name}：新增 ${q.add.length} ${unit}，改 ${q.change.length} ${unit}${old}`)
  }
  count('.tas 文件', p.files, '份')
  count('路线', p.tracks, '份')
  count('房间图', p.maps, '间')
  if (p.zips.add.length || p.zips.gone.length)
    out.push(`整份能下载的压缩包：新增 ${p.zips.add.length} 份，拿掉旧的 ${p.zips.gone.length} 份`)
  const [first, again] = [p.chapters.add, p.chapters.change].map((ids) =>
    ids.filter((id) => !chapter.has(id)),
  )
  if (first.length || again.length)
    out.push(`别的种类的实机结果：新增 ${first.length} 份，改 ${again.length} 份`)
  const told = [p.words.add, p.words.change, p.words.gone].map((list) => list.length)
  if (told.some(Boolean)) out.push(`说明的英文：新增 ${told[0]} 句，改 ${told[1]} 句，用不着了 ${told[2]} 句`)
  if (p.official.length) out.push(`官方历史：放进 ${p.official.length} 份稿子的，以后由网站自己更新`)
  return out
}
/** A lead is never taken off by a sync, also not with --remove. When some are missing in the file, somebody has to
 *  look first: what came true says so, and what went nowhere is there so that nobody tries it again. */
export function keepLeads(p: Plan, have: Stored, file: string) {
  const lost = p.entries.gone.filter((id) => have.entries.get(id)!.status === 'lead')
  if (!lost.length) return
  const those = lost.slice(0, 12).join('、') + (lost.length > 12 ? ' 等' : '')
  throw new Refused(
    `${file} 里少了 ${lost.length} 条线索：${those}。线索不自动删：做成了的填 done_by，走不通的写进 tried，都留着`,
  )
}
/** How many rows the plan would change. A .zip that another one took the place of goes without being asked for, and so
 *  does English that nothing shows any more. */
export const total = (p: Plan, remove = false) =>
  Object.values(p).reduce(
    (n, q) =>
      n +
      (Array.isArray(q)
        ? q.length
        : q.add.length + q.change.length + (remove || q === p.zips || q === p.words ? q.gone.length : 0)),
    0,
  )

/** The site is no longer what the plan was made for. Nothing was written. */
export class Changed extends Refused {}
/** Reads, plans and writes once more when something changed in between: a program runs this, and it would stop and
 *  call somebody just because a visitor sent something in at that moment. */
export async function steady(work: () => Promise<void>, say: (s: string) => void, more = 2): Promise<void> {
  try {
    return await work()
  } catch (e) {
    if (!(e instanceof Changed) || !more) throw e
  }
  say('准备的时候网站上有了变化，照现在的再算一遍')
  return steady(work, say, more - 1)
}
export async function write(db: Pool, p: Plan, rows: Rows, have: Stored, seeds: Seeds, remove = false) {
  const sql = await db.connect()
  const batches = <T>(list: T[], size: number) =>
    Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))
  const want = <T>(list: T[], key: (x: T) => string, q: { add: string[]; change: string[] }) => {
    const ids = new Set([...q.add, ...q.change])
    return list.filter((x) => ids.has(key(x)))
  }
  try {
    await sql.query('begin')
    const { now } = (await sql.query('select now()')).rows[0] as { now: Date }
    for (const c of [...rows.chapters, ...rows.others])
      for (const v of c.versions ?? []) v.at ||= moment(now.toISOString())
    if (p.official.length && have.official.size)
      fits(seeds, (await sql.query('select head from atelier_next.state for update')).rows[0].head)
    for (const id of p.official) await saveOfficial(sql, id, seeds.chapters[id])
    if (p.official.length && !have.official.size)
      await sql.query('update atelier_next.state set head=$1,checked=$2,tried=null', [seeds.head, seeds.at])
    for (const e of want(rows.entries, (e) => e.id, p.entries))
      await sql.query(
        `insert into atelier_next.entries(id,chapter,status,brief,d) values ($1,$2,$3,$4,$5)
         on conflict(id) do update set chapter=excluded.chapter,status=excluded.status,brief=excluded.brief,d=excluded.d`,
        [e.id, e.chapter, e.status, JSON.stringify(brief(e)), JSON.stringify(detail(e))],
      )
    for (const c of want<Chapter | Other>([...rows.chapters, ...rows.others], (c) => c.id, p.chapters))
      await sql.query(
        'insert into atelier_next.chapters(id,d) values ($1,$2) on conflict(id) do update set d=excluded.d',
        [c.id, JSON.stringify(c)],
      )
    for (const f of want(rows.files, (f) => f.sha, p.files))
      await sql.query(
        `insert into atelier_next.files(sha,chapter,name,body) values ($1,$2,$3,$4)
         on conflict(sha) do update set name=excluded.name`,
        [f.sha, f.chapter, f.name, f.body],
      )
    for (const z of rows.zips.filter((z) => p.zips.add.includes(z.sha)))
      await sql.query(
        'insert into atelier_next.files(sha,chapter,name,body) values ($1,$2,$3,$4) on conflict(sha) do nothing',
        [z.sha, z.id, z.name, z.body],
      )
    await sql.query('delete from atelier_next.files where sha=any($1)', [p.zips.gone])
    const maps = want(rows.maps, (m) => `${m.chapter} ${m.room}`, p.maps)
    for (const list of batches(maps, 200))
      await sql.query(
        `insert into atelier_next.maps(chapter,room,sha,body)
         select * from unnest($1::text[],$2::text[],$3::text[],$4::bytea[])
         on conflict(chapter,room) do update set sha=excluded.sha,body=excluded.body`,
        [
          list.map((m) => m.chapter),
          list.map((m) => m.room),
          list.map((m) => m.sha),
          list.map((m) => m.body),
        ],
      )
    for (const t of want(rows.tracks, (t) => t.sha, p.tracks)) {
      await sql.query('delete from atelier_next.tracks where sha=$1', [t.sha])
      await sql.query('insert into atelier_next.tracks(sha,chapter,d) values ($1,$2,$3)', [
        t.sha,
        t.chapter,
        JSON.stringify(t.d),
      ])
      await sql.query(
        `insert into atelier_next.track_rooms(sha,n,body)
         select $1,n-1,body from unnest($2::bytea[]) with ordinality as x(body,n)`,
        [t.sha, t.pieces],
      )
    }
    await undraw(sql)
    const english = [...p.words.add, ...p.words.change]
    if (english.length + p.words.gone.length) {
      const old = [...p.words.change, ...p.words.gone]
      await sql.query('delete from atelier_next.words where zh=any($1)', [old])
      const is = english.map((zh) => rows.english!.get(zh))
      const add = 'insert into atelier_next.words(zh,en) select * from unnest($1::text[],$2::text[])'
      await sql.query(add, [english, is])
    }
    if (remove) {
      await sql.query('delete from atelier_next.entries where id=any($1)', [p.entries.gone])
      await sql.query('delete from atelier_next.files where sha=any($1)', [p.files.gone])
      await sql.query('delete from atelier_next.tracks where sha=any($1)', [p.tracks.gone])
      await sql.query("delete from atelier_next.maps where chapter||' '||room=any($1)", [p.maps.gone])
    }
    // The plan was held against what was there when it was read. Asked only now, last like everywhere else: whoever
    // takes something back first takes away its picture and then changes this row, and the other way round the two
    // would wait for each other.
    const still = 'update atelier_next.state set rev=rev+1,synced=now() where rev=$1'
    if (!(await sql.query(still, [have.rev])).rowCount)
      throw new Changed('准备同步的时候网站上有了变化，请再跑一遍')
    const { entries, chapters, files, tracks, maps: m } = p
    const news = log(p, rows, have, remove)
    const any = [news.add, news.change, news.gone, news.files].some((list) => list.length)
    const note = {
      entries,
      chapters,
      files: files.add,
      zips: p.zips.add,
      tracks: tracks.add,
      maps: m.add.length,
      ...(english.length && { words: english.length }),
      remove,
      ...(any && { log: news }),
    }
    await sql.query('insert into atelier_next.syncs(d) values ($1)', [JSON.stringify(note)])
    await sql.query('commit')
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
}
