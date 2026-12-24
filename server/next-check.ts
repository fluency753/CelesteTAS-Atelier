// Works out everything the site shows about a file or a lead somebody sent in. Nothing the sender or their
// browser claims is taken over: the chapter, the official version it was made from, the frames it saves and
// the lines it changes all come out of the file itself, held against the official ones.
import {
  check,
  clock,
  flat,
  inFile,
  readOf,
  rooms,
  split,
  times,
  whichChapter,
  type Fingerprint,
  type Kind,
  type Room,
} from '../next/core.js'
import { HIDDEN, LIMITS, comments, forbidden, unrolled } from '../next/desk.js'
import { Problem, hash } from './core.js'
import type { Base, Brief, Chapter, Detail } from './next-data.js'
import { diff, played, shape, startsOf, type Block, type Files } from './next-diff.js'
import { moment, officialText, readsOf, roomsNow, type Fetch, type Official } from './next-official.js'

/** What the site knows that a file is held against. */
export type Known = {
  rooms: { id: string; rooms: Fingerprint[] }[]
  history: (chapter: string) => Promise<Official>
  chapters: Map<string, Chapter>
  /** What is on the site. */
  entries: Brief[]
  github: Fetch
}
/** An entry without its address, its sentence and its name. */
export type Made = Omit<Brief, 'id' | 'how' | 'by'> & Detail
export type FromFile = {
  entry: Made
  comments: [line: number, text: string][]
  bytes: number
  lines: number
}

const no = (code: string, say: string, more: Record<string, unknown> = {}): never => {
  throw new Problem(code, 422, { field: 'text', say, ...more })
}
const few = (list: string[], n = 6) =>
  list.slice(0, n).join('、') + (list.length > n ? ` 等 ${list.length} 间` : '')

/** Entries that already have these keys in these rooms, or null when some room is played in a new way. */
export function already(
  after: Fingerprint[],
  chapter: string,
  known: Pick<Known, 'chapters'> & { entries: Pick<Brief, 'id' | 'chapter' | 'after'>[] },
) {
  const ours = new Map(known.chapters.get(chapter)?.ours[0]?.rooms)
  const here = known.entries.filter((e) => e.chapter === chapter && e.after)
  const ids = after.map(
    ([room, keys]) =>
      (
        here.find((e) => e.after!.some(([r, k]) => r === room && k === keys)) ??
        (ours.get(room) === keys ? here.find((e) => e.after!.some(([r]) => r === room)) : undefined)
      )?.id,
  )
  return ids.includes(undefined) ? null : [...new Set(ids as string[])]
}

