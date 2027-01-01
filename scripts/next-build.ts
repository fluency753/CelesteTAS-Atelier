// Works out every row of the new site from the folder of verified files. Reads only. Anything that
// does not add up stops the run: a wrong checksum, a timing that does not match, a change that cannot
// be found in the file, or a place without a sentence.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'
import {
  INP,
  TIME,
  clock,
  command,
  fingerprints,
  flat,
  inFile,
  minus,
  rooms,
  signature,
  split,
  times,
  whichBase,
  type Fingerprint,
  type Kind,
  type Reads,
  type Room,
  HEAD,
  OPENING,
  readRoom,
  writeRooms,
} from '../next/core.js'
import { hash } from '../server/core.js'
import {
  CHAPTERS,
  moment,
  readsOf,
  roomsAt,
  roomsNow,
  textKey,
  updatesSince,
  versionOf,
  type Official,
  type Text,
} from '../server/next-official.js'
import { collected } from '../server/next-check.js'
import type { Base, Chapter, Entry, Older, Other, Ours, TrackInfo } from '../server/next-data.js'
import {
  apply,
  diff,
  leadKeys,
  played,
  shape,
  startsOf,
  whole,
  withOurs,
  type Block as Change,
  type Files,
} from '../server/next-diff.js'
import { cut, kept, mapOf, type RoomMap, type Track } from '../server/next-routes.js'
import { WORDS, inOurWords } from '../server/next-words.js'
import { baseline } from '../next/baselines.js'
import { comments, forbidden, mostOf } from '../next/desk.js'
import { KEYS, inside, readLeads, type Lead } from './next-leads.js'
import { packs, type Packed } from './next-pack.js'
import { shorten } from './next-short.js'
import { complete, piece, put as putInto, type Under } from './next-split.js'
import { wholeRuns } from './next-whole.js'

/** Raise this when the way routes are cut changes, so that a sync replaces the pieces. */
const CUTTER = 4
/** How many files of a chapter that were ours are known, for somebody who went on with one of them. */
const KEPT = 8
const leadInOurWords = ({ how, gap, tried, sure, ...lead }: Lead): Lead => ({
  ...lead,
  how: inOurWords(how),
  gap: gap && inOurWords(gap),
  tried: tried?.map(inOurWords),
  sure: sure && inOurWords(sure),
})

type Clock = { 种类: Kind; 时间: string; 帧: number } | null
type Listing = Row['改动'][number]
type Row = {
  章: string
  上游: { 计时: Clock; 'SHA-256': string }
  我们: { 计时: Clock; 文件名: string; 'SHA-256': string; 比上游快几帧: number }
  改动: {
    房间: string
    帧: number
    谁找到的: string
    单处文件: string
    状态: string
    /** For one that a visitor sent in: its address on the site. */
    编号?: string
    /** Where that is several changes there is a row for each, and this says which one it is. */
    第几条?: number
    /** Which file of ours 单处文件 was made from. Without this it is the official one. In the chapters only what visitors
     *  sent in has it. In a file of another kind ours can stand on top of theirs. */
    照收录版?: { 帧: number; sha256: string } | null
    /** Of a change with 0 帧: in which room it is earlier, and in which one it waits for that again, with less than 0.
     *  What is new there, or what it waits for, in Chinese and in English. */
    分帧?: { 房间: string; 帧: number; 说?: string; 英?: string }[] | null
  }[]
  核对: { 实机: string }
  附属文件: string[]
}
/** A file of another kind with changes of its own, and which rooms it is drawn in. The sentences are in it. */
type Own = {
  稿: string
  用谁的房间图?: string
  官方: Row['上游']
  我们: Omit<Row['我们'], '比上游快几帧'> & { 文件: string; 比官方快几帧: number }
  改动: (Omit<Row['改动'][number], '单处文件'> & { 单处文件?: string; 说明: string })[]
  核对: Row['核对']
}
/** What the folder does not say. Kept next to the database, never in the repository. */
export type Extra = {
  /** Who uploads what comes from here. */
  uploader: string
  /** Part of a finder's name in the list, and the name the site shows. */
  who: [part: string, name: string][]
  texts: Record<string, { how: string; detail?: string }>
  notes: Record<
    string,
    Pick<Entry, 'alone' | 'with' | 'alone_note' | 'checked_with'> & { replayed?: 'game' | 'simulator' | null }
  >
  /** Chapters whose run in the real game could not be judged, and why. */
  unclear: Record<string, string>
  leads: Lead[]
  /** The file with the leads, where there is one. Then those above do not count. */
  leadsIn?: string
  /** Changes the official version has by now, as they were: `at` as above, `file` is their download. */
  kept: (Pick<Entry, 'id' | 'chapter' | 'frames' | 'how' | 'detail' | 'by'> & { at: string; file: string })[]
  /** The file that says how those of other kinds went in the real game with ours in them. */
  whole?: string
}
export type Rows = {
  uploader: string
  entries: Entry[]
  chapters: Chapter[]
  others: Other[]
  files: { sha: string; chapter: string; name: string; body: Buffer }[]
  /** Those that the site does not have yet. Which one belongs to which file stands with `others`. */
  zips: Packed[]
  tracks: { sha: string; chapter: string; d: TrackInfo; pieces: Buffer[] | null }[]
  maps: { chapter: string; room: string; sha: string; body: Buffer }[]
  /** Entries with the keys they had, in which only the label of a room was moved. */
  relabelled: string[]
  /** Files of other kinds whose part of the list is not right: what the site has of them is not gone. */
  stays: string[]
  /** Routes that could not be read this time: what the site has of them is not gone. */
  keeps: string[]
  /** What to tell whoever runs the command. */
  notes: string[]
  /** What the pages show of the list of English, by the name of the Chinese sentence. */
  english?: ReadonlyMap<string, string>
}
export class Refused extends Error {}
/** Somebody who is asked does not answer. That says nothing about what was to be done, and later it can work. */
export class Away extends Refused {}
function must(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Refused(message)
}

const unsplit = (lines: string[]) => lines.join('\n')
/** Some rooms carry the visit in their name, `r-01 (0)`. Other words behind it say where in the room. */
const ROOM = /[\w-]+(?: \([\d.]+\))?/g
/** Whether a label names what stands before the first label of a file: 开头、a-00, or 、a-00 with nothing there. Not
 *  `a-00 开头`, which is at the beginning of a-00. */
const fromHead = (label: string) => /^(、|$)|(^|、)开头(?=、| |$)/.test(label.trim())
const names = (label: string, known: Set<string>) => {
  const said = label.match(ROOM)?.filter((w) => known.has(w)) ?? []
  return [...new Set(fromHead(label) && known.has('') ? ['', ...said] : said)].sort()
}
/** The same label with that written the other way. */
const respelled = (label: string) =>
  /^(、|$)/.test(label) ? HEAD + label : label.replace(/^开头(?=、|$)/, '')
/** Some labels carry the visit: r-01 (0), r-01 (1). A lead that names r-01 means all of them. */
const meant = (label: string, named: (id: string) => boolean) =>
  named(label) || named(label.replace(/ \(\d+\)$/, ''))
/** `r-01 前一处` is the first of two changes in r-01, `r-01 开头` is one at its beginning. */
const partOf = (label: string) => /\s(\S*处|开头|末尾)$/.exec(label)?.[1]
/** A route in the lists of the folder. */
type Listed = {
  章: string
  sha256: string
  总计时: number
  /** Old official files do not say their time. Then it is that of the simulator, and there is nothing to compare. */
  计时种类: Kind | '没写'
  路线: string
  房间图?: string
  /** The first 12 letters of the checksum of the route itself. With it the file is only opened when it is new. */
  路线指纹?: string
}
/** The chapter whose rooms a file plays. */
const roomsOf = (id: string) => baseline(id)?.of ?? id
/** One of a file with a single change in it, and the rooms where ours has another one. */
type Single = Listed & { 单处: string; 不一样的房间: string[] }
/** One of a file that was ours: where it lies, the official commit it was made on, and from when to when it was
 *  the one, by the clock of the computer that makes the list. */
type Earlier = Listed & { 文件: string; 改自: string; 上线: string; 换下?: string }
const DAY = /^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d)?)?$/

type Spot = Pick<Entry, 'rooms' | 'part' | 'frames' | 'after'>
/** Which stored change each of these is. It keeps its address, and what was noted down about it, for as
 *  long as it is the same place, also when its keys were tidied up or replaced by better ones, or it took in
 *  more rooms and saves more now, or only some of its rooms are left because the official version did the others.
 *  What could be two things is taken for neither. */
export function sameAs(now: Spot[], before: (Spot & { id: string })[]) {
  const together = (a: Spot, b: Spot) => a.rooms.join() === b.rooms.join()
  const rules: ((a: Spot, b: Spot) => boolean)[] = [
    (a, b) => JSON.stringify(a.after) === JSON.stringify(b.after),
    (a, b) => together(a, b) && a.part === b.part,
    (a, b) => together(a, b) && a.frames === b.frames,
    (a, b) => a.part === b.part && a.frames === b.frames && a.rooms.some((r) => b.rooms.includes(r)),
    (a, b) => a.part === b.part && a.frames > b.frames && b.rooms.every((r) => a.rooms.includes(r)),
    (a, b) => a.part === b.part && a.frames < b.frames && a.rooms.every((r) => b.rooms.includes(r)),
  ]
  const ids: (string | undefined)[] = now.map(() => undefined)
  for (const same of rules) {
    const open = before.filter((b) => !ids.includes(b.id))
    const left = now.filter((_, i) => !ids[i])
    now.forEach((a, i) => {
      if (ids[i]) return
      const [one, ...more] = open.filter((b) => same(a, b))
      if (one && !more.length && left.filter((c) => same(c, one)).length === 1) ids[i] = one.id
    })
  }
  return ids
}
/** What the list has to say about a change that saves nothing in the end: it leaves a room earlier, and something that
 *  comes round every few frames takes that away again. `has`: whether the chapter has a room. */