export async function fromFile(text: string, hint: string, known: Known): Promise<FromFile> {
  const bytes = Buffer.byteLength(text)
  if (bytes > LIMITS.file)
    no('TOO_BIG', `文件太大了，最多 ${LIMITS.file / 1000} KB。官方最长的一份也就 36 KB。`)
  const lines = split(text)
  if (lines.length > LIMITS.lines) no('TOO_BIG', `行数太多了，最多 ${LIMITS.lines} 行。`)
  const odd = forbidden(lines)
  if (odd.length) refuseLines(odd)
  if (unrolled(lines) > LIMITS.unrolled) no('TOO_BIG', 'Repeat 展开以后太长了，不像一章的 TAS。')
  if (lines.filter((l) => readOf(l)).length > LIMITS.reads) no('TOO_BIG', 'Read 太多了，不像一章的 TAS。')

  const chapter = whichChapter(rooms(flat(lines)), known.rooms, hint)
  if (!chapter) return no('UNKNOWN_CHAPTER', '认不出是哪一章。要交整份 .tas，里面得有 #lvl_ 开头的房间标记。')
  const o = await known.history(chapter)
  const open = (commit: string) =>
    officialText(known.github, o, commit).catch(() => {
      throw new Problem('GITHUB_UNAVAILABLE', 502, { say: '官方仓库这会儿连不上，过几分钟再交。' })
    })
  const now = await open(o.now.commit)
  const today = roomsNow(o.now).map(([id, h]) => ({ id, h }))
  const { base } = check(text, { ...o.now, rooms: today }, o.history, now.reads)
  if (!base) return no('UNKNOWN_BASE', `和 ${chapter} 的哪一版官方文件都差太多，认不出是在哪一版上改的。`)
  const n = o.history.v.findLastIndex((v) => v[3] === base.commit)
  const [date, by, , commit, path, , key] = o.history.v[n]
  const current = key === o.now.text
  const { lines: old, reads } = current ? now : await open(commit)
  const f: Files = { name: path, lines: old, reads }
  const more = forbidden(lines, f)
  if (more.length) refuseLines(more)

  const whole = flat(old, reads, path)
  if (lines.length > whole.length + 800)
    no('TOO_MUCH', `比官方版多出 ${lines.length - whole.length} 行，多得不像只改了一处。`)

  // The same rooms, in the same order.
  const was = rooms(whole)
  const is = rooms(flat(lines, reads, path))
  const mine = new Map(is.map((r) => [r.id, r]))
  const lost = was.filter((r) => !mine.has(r.id)).map((r) => r.id || '开头')
  const extra = is.filter((r) => !was.some((w) => w.id === r.id)).map((r) => r.id || '开头')
  if (lost.length || extra.length)
    no(
      'OTHER_ROOMS',
      `房间和官方版对不上：${[lost.length ? `少了 ${few(lost)}` : '', extra.length ? `多了 ${few(extra)}` : ''].filter(Boolean).join('，')}。要交整份文件；要是走的房间真的不一样，先交一条线索说清楚。`,
    )
  if (is.some((r, i) => r.id !== was[i].id))
    no('OTHER_ROOMS', '走房间的先后和官方版不一样。先交一条线索说清楚。')
  const changed = was.filter((r) => mine.get(r.id)!.h !== r.h)
  if (!changed.length) return no('NOTHING_CHANGED', `按键和 ${chapter} 的官方版一样，一间都没改。`)
  if (changed.length > 12) no('TOO_MUCH', `改了 ${changed.length} 间。一份只收一处，改了几处就分几份交。`)

  // Its own timing, held against that of the version it was made from.
  const [mineTimes, oldTimes] = [times(lines), times(old)]
  const kind: Kind = oldTimes['文件计时'] ? '文件计时' : '章节计时'
  const label = kind === '文件计时' ? 'FileTime' : 'ChapterTime'
  const [time, before] = [mineTimes[kind], oldTimes[kind]]
  if (!before)
    return no('NO_TIMING', '你改的那一版官方文件没写计时，比不出省了几帧。搬到现在的官方版上再交。')
  if (!time)
    return no(
      'NO_TIMING',
      `文件里没有 ${label} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来交。`,
    )
  if (time.time !== clock(time.frames))
    no('ODD_TIMING', `${label} 那一行里，时间和帧数对不上。在 CelesteTAS 里重新跑一遍，让它自己写。`)
  const frames = before.frames - time.frames
  if (frames <= 0)
    no(
      'NOT_FASTER',
      `没有省帧：你这份 ${time.frames} 帧，改自的官方版 ${before.frames} 帧。要是其实省了，在 CelesteTAS 里从头跑一遍，让 ${label} 那一行更新。`,
    )
  if (frames > LIMITS.frames || frames > before.frames / 2)
    no('ODD_TIMING', `计时少了 ${frames} 帧，多半是 ${label} 那一行不对。在 CelesteTAS 里重新跑一遍。`)

  // Does it still fit the official version of today?
  const keysNow = new Map(roomsNow(o.now))
  if (changed.every((r) => keysNow.get(r.id) === mine.get(r.id)!.h))
    no('OFFICIAL_HAS_IT', '官方版已经是这样按的了，不用再交。')
  const moved = changed.filter((r) => keysNow.get(r.id) !== r.h).map((r) => r.id)
  if (moved.length) no('ROOM_MOVED', `${few(moved)} 官方后来也改过。先把你的改动搬到现在的官方版上，再交。`)

  const blocks = place(f, lines, changed, mine)
  const put = blocks.reduce((sum, b) => sum + Math.max(b.new.length, b.old.length), 0)
  if (put > 600) no('TOO_MUCH', `一共换了 ${put} 行。一份只收一处，改了几处就分几份交。`)
  const s = shape(f, blocks)
  const same = already(s.after, chapter, known)
  if (same) no('ALREADY_HERE', '这处已经收过了，按键一模一样。', { ids: same })
  const at = played(f)
  const sha = hash(Buffer.from(text))
  const from: Base = { ...before, timing: kind, file: path, commit, date: moment(date), by, text: key }
  return {
    entry: {
      chapter,
      ...s,
      order: Math.min(...blocks.map((b) => at(b.file, b.from))),
      frames,
      status: 'unverified',
      base: from,
      alone: true,
      with: [],
      blocks,
      starts: startsOf(s.places, blocks, blocks),
      download: {
        ...time,
        sha,
        name: `${chapter}_${s.rooms.map(inFile).join('_')}`.slice(0, 60) + `_${frames}f.tas`,
        needs: readsOf(lines),
        replayed: null,
      },
    },
    comments: comments(text, f),
    bytes,
    lines: lines.length,
  }
}
function refuseLines(odd: [line: number, text: string][]): never {
  const what = (t: string) => {
    if (HIDDEN.test(t)) return '有看不见的字符'
    if (t.length > LIMITS.line) return `太长，一行最多 ${LIMITS.line} 个字`
    return t.startsWith('***') ? '是断点' : `“${t.slice(0, 40)}”`
  }
  const show = ([n, t]: [number, string]) => `第 ${n} 行${what(t)}`
  return no(
    'LINE_NOT_ALLOWED',
    `${odd.slice(0, 3).map(show).join('，')}${odd.length > 3 ? `，一共 ${odd.length} 行` : ''}。这样的行不收，删掉再交。只收按键、注释和你改的那一版官方文件里有的指令。`,
    { lines: odd.slice(0, 20) },
  )
}
/** The lines to replace, tried out once: put into the official file they have to give the same keys. */
function place(f: Files, lines: string[], changed: Room[], mine: Map<string, Room>): Block[] {
  try {
    const blocks = diff(f, lines)
    const { after } = shape(f, blocks)
    const fits = after.length === changed.length && after.every(([id, h]) => mine.get(id)?.h === h)
    if (blocks.length && fits) return blocks
  } catch (e) {
    if (!(e instanceof Problem)) throw e
  }
  return no('CANNOT_PLACE', '没法把你的改动对到官方文件的行上。在官方版上只改要改的那几行，再交。')
}

/** A lead is about rooms of the official version of today. */
export async function fromLead(
  want: { chapter: string; rooms: string[]; frames: number },
  known: Pick<Known, 'history'>,
): Promise<Made> {
  const { now, history } = await known.history(want.chapter)
  const plain = (id: string) => id.split('#')[0]
  const found = now.rooms.filter(([id]) => want.rooms.includes(plain(id)))
  const missing = want.rooms.filter((r) => !found.some(([id]) => plain(id) === r))
  if (missing.length || !found.length)
    throw new Problem('BAD_FIELD', 422, {
      field: 'rooms',
      say: `${want.chapter} 的官方版里没有这间房：${few(missing)}。`,
    })
  let line = 0
  const starts = new Map(
    now.rooms.map(([id, , , , length]) => {
      const at = line
      line += length + 2
      return [id, at]
    }),
  )
  const v = history.v.findLast((v) => v[3] === now.commit)!
  return {
    chapter: want.chapter,
    rooms: want.rooms,
    order: starts.get(found[0][0])!,
    frames: want.frames,
    status: 'lead',
    base: {
      time: now.time,
      frames: now.frames,
      timing: now.kind,
      file: found[0][2],
      commit: now.commit,
      date: moment(v[0]),
      by: now.who,
      text: now.text,
    },
    before: found.map(([id, h]) => [id, h]),
    places: Object.fromEntries(found.map(([id, , file, line, length]) => [id, [file, line, length]])),
  }
}