function level(where: string, c: Listing, named: string[], has: (room: string) => boolean) {
  if (c.帧 !== 0) return undefined
  const each = c.分帧 ?? []
  must(each.length, `${where}：写的是 0 帧，没有写“分帧”，也就是哪一间早几帧、哪一间等几帧`)
  const by_room = each.map(({ 房间: said, 帧: frames, 说, 英 }) => {
    const room = readRoom(said)
    must(has(room), `${where}：“分帧”里的 ${said} 这一章没有`)
    must(Number.isInteger(frames) && frames, `${where}：“分帧”里 ${said} 的帧数要是不等于 0 的整数`)
    const [say, say_en] = [说, 英].map((s) => s?.trim().replace(/\s+/g, ' '))
    must(say && say_en, `${where}：“分帧”里 ${said} 的“说”“英”要都写`)
    return { room, frames, say: inOurWords(say), say_en }
  })
  const sum = by_room.reduce((n, x) => n + x.frames, 0)
  must(!sum, `${where}：写的是 0 帧，“分帧”加起来却是 ${sum} 帧`)
  const rooms = [...new Set(by_room.map((x) => x.room))].sort()
  must(rooms.join() === named.join(), `${where}：“分帧”里写的是 ${writeRooms(rooms)}，和“房间”不一样`)
  const lines = (said: 'say' | 'say_en', head: string) =>
    by_room.map((x) => `${minus(x.frames)} [${x.room || head}] ${x[said]}`).join('\n')
  return { by_room, short: lines('say', HEAD), short_en: lines('say_en', OPENING) }
}
/** What the list says of a change that the official version has by now, before the commit. */
const TAKEN = '官方已有'
type Past = { c: Pick<Listing, '状态'>; rooms: string[]; part?: string; frames: number }
/** The rows of a file that say so. What a visitor sent in stays anyway. `rooms` are those that the row names. */
const pastOf = (rows: Omit<Listing, '单处文件'>[], { h }: Official['history']): Past[] => {
  const known = new Set(h.map((k) => k.split('|')[0].split('#')[0]))
  return rows
    .filter((c) => c.状态.startsWith(TAKEN) && !c.编号)
    .map((c) => ({ c, rooms: names(c.房间, known), part: partOf(c.房间), frames: c.帧 }))
}
const near = (a: { rooms: string[] }, b: { rooms: string[] }) => a.rooms.some((r) => b.rooms.includes(r))
/** Which stored change each of them is. A change can reach into a room that the row does not name. */
const SURE: ((a: Past, b: Entry) => boolean)[] = [
  (a, b) => a.frames === b.frames && !!b.taken && near(a, b),
  (a, b) => a.frames === b.frames && a.rooms.join() === [...b.rooms].sort().join(),
  (a, b) => a.frames === b.frames && near(a, b),
]
function storedAs(rows: Past[], stored: Entry[], rules = SURE) {
  const found = new Map<Past, Entry>()
  for (const same of rules)
    for (const a of rows) {
      const e = stored.find((b) => a.part === b.part && same(a, b) && ![...found.values()].includes(b))
      if (e && !found.has(a)) found.set(a, e)
    }
  return found
}

/** Every command in these lines: whatever is neither keys, nor a comment, nor a breakpoint. */
const commandsIn = (lines: string[]) =>
  lines
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('***') && !INP.test(l) && !TIME.test(l))
    .map(command)

/** The sentences: lines like `-1f [r-01、r-02，3 旗]: …` under a line that starts with the chapter. */
function sentences(folder: string) {
  const out: { chapter: string; rooms: string[]; flag?: string; frames: number; how: string }[] = []
  // Older files stay in the folder. The newest is the one in use.
  const written = (name: string) => Math.floor(statSync(join(folder, name)).mtimeMs / 1000)
  const [name] = readdirSync(folder)
    .filter((n) => /\d处.*说明汇总\.txt$/.test(n))
    .sort((a, b) => written(b) - written(a) || (a < b ? 1 : -1))
  must(name, '没有找到各章优化说明汇总')
  let chapter = ''
  for (const line of split(readFileSync(join(folder, name), 'utf8'))) {
    chapter = /^-\d+f (\d[ABC]?) \d+:/.exec(line)?.[1] ?? chapter
    const m = /^-(\d+)f \[(.+?)(?:，(.+?))?\]: (.+)$/.exec(line)
    if (!m) continue
    const [, frames, where, flag, how] = m
    const rooms = where.split('、').map((r) => r.match(ROOM)?.[0] ?? readRoom(r))
    out.push({ chapter, frames: +frames, rooms: rooms.sort(), flag, how: inOurWords(how) })
  }
  return { name, lines: out }
}

export async function build(
  folder: string,
  extra: Extra,
  official: Record<string, Official>,
  before: {
    entries: Entry[]
    tracks: Map<string, string>
    sent?: Map<string, Entry>
    chapters?: Map<string, Chapter | Other>
    /** A file that the site has, by its checksum. */
    file?: (sha: string) => Promise<Buffer | undefined>
    /** When what visitors sent in came into the list, in UTC. */
    came?: Map<string, string>
    /** What a visitor sent in, as it came. */
    theirs?: (id: string) => Promise<string | undefined>
  },
  textAt: (commit: string, path: string) => Promise<Text>,
  say: (line: string) => void = () => {},
): Promise<Rows> {
  const read = (name: string) => {
    must(existsSync(join(folder, name)), `缺文件：${name}`)
    return readFileSync(join(folder, name))
  }
  const list = JSON.parse(read('fastest.json').toString()) as { 合计快几帧: number; 章: Row[] }
  const row = new Map(list.章.map((x) => [x.章, x]))
  const { name: words, lines: said } = sentences(folder)
  const used = new Set<(typeof said)[number]>()
  const files = new Map<string, Rows['files'][number]>()
  /** The same file can stand for two things, one place and the whole: it is kept once, and each calls it by its own
   *  name. The site hands it out under the name in the address. */
  const keep = (chapter: string, name: string, body: Buffer) => {
    const sha = hash(body)
    if (!files.has(sha)) files.set(sha, { sha, chapter, name, body })
    return { sha, name }
  }
  const signed = (finder: string) => {
    const found = finder.split(/[；;、]/).map((part) => {
      const known = extra.who.find(([word]) => part.includes(word))
      must(known, `不认识的署名：${part}。是别人在网站上交的，就在清单这一条里写上“编号”`)
      return known[1]
    })
    return [...new Set(found)]
  }
  /** Rooms that somebody who went on with ours put back to the official keys. No change of the official file says so. */
  const putBack = (e?: Entry) => {
    const was = new Map(e?.before)
    return e?.on ? e.after!.flatMap(([room, h]) => (was.get(room) === h ? [room] : [])) : []
  }
  /** What a visitor sent in is on the site already, signed by them: here it is only counted. Its rooms and frames
   *  are the ones that were written down with it. `named`: the rooms in the list. */
  const sentIn = (chapter: string, c: Row['改动'][number], named: string[]) => {
    if (!c.编号) return undefined
    const e = before.sent?.get(c.编号)
    must(e, `${chapter} ${c.房间}：交来的里没有 ${c.编号}，或者它不在列表里`)
    // One of several: `inPieces` looks at all of them together.
    const several = c.第几条 !== undefined && e.chapter === chapter
    must(
      several ||
        (e.chapter === chapter &&
          [...e.rooms].sort().join() === [...named].sort().join() &&
          e.frames === c.帧),
      `${chapter} ${c.房间}：和交来的对不上，${c.编号} 是 ${e.chapter} ${writeRooms(e.rooms)} -${e.frames}f`,
    )
    must(e.status === 'verified', `${c.编号} 还没标成实机验过。先跑 npm run next -- played ${c.编号}`)
    return e
  }
  /** The version of a chapter at a commit. When that changed other files, it is the one there was by then.
   *  `what`: whose it is, for whoever has to look at it. */
  const versionAt = (chapter: string, commit: string, what = chapter) => {
    const { v } = official[chapter].history
    const own = v.findIndex((v) => v[3].startsWith(commit))
    if (own >= 0) return own
    const all = Object.values(official).flatMap((o) => o.history.v)
    const other = all.find((v) => v[3].startsWith(commit))
    const n = other ? v.findLastIndex((v) => moment(v[0]) <= moment(other[0])) : -1
    const newest = v.at(-1)![3].slice(0, 7)
    must(n >= 0, `${what}：官方历史里没有提交 ${commit}，${chapter} 最新的一版是 ${newest}`)
    return n
  }
  const openFiles = async (chapter: string, n: number): Promise<Files> => {
    const [, , , commit, path, , key] = official[chapter].history.v[n]
    const text = await textAt(commit, path)
    must(textKey(text) === key, `${chapter}：取到的官方文件和历史对不上（${commit.slice(0, 7)}）`)
    return { name: path, lines: text.lines, reads: text.reads }
  }
  const baseOf = (chapter: string, n: number, f: Files): Base => {
    const [date, by, , commit, path, , text] = official[chapter].history.v[n]
    const all = times(f.lines)
    const timing: Kind = all['文件计时'] ? '文件计时' : '章节计时'
    must(all[timing], `${chapter}：官方文件里没有计时`)
    return { ...all[timing], timing, file: path, commit, date: moment(date), by, text }
  }
  const entries: Entry[] = []
  /** The leads that the site has. */
  const open = before.entries.filter((e) => e.status === 'lead')
  const relabelled: string[] = []
  /** Changes the official version has by now. Nobody has to say more about them than the list does: they stay as
   *  the site has them. Those in extra.json are put together from what is written there. */
  const settled: Entry[] = []
  const byHand = new Set(extra.kept.map((k) => k.id))
  const settle = async (id: string, { c }: Past, e: Entry) => {
    if (byHand.has(e.id)) return
    const { history } = official[id]
    const hit = (u: { rooms: string[] }) => e.before.some(([r]) => u.rooms.includes(r))
    const [sha] = /\b[0-9a-f]{7,40}\b/.exec(c.状态) ?? []
    const named = sha && history.v.find((v) => v[3].startsWith(sha))?.[3]
    const since = updatesSince(official[id], Math.max(versionOf(official[id], e.base.text), 0)).filter(hit)
    const { sha: file, name } = e.download!
    const body = await before.file?.(file)
    must(body && hash(body) === file, `${e.id}：官方已有，要照原样留着，库里却没有它的文件`)
    settled.push({
      ...e,
      taken: named || (e.taken ?? since.at(-1)?.commit),
      // It is told alone from now on.
      starts: startsOf(e.places!, e.blocks!, e.blocks!),
      download: { ...e.download!, ...keep(id, name, body) },
    })
  }
  /** What whole.json calls a change: after its file, or else after its rooms and who found it. */
  const called = new Map<string, string>()
  const notes = [`说明用的是 ${words}`]
  const chapters: Chapter[] = []
  /** The official version the list was made against: this file and everything it reads. */
  const madeOn = (id: string, x: Row) => {
    const reads = new Set<string>()
    for (const todo = [...x.附属文件]; todo.length;) {
      const name = todo.pop()!
      if (reads.has(name)) continue
      reads.add(name)
      todo.push(...(row.get(name.slice(0, -4))?.附属文件 ?? []))
    }
    const sha = (name: string) => {
      const other = row.get(name.slice(0, -4))
      must(other, `清单里没有 ${name}`)
      return other.上游['SHA-256'].slice(0, 12)
    }
    return versionOf(official[id], [x.上游['SHA-256'].slice(0, 12), ...[...reads].sort().map(sha)].join('-'))
  }
  const mineOf = (id: string) =>
    before.entries.filter((e) => e.chapter === id && e.status !== 'lead' && !e.split)
  /** What the official version did of a change that is still in use, but saves less than it did. */
  const caughtUp = (id: string, was: Entry, frames: number, n: number): Entry['caught'] => {
    if (frames > was.frames) return undefined
    const from = versionOf(official[id], was.base.text)
    const since = from < 0 ? [] : updatesSince(official[id], from).slice(0, Math.max(n - from, 0))
    const hits = since.filter((u) => was.before.some(([r]) => u.rooms.includes(r)))
    if (!hits.length || frames === was.frames) return was.caught
    const had = new Set([...(was.caught?.rooms ?? []), ...hits.flatMap((u) => u.rooms)])
    const all = [...new Set([...(was.caught?.rooms ?? []), ...was.before.map(([r]) => r)])]
    return {
      frames: was.caught?.frames ?? was.frames,
      rooms: [...new Set(all.filter((r) => had.has(r)).map((r) => r.split('#')[0]))],
      commit: hits.at(-1)!.commit,
    }
  }
  /** The official version under the file of ours that a change was put into, where the site knows it. */
  const versionUnder = (id: string, { 照收录版: on }: Listing) => {
    const known = [chapters.find((c) => c.id === id), before.chapters?.get(id)]
    const from = known
      .flatMap((c) => (c && 'ours' in c ? collected(c) : []))
      .find((m) => m.sha === on?.sha256)
    return from && versionAt(id, from.commit)
  }
  /** What the file of one change was made from. `n`: the official version. */
  const under = async (id: string, n: number, { 照收录版: on }: Listing): Promise<Under> => {
    const f = await openFiles(id, n)
    const base = baseOf(id, n, f)
    if (!on) return { f, base }
    const sha = on.sha256.slice(0, 12)
    const body = files.get(on.sha256)?.body ?? (await before.file?.(on.sha256))
    must(body, `网站上没有 ${on.帧} 帧的那份收录版（${sha}）`)
    const lines = split(body.toString())
    const time = times(lines)[base.timing]
    must(time?.frames === on.帧, `${sha} 那份收录版是 ${time?.frames} 帧，清单写的是 ${on.帧}`)
    return { f, base, on: { ...time, sha: on.sha256, name: `${id}_${sha}.tas`, file: withOurs(f, lines) } }
  }
  /** The changes in one file, and all of them together. `n`: the official version they were made on. `told`:
   *  what the list itself says about each. Gives back how many frames they save. */
  const take = async (id: string, x: Row, n: number, told?: string[]) => {
    const o = official[id]
    must(n >= 0, `${id}：清单写的官方版不在官方历史里`)
    const f = await openFiles(id, n)
    const base = baseOf(id, n, f)
    must(
      x.上游.计时?.帧 === base.frames && x.上游.计时.时间 === base.time,
      `${id}：清单写的官方计时和文件不一致`,
    )
    const sig = signature(roomsAt(o, n))
    const body = read(x.我们.文件名)
    must(hash(body) === x.我们['SHA-256'], `${id}：${x.我们.文件名} 的 SHA-256 和清单不一致`)
    const ran = x.核对.实机.startsWith('通过')
    const live = x.改动.filter((c) => c.状态 === '在用')
    const saved = live.reduce((sum, c) => sum + c.帧, 0)
    must(
      saved === x.我们.比上游快几帧,
      `${id}：在用的改动加起来是 ${saved} 帧，清单写的是 ${x.我们.比上游快几帧} 帧`,
    )
    const over = pastOf(x.改动, o.history)
    // With nothing but -0f in it the official one is still the one that counts, and how that went is known.
    const known = before.chapters?.get(id)
    const went = live.length > 0 && !saved && known && 'tested' in known ? known.tested : undefined
    const chapter: Chapter = {
      id,
      ours: [],
      commands: [...new Set(commandsIn([f.lines, ...Object.values(f.reads)].flat()))].sort(),
      // When the file that ran is the official one, the result is about the official version.
      tested: !live.length ? { sig, note: extra.unclear[id] } : went?.sig === sig ? went : { sig: '' },
    }
    chapters.push(chapter)
    if (!live.length) {
      must(x.我们['SHA-256'] === x.上游['SHA-256'], `${id}：没有在用的改动，文件却和官方版不同`)
      must(ran || extra.unclear[id], `${id}：没有写实机跑得怎么样`)
      for (const [c, e] of storedAs(over, mineOf(id), [...SURE, near])) await settle(id, c, e)
      return 0
    }
    must(ran, `${id}：收录版还没过实机，先不放`)
    const lines = split(body.toString())
    const mine = times(lines)[base.timing]
    must(mine && mine.frames === base.frames - saved, `${id}：文件里的计时和清单不一致`)
    must(
      mine.frames === x.我们.计时?.帧 && mine.time === clock(mine.frames),
      `${id}：文件里的计时和清单不一致`,
    )

    // Which lines each change replaces. Its own file says so when it has one.
    const now = new Set(o.history.v[n][5].map((k) => o.history.h[k].split('|')[0].split('#')[0]))
    const named = live.map((c) => names(c.房间, now))
    const even = live.map((c, i) => level(`${id} ${c.房间}`, c, named[i], (room) => now.has(room)))
    const singles = live.map((c) => (c.单处文件 ? split(read(c.单处文件).toString()) : null))
    /** Those of ours that were put into a file of ours, and not into the official one. */
    const onOurs = new Map<Listing, ReturnType<typeof putInto>>()
    for (const [i, c] of live.entries()) {
      if (c.编号 || !c.照收录版) continue
      const file = singles[i]
      must(file, `${id} ${c.房间}：写着照收录版改的，要有单处文件`)
      const from = await under(id, versionUnder(id, c) ?? n, c)
      onOurs.set(c, putInto(`${id} ${c.房间} `, named[i], file, from, !!even[i]))
    }
    /** Its file has more than this one change that the official one does not have. */
    const more = (c: Listing) => !!c.编号 || onOurs.has(c)
    const own: Change[][] = live.map((c, i) => {
      if (!singles[i]) return []
      const others = new Set(named.filter((_, j) => j !== i).flat())
      const blocks = diff(f, singles[i]).filter((b) => {
        const room = b.room.split('#')[0]
        // What a visitor sent in stays as it was made. Where the official file went on since, the rest of it is
        // only an older version of that.
        return named[i].includes(room) || (!more(c) && !others.has(room))
      })
      must(blocks.length || onOurs.has(c), `${id} ${c.房间}：单处文件和官方版没有不同`)
      const same = times(singles[i])[base.timing]?.frames === base.frames
      must(!even[i] || onOurs.has(c) || same, `${id} ${c.房间}：写的是 0 帧，单处文件的计时却和官方版不一样`)
      return blocks
    })
    // Two changes can meet on the same lines. Then neither is in our file the way it was found: the room was
    // put together anew for both, and the file that ran in the game says how.
    const meet = (a: Change, b: Change) => a.file === b.file && a.from <= b.to && b.from <= a.to
    const met = new Set(
      own.flatMap((blocks, i) =>
        blocks
          .filter((a) => own.slice(i + 1).some((other) => other.some((b) => meet(a, b))))
          .map((a) => a.room),
      ),
    )
    // So it is where somebody put a room of ours back: what was changed there is not in our file any more.
    for (const room of live.flatMap((c) => (c.编号 ? putBack(before.sent?.get(c.编号)) : [])))
      if (own.some((blocks) => blocks.some((b) => b.room === room))) met.add(room)
    const asRun = (): Change[] => (met.size ? diff(f, lines).filter((b) => met.has(b.room)) : [])
    const inOurs = (blocks: Change[]) => [...blocks.filter((b) => !met.has(b.room)), ...asRun()]
    // And where a visitor sent in a whole file that was made without ours, and that is the one we have now: what
    // was ours in a room is gone, also when it was on other lines, or when they left that room as it was. The same
    // where ours went on with a file that has theirs.
    const keysIn = (l: string[], reads = f.reads) => new Map(fingerprints(rooms(flat(l, reads, f.name))))
    const put = apply(f, inOurs(own.flat()))
    const [full, pieces] = [keysIn(lines), keysIn(put.lines, put.reads)]
    live.forEach((c, i) => {
      if (!more(c) || !singles[i]) return
      const theirs = keysIn(singles[i])
      for (const [room, h] of full)
        if (named[i].includes(room.split('#')[0]) && theirs.get(room) === h && pieces.get(room) !== h)
          met.add(room)
    })
    for (const r of met) {
      const room = r.split('#')[0]
      const none = live.find((_, i) => !singles[i] && named[i].includes(room))
      must(!none, `${id} ${none?.房间}：${room} 里有几处改动叠在一起，每一处都要有单处文件`)
      notes.push(`${id} ${room}：有几处改动叠在一起，或者后来的换掉了前面的，收录版里这一间照整章的文件`)
    }
    // The rest of the chapter file belongs to the changes that have no file of their own.
    const claimed = inOurs(own.flat())
    const rest = diff(apply(f, claimed), lines).map((b) => {
      let from = b.from
      for (const c of claimed.filter((c) => c.file === b.file).sort((p, q) => p.from - q.from)) {
        if (from < c.from) break
        from -= c.new.length - c.old.length
        must(from >= c.from + c.old.length, `${id}：有两处改动叠在一起，分不开（${b.room || HEAD}）`)
      }
      return { ...b, from, to: from + b.old.length - 1 }
    })
    for (const b of rest) {
      const at = live.flatMap((_, i) => (!singles[i] && named[i].includes(b.room.split('#')[0]) ? [i] : []))
      must(
        at.length === 1,
        `${id}：${b.room || HEAD} 里有一处不同，清单里${at.length ? '有两条' : '没有'}认领它的改动`,
      )
      own[at[0]].push(b)
    }
    const same = apply(f, inOurs(own.flat()))
    const ours = rooms(flat(lines, f.reads, f.name))
    must(
      signature(fingerprints(rooms(flat(same.lines, same.reads, same.name)))) ===
        signature(fingerprints(ours)),
      `${id}：各处改动拼回去，和整章的文件不一样`,
    )

    const made = live.map((c, i) => {
      const top = onOurs.get(c)
      const s = top?.entry ?? shape(f, own[i])
      const about = said.filter(
        (t) => t.chapter === id && t.frames === c.帧 && t.rooms.join() === [...s.rooms].sort().join(),
      )
      // The official version can have some of the rooms that the list names, by the same keys.
      if (!about.length)
        about.push(
          ...said.filter((t) => t.chapter === id && t.frames === c.帧 && t.rooms.join() === named[i].join()),
        )
      // Two changes of the same size in the same room are told apart by their order.
      const twins = live.flatMap((d, j) => (d.帧 === c.帧 && named[j].join() === named[i].join() ? [j] : []))
      const line = singles[i] && !told ? about[Math.min(twins.indexOf(i), about.length - 1)] : undefined
      if (line) used.add(line)
      const words = told?.[x.改动.indexOf(c)]
      const text = told && (words || !even[i]) ? { how: inOurWords(words!), flag: undefined } : line
      const sent = sentIn(id, c, named[i])
      const by = sent?.by ?? signed(c.谁找到的)
      return { c, blocks: top?.entry.blocks ?? own[i], s, text, single: singles[i], sent, by, top }
    })
    const entered = made.filter((m) => !m.sent)
    const stem = (m: (typeof made)[number]) => {
      const nth = { 前一处: '1', 后一处: '2' }[partOf(m.c.房间) ?? '']
      const [first, ...others] = m.s.rooms.map((r) => r || OPENING)
      const parts = m.c.单处文件
        ? m.c.单处文件.replace(/^.*\//, '').replace(/_\d+f\.tas$/, '')
        : [id, first, ...others.slice(-1)].join('_')
      const name = (nth ? [id, first, nth].join('_') : parts)
        .replace(HEAD, OPENING)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-$/, '')
      return name === id.toLowerCase() ? `${name}-${OPENING}` : name
    }
    const stored = mineOf(id)
    const keysOf = (after?: Fingerprint[]) => JSON.stringify(after)
    const inUse = new Set(entered.map((m) => keysOf(m.s.after)))
    const past = storedAs(
      over,
      stored.filter((e) => !inUse.has(keysOf(e.after))),
    )
    const away = new Set([...past.values()].map((e) => e.id))
    const were = sameAs(
      entered.map((m) => ({ rooms: m.s.rooms, part: partOf(m.c.房间), frames: m.c.帧, after: m.s.after })),
      stored.filter((e) => !away.has(e.id)),
    )
    const idle = stored.filter((e) => !away.has(e.id) && !were.includes(e.id))
    const unknown = over.filter((a) => !past.has(a))
    for (const [a, e] of storedAs(unknown, idle, [near])) past.set(a, e)
    for (const [a, e] of past) {
      away.add(e.id)
      await settle(id, a, e)
    }
    const ids = made.map((m) => (m.sent ? m.sent.id : were[entered.indexOf(m)]))
    const gone = new Set([...byHand, ...away, ...[...extra.leads, ...open].map((e) => e.id)])
    made.forEach((m, i) => {
      if (ids[i]) return
      let want = stem(m)
      for (let k = 2; ids.includes(want) || gone.has(want); k++) want = `${stem(m)}-${k}`
      ids[i] = want
    })
    made.forEach(({ c }, i) => {
      const file = c.单处文件?.replace(/^.*\//, '').replace(/\.tas$/, '')
      const rows = [c.房间, respelled(c.房间)].flatMap((s) => [`${id}_${s}（${c.谁找到的}）`, `${id}_${s}`])
      for (const name of [file, ...rows]) if (name && !called.has(name)) called.set(name, ids[i]!)
    })
    /** Every key of the chapter with these lines put in, whatever line it is written in, room by room or not. */
    const keysWith = (blocks: Change[], byRoom: boolean) => {
      const g = apply(f, blocks)
      const lines = flat(g.lines, g.reads, g.name).filter(([text]) => byRoom || !/^\s*#/.test(text))
      return signature(fingerprints(rooms(lines)))
    }
    // The same keys as before, only cut into other lines: it stays the way it is stored. With a label in another
    // place it does not, or it would no longer be what was replayed.
    made.forEach((m, i) => {
      const was = before.entries.find((e) => e.id === ids[i])
      const same = (byRoom: boolean) => keysWith(was!.blocks!, byRoom) === keysWith(own[i], byRoom)
      if (m.top || !was?.blocks || was.on || was.base.text !== base.text || !same(false)) return
      if (!same(true)) return void relabelled.push(was.id)
      own[i] = m.blocks = was.blocks
      m.s = shape(f, was.blocks)
    })
    const all = inOurs(own.flat())
    const at = played(f)
    const first = own.map((blocks) => Math.min(...blocks.map((b) => at(b.file, b.from))))
    const done: Entry[] = entered.map((m) => {
      const i = made.indexOf(m)
      const id2 = ids[i]!
      const was = stored.find((e) => e.id === id2)
      const caught = was && caughtUp(id, was, m.c.帧, n)
      const noted: Extra['notes'][string] = extra.notes[id2] ?? {}
      // What it was to be used with can be in the official version by now.
      const needs = noted.with?.filter((w) => !away.has(w) && !byHand.has(w))
      const note = noted.with?.length && !needs!.length ? ({} as typeof noted) : { ...noted, with: needs }
      // Less of it is left than the last time: then there may be no sentence about the rest.
      const say = m.text ?? extra.texts[id2] ?? (caught && was)
      // Of a -0f the list has a sentence for each room, and that can be all there is to say.
      const level = even[live.indexOf(m.c)]
      must(say || level, `${id2}：没有说明。在说明汇总里补一行，或者写进 extra.json 的 texts`)
      const common = {
        id: id2,
        chapter: id,
        part: partOf(m.c.房间),
        frames: m.c.帧,
        ...level,
        status: 'verified',
        how: say?.how ?? '',
        by: m.by,
        detail: say && 'detail' in say ? say.detail : undefined,
        caught,
        flag: say && 'flag' in say ? say.flag : undefined,
      } satisfies Partial<Entry>
      // Its file is the one that was played, and what it was put into has its own page.
      if (m.top) {
        const { entry, time } = m.top
        const kept = keep(id, m.c.单处文件.replace(/^.*[\\/]/, ''), read(m.c.单处文件))
        const download = { ...time, ...kept, needs: readsOf(m.single!), replayed: 'game' as const }
        return { ...common, ...entry, alone: true, with: [], download }
      }
      const group = [i, ...(note.with ?? []).map((w) => ids.indexOf(w))]
      must(!group.includes(-1), `${id2}：要一起用的那一处不在这一章里`)
      const together = group.flatMap((k) => own[k])
      const frames = group.reduce((sum, k) => sum + live[k].帧, 0)
      // The file to download: the one that was replayed when there is one, else put together here.
      const put = whole(f, together, base.frames, base.frames - frames)
      const print = (l: string[]) => signature(fingerprints(rooms(flat(l, f.reads, f.name))))
      const replayed = made.find((q) => q.single && print(q.single) === print(put))
      const inOrder = [...group].sort((p, q) => first[p] - first[q])
      const single = group.length === 1 ? replayed?.c.单处文件 : undefined
      const parts = inOrder.flatMap((k) => (group.length > 1 ? made[k].s.rooms[0] : made[k].s.rooms))
      const alone = live.length === 1
      const file = alone
        ? keep(id, x.我们.文件名.replace(/^.*[\\/]/, ''), body)
        : single
          ? keep(id, single.replace(/^.*\//, ''), read(single))
          : keep(
              id,
              `${id}_${parts.map((r) => inFile(r || OPENING)).join('_')}_${frames}f.tas`,
              Buffer.from(unsplit(replayed?.single ?? put)),
            )
      const n2 = m.s.rooms.length
      return {
        ...common,
        rooms: m.s.rooms,
        order: first[i],
        base,
        before: m.s.before,
        after: m.s.after,
        alone: note.alone !== undefined ? note.alone : m.single || alone ? true : null,
        with: note.with ?? [],
        alone_note:
          note.alone_note ??
          (n2 > 1 && m.c.帧
            ? `${'零一两三四五六七八九'[n2] ?? n2}间要一起套，整章快 ${m.c.帧} 帧`
            : undefined),
        checked_with: note.checked_with,
        blocks: m.blocks,
        places: m.s.places,
        starts: startsOf(m.s.places, m.blocks, all),
        download: {
          ...file,
          frames: base.frames - frames,
          time: clock(base.frames - frames),
          needs: readsOf(split(files.get(file.sha)!.body.toString())),
          replayed: replayed || alone ? 'game' : (note.replayed ?? null),
        },
      }
    })
    entries.push(...done)
    const sent = [...new Set(made.flatMap((m) => m.sent?.id ?? []))]
    chapter.ours.push({
      ...mine,
      ...keep(id, x.我们.文件名.replace(/^.*[\\/]/, ''), body),
      timing: base.timing,
      by: [...new Set(made.flatMap((m) => m.by))].join('、'),
      sig: signature(fingerprints(ours)),
      rooms: fingerprints(ours),
      reads: readsOf(lines),
      base: { commit: base.commit, date: base.date, text: base.text, sig },
      ...(sent.length > 0 && { sent }),
      ...(!saved && { level: true }),
      game: true,
    } satisfies Ours)
    return saved
  }
  /** What was sent in and is several changes. `n`: the official version of the list. Those that are not in use any
   *  more stay as the site has them. */
  const inPieces = async (id: string, parent: Entry, cs: Listing[], n: number): Promise<Entry[]> => {
    must(parent.chapter === id, `它是 ${parent.chapter} 的`)
    must(parent.status === 'verified', '它还没标成实机验过')
    const o = official[id]
    const known = new Set(o.history.h.map((k) => k.split('|')[0].split('#')[0]))
    const all = cs
      .map((c) => ({ c, nth: c.第几条!, rooms: names(c.房间, known), frames: c.帧 }))
      .sort((a, b) => a.nth - b.nth)
    complete(parent, all)
    const text = await before.theirs?.(parent.id)
    must(text !== undefined, '取不到他交的那一份')
    const own = versionOf(o, parent.base.text)
    const { reads, name } = await openFiles(id, own)
    const theirs = new Map(fingerprints(rooms(flat(split(text), reads, name))))
    const out: Entry[] = []
    for (const p of all) {
      const was = before.entries.find((e) => e.id === `${parent.id}-${p.nth}`)
      if (p.c.状态 !== '在用') {
        must(was, `第 ${p.nth} 条写着「${p.c.状态.slice(0, 12)}」，网站上又没有它`)
        out.push(was)
        continue
      }
      const body = read(p.c.单处文件)
      const lines = split(body.toString())
      // Like everything that was sent in it stays as it was made, also when the official file has gone on since.
      const from = versionUnder(id, p.c)
      const versions =
        from !== undefined
          ? [from]
          : [n, was ? versionOf(o, was.base.text) : -1, own].filter(
              (v, i, all) => v >= 0 && all.indexOf(v) === i,
            )
      let why: unknown
      for (const v of versions)
        try {
          const { time, ...made } = piece(parent, theirs, p, all.length, lines, await under(id, v, p.c))
          const kept = keep(id, p.c.单处文件.replace(/^.*[\\/]/, ''), body)
          out.push({ ...made, download: { ...time, ...kept, needs: readsOf(lines), replayed: 'game' } })
          why = undefined
          break
        } catch (e) {
          why ??= e
        }
      if (why) throw why
    }
    return out
  }
  const allPieces = async (id: string, cs: Listing[], n: number) => {
    const sent = new Set(cs.flatMap((c) => (c.第几条 === undefined || !c.编号 ? [] : [c.编号])))
    for (const one of sent) {
      const parent = before.sent?.get(one)
      const own = cs.filter((c) => c.编号 === one)
      // Taken back, and nothing of it is in our file any more.
      if (!parent) continue
      try {
        const made = await inPieces(id, parent, own, n)
        entries.push(...made)
        for (const c of own) {
          const file = c.单处文件.replace(/^.*[\\/]/, '').replace(/\.tas$/, '')
          if (file) called.set(file, `${one}-${c.第几条}`)
        }
      } catch (e) {
        notes.push(`${one} 先不拆，照旧按整条放：${(e as Error).message}`)
      }
    }
  }
  let total = 0
  for (const id of CHAPTERS) {
    const x = row.get(id)
    must(x, `清单里没有 ${id}`)
    must(official[id], `官方历史里没有 ${id}`)
    const n = madeOn(id, x)
    total += await take(id, x, n)
    await allPieces(id, x.改动, n)
  }
  must(total === list.合计快几帧, `各章加起来是 ${total} 帧，清单写的合计是 ${list.合计快几帧} 帧`)
  for (const t of said.filter((t) => !used.has(t)))
    notes.push(`说明里有一句没有对应的改动，没用上：${t.chapter} ${writeRooms(t.rooms)} -${t.frames}f`)

  // Changes in the files of other kinds. They are not among the frames of the chapters, and what is wrong with
  // one of them holds up nothing else: the site keeps what it has of that file, until the list is right again.
  const kindsIn = '别的种类.json'
  const stays: string[] = []
  const known = [...new Set(before.entries.map((e) => e.chapter))].filter((id) => !CHAPTERS.includes(id))
  const leave = (id: string, why: string) => {
    const has = known.includes(id)
    notes.push(`${id} 自己的改动${has ? '先不换，网站上留着原来的' : '先不放'}：${why}`)
    if (!has) return
    stays.push(id)
    entries.push(...before.entries.filter((e) => e.chapter === id))
    const was = before.chapters?.get(id)
    if (was && 'ours' in was) chapters.push(was)
  }
  /** The official version that one was made on. */
  const madeFrom = ({ 稿: id, 官方 }: Own) =>
    official[id].history.v.findLastIndex((v) => v[6].startsWith(官方['SHA-256'].slice(0, 12)))
  const withFiles = ({ 改动 }: Own): Listing[] => 改动.map((c) => ({ 单处文件: '', ...c }))
  const takeOwn = async (own: Own) => {
    const { 稿: id, 用谁的房间图: plan, 官方, 我们, 改动, 核对 } = own
    const b = baseline(id)
    must(b?.id === id && b.kind !== 'side' && official[id], `官方历史里没有 ${id}`)
    must(!plan || plan === roomsOf(id), `${id} 用的是 ${roomsOf(id)} 的房间图，不是 ${plan}`)
    const n = madeFrom(own)
    const x: Row = {
      ...{ 章: id, 上游: 官方, 核对, 附属文件: [] },
      我们: { ...我们, 文件名: 我们.文件, 比上游快几帧: 我们.比官方快几帧 },
      改动: withFiles(own),
    }
    await take(
      id,
      x,
      n,
      改动.map((c) => c.说明),
    )
  }
  const own = (): Own[] => {
    const list = (JSON.parse(read(kindsIn).toString()) as { 稿子: Own[] }).稿子
    must(Array.isArray(list), '里面没有“稿子”这一栏')
    return list
  }
  const taken: string[] = []
  // Without the file, or when nobody can read it, none of them counts as gone. An empty list says so.
  if (known.length || existsSync(join(folder, kindsIn))) {
    let list: Own[] = []
    try {
      list = own()
    } catch (e) {
      const why = `${kindsIn} 读不了，${(e as Error).message}`
      if (known.length) for (const id of known) leave(id, why)
      else notes.push(why)
    }
    for (const [i, x] of list.entries()) {
      const id = typeof x?.稿 === 'string' ? x.稿 : ''
      const [e, c, r, had] = [entries.length, chapters.length, relabelled.length, new Set(files.keys())]
      const over = settled.length
      try {
        must(id, '没写是哪一份稿子')
        if (!x.改动.some((c) => c.状态 === '在用')) {
          // The official version has all of it: nothing of that file is ours any more, but what it was stays.
          const over = official[id] ? pastOf(x.改动, official[id].history) : []
          for (const [a, e] of storedAs(over, mineOf(id), [...SURE, near])) await settle(id, a, e)
          if (official[id]) await allPieces(id, withFiles(x), madeFrom(x))
          continue
        }
        must(!taken.includes(id), `${id} 有两条，只看第一条`)
        await takeOwn(x)
        await allPieces(id, withFiles(x), madeFrom(x))
        taken.push(id)
      } catch (error) {
        entries.length = e
        chapters.length = c
        relabelled.length = r
        settled.length = over
        for (const sha of files.keys()) if (!had.has(sha)) files.delete(sha)
        const said = (error as Error).message.replace(id + '：', '')
        const why = error instanceof TypeError ? `这一条的写法不对，${said}` : said
        if (id && !taken.includes(id)) leave(id, why)
        else notes.push(`${kindsIn} 第 ${i + 1} 条：${why}`)
        // It can be any of those that are missing.
        const named = list.map((x) => x?.稿)
        if (!id) for (const k of known) if (!named.includes(k) && !stays.includes(k)) leave(k, why)
      }
    }
  }

  /** The update that the list names for a change the official version has by now. */
  const takenBy = (chapter: string, at: string[], frames: number) => {
    const row = list.章
      .find((x) => x.章 === chapter)
      ?.改动.find(
        (c) =>
          c.状态.startsWith(TAKEN) &&
          c.帧 === frames &&
          names(c.房间, new Set(at)).join() === [...at].sort().join(),
      )
    const [sha] = /\b[0-9a-f]{7,40}\b/.exec(row?.状态 ?? '') ?? []
    if (!sha) return undefined
    const update = official[chapter].history.v.find((v) => v[3].startsWith(sha))
    must(update, `${chapter} ${row!.房间}：清单说官方 ${sha} 已经有了，官方历史里没有这次提交`)
    return update[3]
  }
  // Changes the official version made as well. They stay as they were when they were found.
  for (const k of extra.kept) {
    const n = versionAt(k.chapter, k.at, k.id)
    const f = await openFiles(k.chapter, n)
    const base = baseOf(k.chapter, n, f)
    const body = readFileSync(k.file)
    const lines = split(body.toString())
    const timing = times(lines)[base.timing]
    must(timing?.frames === base.frames - k.frames, `${k.id}：文件里的计时不对`)
    const blocks = diff(f, lines)
    const { at, file, ...words } = k
    const s = shape(f, blocks)
    entries.push({
      ...words,
      status: 'verified',
      order: Math.min(...blocks.map((b) => played(f)(b.file, b.from))),
      base,
      ...s,
      taken: takenBy(k.chapter, s.rooms, k.frames),
      alone: true,
      with: [],
      blocks,
      starts: startsOf(s.places, blocks, blocks),
      download: {
        ...timing,
        ...keep(k.chapter, k.file.replace(/^.*[\\/]/, ''), body),
        needs: readsOf(lines),
        replayed: 'game',
      },
    })
  }
  entries.push(...settled)
  for (const x of list.章)
    for (const c of x.改动.filter((c) => c.状态 !== '在用')) {
      const [room] = c.房间.match(ROOM) ?? ['']
      const all = [...entries, ...before.entries, ...(before.sent?.values() ?? [])]
      if (all.some((e) => e.chapter === x.章 && e.rooms.includes(room))) continue
      const what = `${x.章} ${c.房间}：清单写着「${c.状态.slice(0, 12)}」`
      // It came and went between two syncs. There is nothing to keep, and nothing to wait for.
      must(c.状态.startsWith(TAKEN), `${what}，库里和 extra.json 的 kept 里都没有它`)
      notes.push(`${what}，网站上从来没有过它，不放`)
    }
  /** The file of a lead, and which version it was made from. Its own keys say that: what `at` names can be older. */
  const withFile = async ({ chapter, rooms: named, on, at, zero_by }: Lead, name: string) => {
    const path = join(dirname(extra.leadsIn ?? ''), KEYS, name)
    must(extra.leadsIn && existsSync(path), `没有 ${KEYS} 文件夹里的 ${name}`)
    const body = readFileSync(path)
    const lines = split(body.toString())
    const { history } = official[chapter]
    const newest = await openFiles(chapter, history.v.length - 1)
    const mine = rooms(flat(lines, newest.reads, newest.name))
    const is = new Map(fingerprints(mine))
    const apart = (c: { rooms: Fingerprint[] }) => c.rooms.filter(([r, h]) => is.get(r) !== h).length
    const now = chapters.find((c) => c.id === chapter)
    const was = before.chapters?.get(chapter)
    const all = [...collected(now), ...(was && 'ours' in was ? collected(was) : [])]
    must(on !== 'ours' || all.length, `on 写着 ours，可是 ${chapter} 没有收录版`)
    // Once its frames are in there as a -0f, ours has the same keys. Then it is still told against the one before.
    const isNew = (c: { rooms: Fingerprint[] }) =>
      c.rooms.some(([r, h]) => meant(r, (x) => named.includes(x)) && is.get(r) !== h)
    const could = zero_by && all.some(isNew) ? all.filter(isNew) : all
    const [from] = on === 'ours' ? could.sort((a, b) => apart(a) - apart(b)) : []
    // In a chapter of three rooms two others are too many to tell by. Then it is the one that the lead was found on.
    const n = versionAt(chapter, from?.commit ?? whichBase(mine, history)?.commit ?? at)
    const f = await openFiles(chapter, n)
    const ours = from && (files.get(from.sha)?.body ?? (await before.file?.(from.sha)))
    must(!from || ours, `找不到 ${name} 改自的那一份收录版 ${from?.name}`)
    const against = ours ? withOurs(f, split(ours.toString())) : f
    const what = from ? `收录版（${from.frames} 帧）` : ` ${moment(history.v[n][0]).slice(0, 10)} 的官方版`

    const labels = (l: string[]) => rooms(flat(l, f.reads, f.name)).map((r) => r.id)
    const [has, theirs] = [labels(lines), labels(against.lines)]
    const lost = theirs.filter((r) => !has.includes(r))
    must(
      has.join() === theirs.join(),
      `${name} 的房间和${what}对不上${lost.length ? `，少了 ${lost.slice(0, 6).join('、')}` : ''}，要写整章的`,
    )
    const known = { lines: [...against.lines, ...f.lines], reads: f.reads }
    const [odd] = forbidden(lines, known, f.name)
    must(!odd, `${name} 第 ${odd?.[0]} 行“${odd?.[1].slice(0, 40)}”不能有，只能有按键、注释和原来就有的指令`)
    const said = comments(lines.join('\n'), known).find(([, text]) => inside(text))
    must(!said, `${name} 第 ${said?.[0]} 行的注释里有“${inside(said?.[1] ?? '')}”，外面的人看不懂，删掉它`)
    const blocks = diff(against, lines)
    must(blocks.length, `${name} 和${what}一样，一间都没改`)
    const put = apply(against, blocks)
    const print = (l: string[], reads: Reads) => signature(fingerprints(rooms(flat(l, reads, f.name))))
    must(print(put.lines, put.reads) === print(lines, f.reads), `${name} 改的地方对不到${what}的行上`)
    return { name, body, lines, from, n, f, against, blocks, what }
  }
  const place = async (lead: Lead): Promise<Entry> => {
    const { at, file, on, plays_through, ...words } = lead
    const own = file ? await withFile(lead, file) : undefined
    const n = own?.n ?? versionAt(lead.chapter, at, lead.id)
    const f = own?.f ?? (await openFiles(lead.chapter, n))
    const is = (r: Pick<Room, 'id'>, id: string) => meant(r.id, (x) => x === id)
    const all = rooms(flat(f.lines, f.reads, f.name))
    const lost = lead.rooms.filter((id) => !all.some((r) => is(r, id)))
    must(!lost.length, `${lead.id}：官方文件里找不到 ${lost.join('、')}`)
    const found = all.filter((r) => lead.rooms.some((id) => is(r, id)))
    // It can also be a visitor who made it come true.
    const did =
      lead.done_by && [...entries, ...(before.sent?.values() ?? [])].find((e) => e.id === lead.done_by)
    must(
      !lead.done_by || (did && did.status === 'verified'),
      `${lead.id}：写着已经做成，见 ${lead.done_by}，可是没有这一处，或者它还没过实机`,
    )
    must(
      !lead.zero_by || entries.some((e) => e.id === lead.zero_by && e.by_room),
      `${lead.id}：写着早的几帧已经以 -0f 并进去，见 ${lead.zero_by}，可是没有这一处，或者它不是 -0f`,
    )
    const base = baseOf(lead.chapter, n, f)
    const entry: Entry = {
      ...words,
      status: 'lead',
      order: played(f)(found[0].file, found[0].line),
      base: { ...base, file: found[0].file },
      before: fingerprints(found),
      places: Object.fromEntries(found.map((r) => [r.id, [r.file, r.line, r.raw.length]])),
    }
    if (!own) return entry
    const { from, against, blocks, what } = own
    const named = (id: string) => lead.rooms.some((r) => is({ id }, r))
    const keys = leadKeys(against, blocks, named, fingerprints(all))
    const other = writeRooms(keys.changed)
    must(
      keys.changed.length <= mostOf(lead.chapter).rooms,
      `${file} 和${what}有 ${keys.changed.length} 间不一样，不像只换了线索那几间`,
    )
    must(
      keys.entry.after.some(([id]) => named(id)),
      `${file} 换的是 ${other}，线索写的是 ${writeRooms(lead.rooms)}`,
    )
    const { time, frames } = from ?? base
    const told = times(own.lines)[base.timing]
    const was = open.find((e) => e.id === lead.id && e.on?.sha === from?.sha)?.on
    must(
      !plays_through || told?.frames === frames,
      `写着放得到底、总计时不变，可是 ${file} 里的计时是 ${told?.frames ?? '空的'}，${what.trim()}是 ${frames}`,
    )
    return {
      ...entry,
      ...keys.entry,
      // Among those that were ours the same file is called something else. For the lead it stays what it was.
      ...(from && { on: { sha: from.sha, name: was?.name ?? from.name, time, frames, keys: keys.was } }),
      plays_through: plays_through || undefined,
      download: {
        ...(told ?? { time, frames }),
        ...keep(lead.chapter, own.name, own.body),
        needs: readsOf(own.lines),
        replayed: null,
      },
    }
  }
  if (extra.leadsIn) {
    const { leads, wrong } = readLeads(extra.leadsIn)
    for (const lead of leads)
      await place(leadInOurWords(lead)).then(
        (e) => entries.push(e),
        ({ message }: Error) =>
          wrong.push({
            id: lead.id,
            why: message.startsWith(lead.id + '：') ? message : `${lead.id}：${message}`,
          }),
      )
    // One that is not right stays as the site has it, and nothing else waits for it. When nobody can tell which
    // one it is, none of the others counts as missing either.
    for (const { id, why } of wrong) {
      notes.push(`没放上去的线索：${why}`)
      entries.push(...open.filter((o) => (!id || o.id === id) && !entries.some((e) => e.id === o.id)))
    }
  } else for (const lead of extra.leads) entries.push(await place(lead))
  const twice = entries.map((e) => e.id).filter((id, i, a) => a.indexOf(id) !== i)
  must(!twice.length, `编号重了：${twice.join('、')}`)
  for (const e of entries) {
    const text = JSON.stringify([e.how, e.detail, e.tried, e.by_room])
    for (const [theirs, ours] of WORDS)
      must(text.search(theirs) < 0, `${e.id}：说明里的“${text.match(theirs)?.[0]}”要写成“${ours}”`)
  }

  /* ---------- maps and routes ---------- */
  const maps: Rows['maps'] = []
  const plans = new Map<string, { made: string; rooms: Map<string, RoomMap> }>()
  for (const id of CHAPTERS) {
    const raw = read(`routes/rooms/${id}.json`)
    const { 格式, rooms: list } = JSON.parse(raw.toString()) as { 格式: string; rooms: RoomMap[] }
    must(格式 === 'celeste-rooms/2', `${id}：房间图的格式是 ${格式}，要用现在的工具重导`)
    plans.set(id, { made: hash(raw).slice(0, 12), rooms: new Map(list.map((r) => [r.name, r])) })
    for (const r of list) {
      const drawn = JSON.stringify(mapOf(r))
      maps.push({
        chapter: id,
        room: r.name,
        sha: hash(drawn).slice(0, 12),
        body: gzipSync(drawn, { level: 9 }),
      })
    }
  }
  const tracks: Rows['tracks'] = []
  const keeps: string[] = []
  type From = { lines: string[]; reads: Reads; path: string; commit?: string; lead?: true }
  const planOf = (t: Listed) => {
    const plan = plans.get(roomsOf(t.章))
    must(plan, `${t.路线}：没有它的房间图`)
    return plan
  }
  /** What a route in the database says it was made of. */
  const madeOf = (t: Listed, print: string, only?: string[]) =>
    [CUTTER, print, planOf(t).made, ...(only ? [hash(only.join()).slice(0, 6)] : [])].join('-')
  /** The site has it, cut in the very same way. */
  const stored = (t: Listed, made: string) => {
    const sha = t.sha256.slice(0, 12)
    if (before.tracks.get(sha) !== made) return false
    tracks.push({ sha, chapter: t.章, d: { made } as TrackInfo, pieces: null })
    return true
  }
  /** `only`: the rooms to keep of it. */
  const draw = (t: Listed, { lines, reads, path, commit, lead }: From, only?: string[]) => {
    const sha = t.sha256.slice(0, 12)
    const plan = planOf(t)
    const raw = read('routes/' + t.路线)
    const print = hash(raw).slice(0, 12)
    must((t.路线指纹 ?? print) === print, `${t.路线}：路线指纹对不上`)
    const made = madeOf(t, print, only)
    must(hash(unsplit(lines)) === t.sha256, `${t.路线}：和它对应的 .tas 对不上`)
    const told = times(lines)
    // What a lead says about its time is that of the file it was made from: it does not have to get to the end.
    if (!lead && t.计时种类 === '没写')
      must(!Object.keys(told).length, `${t.路线}：写着没写计时，可是 .tas 里有`)
    else if (!lead) must(told[t.计时种类 as Kind]?.frames === t.总计时, `${t.路线}：计时和 .tas 对不上`)
    if (stored(t, made)) return
    const track = JSON.parse(raw.toString()) as Track
    must(track.格式 === 'celeste-route/2', `${t.路线}：格式是 ${track.格式}，要用现在的工具重导`)
    const timed = track.t.split('1').length - 1 + track.没放的
    must(lead || timed === t.总计时, `${t.路线}：逐帧加起来 ${timed} 帧，应该是 ${t.总计时} 帧`)
    const { lost, d, pieces } = kept(cut(track, flat(lines, reads, path), plan.rooms, lead), only)
    if (lost.length) notes.push(`${t.路线}：里面没有 ${lost.join('、')}，页面上只比按键`)
    tracks.push({
      sha,
      chapter: t.章,
      d: {
        made,
        source: commit ? 'official' : 'atelier',
        commit,
        frames: t.总计时,
        ...d,
        ...(lead && { without: lost }),
      },
      pieces,
    })
  }
  type Whole = Listed & { 提交?: string }
  const index = JSON.parse(read('routes/index.json').toString()) as Whole[]
  const drawWhole = async (t: Whole) => {
    const o = official[t.章]
    if (t.提交) {
      const n = o.history.v.findIndex((v) => v[3].startsWith(t.提交!))
      must(n >= 0, `${t.章}：官方历史里没有提交 ${t.提交}`)
      // The commit the list names is the last one that touched the file; a file it reads may be newer.
      const at = o.history.v.findLastIndex((v) => v[6].startsWith(t.sha256.slice(0, 12)))
      const { name: path, ...text } = await openFiles(t.章, at < 0 ? n : at)
      draw(t, { ...text, path, commit: o.history.v[at < 0 ? n : at][3] })
    } else {
      const ours = chapters.find((c) => c.id === t.章)!.ours.find((v) => v.sha === t.sha256)
      must(ours, `路线 ${t.路线} 对应的文件不是现在的收录版`)
      const { reads, name: path } = await openFiles(t.章, versionAt(t.章, ours.base.commit))
      draw(t, { lines: split(files.get(t.sha256)!.body.toString()), reads, path })
    }
  }
  for (const [i, t] of index.entries()) {
    await drawWhole(t)
    say(`路线 ${i + 1}/${index.length}`)
  }
  // What the next two lists bring is good to have. Something wrong in them does not hold up new frames.
  const late = async <T>(what: string, work: () => T | Promise<T>) => {
    try {
      return await work()
    } catch (e) {
      notes.push(`${what}：${(e as Error).message}`)
    }
  }
  const listed = async <T extends Listed>(name: string): Promise<T[]> =>
    existsSync(join(folder, name))
      ? ((await late(`${name} 读不了，先当没有`, () => JSON.parse(read(name).toString()) as T[])) ?? [])
      : []
  /** The rooms to draw of files that are not the ones of today. A file can be on both lists. */
  const some = new Map<string, { t: Listed; from: From; only: Set<string> }>()
  const want = (t: Listed, from: From, only: string[]) => {
    if (tracks.some((x) => x.sha === t.sha256.slice(0, 12))) return
    const has = some.get(t.sha256) ?? { t, from, only: new Set() }
    only.forEach((id) => has.only.add(id))
    some.set(t.sha256, has)
  }
  // Those of other kinds: the official one and ours. Without both, those that the site has stay as well.
  for (const t of await listed<Whole>('routes/index_别的种类.json'))
    if (taken.includes(t.章))
      await drawWhole(t).catch((e: Error) => {
        notes.push(`没放上去的路线：${e.message}`)
      })
  for (const id of taken) {
    if (tracks.filter((t) => t.chapter === id).length === 2) continue
    stays.push(id)
    notes.push(`${id}：官方的和我们的两条路线没到齐，网站上有的先留着`)
  }
  const sent = [...(before.sent?.values() ?? [])]
  /** Whoever went on with a file of ours, visitors and leads: that one is needed for as long as they are here. */
  const onward = [...sent, ...entries].filter((e) => e.on)
  // The file of one change, for rooms in which ours has more than that one, or another one.
  for (const t of await listed<Single>('routes/index_单处.json'))
    await late('没放上去的路线', async () => {
      const e = [...entries, ...sent].find((e) => e.download?.sha === t.sha256)
      must(e, `${t.路线}：没有哪一处的文件是它`)
      const body = files.get(t.sha256)?.body ?? read('single/' + t.单处)
      const { reads, name: path } = await openFiles(t.章, versionAt(t.章, e.base.commit))
      want(t, { lines: split(body.toString()), reads, path }, t.不一样的房间)
    })
  // The file of a lead, in the rooms that it changes. It does not have to go any further than that.
  for (const t of await listed<Listed & { 线索: string; 不一样的房间: string[] }>('routes/index_线索.json'))
    await late('没放上去的线索路线', async () => {
      const e = entries.find((e) => e.status === 'lead' && e.id === t.线索)
      must(e?.download?.sha === t.sha256, `${t.路线}：不是线索 ${t.线索} 现在带的那一份`)
      const { reads, name: path } = await openFiles(t.章, versionAt(t.章, e.base.commit))
      // Where the lead as it is written now was not taken, the site still has the file it had.
      const body = files.get(t.sha256)?.body ?? (await before.file?.(t.sha256))
      must(body, `${t.路线}：没有它的 .tas`)
      want(t, { lines: split(body.toString()), reads, path, lead: true }, t.不一样的房间)
    })
  // One that nobody drew anew, or whose list cannot be read, keeps what the site has.
  for (const e of entries.filter((e) => e.status === 'lead' && e.download))
    if (before.tracks.has(e.download!.sha.slice(0, 12))) keeps.push(e.download!.sha.slice(0, 12))
  // Nobody draws what was ours in a file of another kind, but it was drawn while it was the one. Whatever was put into
  // it is still held against it.
  for (const e of onward) if (before.tracks.has(e.on!.sha.slice(0, 12))) keeps.push(e.on!.sha.slice(0, 12))
  /** Which official version a file that was ours was made on, as the site has it. It does not become another one when
   *  the file is not the latest any more: a list can name the commit before, where only a file that it reads changed. */
  const bases = new Map([
    ...onward.map((e) => [e.on!.sha.slice(0, 12), e.base.commit] as const),
    ...[...(before.chapters?.values() ?? [])].flatMap((c) =>
      'ours' in c
        ? [...c.ours, ...(c.older ?? [])].map((f) => [f.sha.slice(0, 12), f.base.commit] as const)
        : [],
    ),
  ])
  // Ours as it was before. Each room that is another one than the official today is taken from the last file
  // that played it neither like that nor the way ours does now.
  const since = (t: Earlier) => `${t.上线.padEnd(19, ' ')} ${t.换下 ?? '~'}`
  const past = await listed<Earlier>('routes/index_上一版.json')
  for (const t of past.sort((a, b) => (since(a) < since(b) ? 1 : -1)))
    await late('没放上去的上一版', async () => {
      const chapter = chapters.find((c) => c.id === t.章)
      const [ours] = chapter?.ours ?? []
      if (!chapter || !ours) return
      must(DAY.test(t.上线), `${t.文件}：上线要写成 2030-01-04 16:34 这样，只知道哪天就写到天`)
      const body = read(t.文件.replaceAll('\\', '/'))
      must(hash(body) === t.sha256, `${t.文件}：SHA-256 对不上`)
      const lines = split(body.toString())
      const kind = t.计时种类 as Kind
      const timing = times(lines)[kind]
      must(timing, `${t.文件}：没有${kind}`)
      const o = official[t.章]
      const said = versionAt(t.章, t.改自, t.文件)
      const base = bases.get(t.sha256.slice(0, 12))
      const n = base ? versionAt(t.章, base, t.文件) : said
      const { reads, name: path } = await openFiles(t.章, n)
      const [now, today] = [ours.rooms, roomsNow(o.now)].map((r) => new Map(r))
      const older = chapter.older ?? []
      const taken = new Set(older.flatMap((f) => f.rooms.map(([id]) => id)))
      const changed = (id: string) => now.has(id) && now.get(id) !== today.get(id) && !taken.has(id)
      const keys = fingerprints(rooms(flat(lines, reads, path)))
      const own = keys.filter(([id, h]) => changed(id) && h !== now.get(id) && h !== today.get(id))
      // Somebody who went on with this file is compared with it in each of their rooms, also where ours is back at
      // the official keys.
      const compared = onward.flatMap((e) => (e.on!.sha === t.sha256 ? e.on!.keys.map(([id]) => id) : []))
      if (!own.length && !compared.length) return
      const [day, time] = t.上线.split(/[ T]/)
      const file: Older = {
        ...timing,
        ...keep(t.章, t.文件.replace(/^.*[\\/]/, ''), body),
        timing: kind,
        reads: readsOf(lines),
        base: { commit: o.history.v[n][3] },
        at: time ? moment(`${day}T${time.padEnd(8, ':00')}`) : day,
        rooms: own,
        keys,
      }
      chapter.older = [...older, file]
      want(t, { lines, reads, path }, [...new Set([...own.map(([id]) => id), ...compared])])
    })
  // Whoever sends something in can have gone on with one that no room above is taken from: then something was put
  // into another room since. The last few of each chapter are kept to tell, and those somebody did go on with.
  const went = new Set(onward.map((e) => e.on!.sha.slice(0, 12)))
  const put = join(folder, '以前')
  type Lying = { name: string; id: string; sha: string; last: number; at: number; body?: Buffer }
  const lying = (existsSync(put) ? readdirSync(put) : []).flatMap((name): Lying[] => {
    const [, id, sha] = /^(\w+)_([0-9a-f]{12})\.tas$/.exec(name) ?? []
    return sha ? [{ name, id, sha, last: +went.has(sha), at: statSync(join(put, name)).mtimeMs }] : []
  })
  // Of the other kinds nobody puts them there. The site has every file that ever was ours.
  for (const { id } of chapters.filter((c) => !CHAPTERS.includes(c.id)))
    for (const [at, v] of (before.chapters?.get(id)?.versions ?? []).entries()) {
      const sha = v.sha.slice(0, 12)
      const body = await before.file?.(v.sha)
      if (!bases.has(sha)) bases.set(sha, v.base)
      if (body) lying.push({ name: `${id}_${sha}.tas`, id, sha, last: +went.has(sha), at, body })
    }
  for (const chapter of chapters) {
    const [ours] = chapter.ours
    const has = (sha: string) =>
      [...chapter.ours, ...(chapter.older ?? [])].some((f) => f.sha.startsWith(sha))
    if (!ours) continue
    const more = lying.filter((f) => f.id === chapter.id && !has(f.sha))
    for (const f of more.sort((a, b) => b.last - a.last || b.at - a.at)) {
      if ((chapter.older?.length ?? 0) >= KEPT && !f.last) break
      await late('没放上去的旧收录版', async () => {
        const body = f.body ?? read(join('以前', f.name))
        must(hash(body).startsWith(f.sha), `${f.name}：SHA-256 对不上`)
        const lines = split(body.toString())
        const timing = times(lines)[ours.timing]
        const { history } = official[f.id]
        const now = await openFiles(f.id, history.v.length - 1)
        const commit = bases.get(f.sha) ?? whichBase(rooms(flat(lines, now.reads, now.name)), history)?.commit
        must(timing && commit, `${f.name}：看不出是照官方哪一版改的`)
        const { reads, name: path } = await openFiles(f.id, versionAt(f.id, commit, f.name))
        const older: Older = {
          ...timing,
          ...keep(f.id, f.name, body),
          ...{ timing: ours.timing, reads: readsOf(lines), base: { commit }, at: '', rooms: [] },
          keys: fingerprints(rooms(flat(lines, reads, path))),
        }
        chapter.older = [...(chapter.older ?? []), older]
      })
    }
  }
  for (const { t, from, only } of some.values())
    await late('没放上去的路线', () => draw(t, from, [...only].sort()))
  // Older official versions. Each other way that a room with a change or a lead in it was ever played is taken from
  // the newest version that has it, and nothing else is cut out of that one.
  const OLD = 'routes/index_旧版.json'
  const old = await listed<Whole>(OLD)
  const versionIn = (t: Whole) => {
    const v = official[t.章]?.history.v ?? []
    const is = (x: (typeof v)[number]) => x[6].startsWith(t.sha256.slice(0, 12))
    const n = v.findIndex((x) => !!t.提交 && x[3].startsWith(t.提交) && is(x))
    return n < 0 ? v.findLastIndex(is) : n
  }
  const failed: string[] = []
  if (existsSync(join(folder, OLD)) && !old.length) {
    const theirs = Object.values(official).flatMap((o) => o.history.v.map((x) => x[6].slice(0, 12)))
    keeps.push(...theirs.filter((sha) => before.tracks.has(sha)))
  }
  for (const id of new Set(old.map((t) => t.章))) {
    const own = new Set([...entries, ...sent].filter((e) => e.chapter === id).flatMap((e) => e.rooms))
    const o = official[id]
    if (!o) {
      failed.push(`没有 ${id} 这一章`)
      continue
    }
    const ways = (n: number) =>
      (n < 0 ? [] : roomsAt(o, n)).map(([room, h]) => ({ room, way: `${room} ${h}` }))
    const has = new Set(roomsNow(o.now).map(([room, h]) => `${room} ${h}`))
    for (const t of index.filter((t) => t.章 === id && t.提交))
      ways(versionIn(t)).forEach((w) => has.add(w.way))
    const mine = old.filter((t) => t.章 === id).map((t) => ({ t, n: versionIn(t) }))
    for (const [i, { t, n }] of mine.sort((a, b) => b.n - a.n).entries()) {
      const sha = t.sha256.slice(0, 12)
      if (tracks.some((x) => x.sha === sha)) continue
      try {
        must(n >= 0, `${t.路线}：官方历史里没有这一份`)
        const news = ways(n).filter(({ room, way }) => meant(room, (id) => own.has(id)) && !has.has(way))
        if (!news.length) continue
        const only = news.map((w) => w.room).sort()
        if (!t.路线指纹 || !stored(t, madeOf(t, t.路线指纹, only))) {
          say(`路线，${id} 的旧版 ${i + 1}/${mine.length}`)
          const { name: path, ...text } = await openFiles(id, n)
          draw(t, { ...text, path, commit: o.history.v[n][3] }, only)
        }
        news.forEach((w) => has.add(w.way))
      } catch (e) {
        failed.push((e as Error).message)
        if (before.tracks.has(sha)) keeps.push(sha)
      }
    }
  }
  if (failed.length) {
    const more = failed.length > 5 ? `，一共 ${failed.length} 份` : ''
    notes.push(`没放上去的旧版路线：${failed.slice(0, 5).join('；')}${more}`)
  }
  const drawn = (c: Chapter) => {
    const sha = c.ours[0].sha.slice(0, 12)
    return tracks.some((t) => t.sha === sha) || (stays.includes(c.id) && before.tracks.has(sha))
  }
  for (const c of chapters)
    if (c.ours.length && !drawn(c)) notes.push(`${c.id}：收录版的路线还没导出，页面上先只比按键`)
  const { uploader } = extra
  must(uploader, 'extra.json 里没有写 uploader，也就是谁上传的')
  const { runs, zips } = await wentWhole(extra.whole).catch((e) => {
    // What it says does not fit together: somebody has to look at that first.
    if (e instanceof Refused) throw e
    // New changes do not have to wait for this. What the site says about it stays as it is.
    notes.push(`整份实机的结果先不动，${extra.whole} 读不了：${(e as Error).message}`)
    return { runs: [], zips: [] }
  })
  async function wentWhole(file?: string): Promise<{ runs: Other[]; zips: Packed[] }> {
    if (!file) return { runs: [], zips: [] }
    const lost = new Set<string>()
    const runs = await wholeRuns(
      file,
      [...entries, ...sent.filter((e) => !entries.some((x) => x.split?.of === e.id))],
      (name) => called.get(name),
      (name) => lost.add(name),
      (id) => before.came?.get(id),
    )
    if (lost.size) notes.push(`整份实机以后又变了的，先照按键认，等下回重放：${[...lost].sort().join('、')}`)
    const { now, made } = packs(file, runs, (id) => before.chapters?.get(id)?.zip)
    return { runs: runs.map((o) => ({ ...o, ...(now.has(o.id) && { zip: now.get(o.id) }) })), zips: made }
  }
  // A file with changes of its own has one row for them and for how it went.
  for (const [i, c] of chapters.entries()) {
    if (CHAPTERS.includes(c.id)) continue
    const was = before.chapters?.get(c.id)
    const {
      run,
      zip,
      with: used = [],
      not = [],
      gone,
      shares,
    }: Partial<Other> = runs.find((o) => o.id === c.id) ?? was ?? {}
    chapters[i] = { ...c, run, zip, with: used, not, ...(gone && { gone }), ...(shares && { shares }) }
  }
  const others = runs.filter((o) => !chapters.some((c) => c.id === o.id))
  notes.push(...shorten(folder, entries, called, before.entries, (id) => !!before.sent?.has(id)))
  const all = { files: [...files.values()], tracks, maps }
  return { uploader, entries, chapters, others, ...all, zips, relabelled, stays, keeps, notes }
}
