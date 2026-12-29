// Works out everything the site shows about a file or a lead somebody sent in. Nothing the sender or their
// browser claims is taken over: the chapter, the official version it was made from, the frames it saves and
// the lines it changes all come out of the file itself, held against the official ones.
import {
  check,
  clock,
  dashes,
  fingerprints,
  flat,
  inFile,
  isWhole,
  readOf,
  rooms,
  split,
  times,
  whichFile,
  type Collected,
  type FileRooms,
  type Fingerprint,
  type Kind,
  type Room,
} from '../next/core.js'
import { baseline, isDashless } from '../next/baselines.js'
import { HIDDEN, LIMITS, WHOLE_RUN, comments, forbidden, mostOf, unrolled } from '../next/desk.js'
import { Problem, hash } from './core.js'
import type { Base, Brief, Chapter, Detail, Other } from './next-data.js'
import { diff, leadKeys, played, shape, startsOf, withOurs, type Block, type Files } from './next-diff.js'
import {
  moment,
  officialText,
  readsOf,
  roomsNow,
  type Fetch,
  type Now,
  type Official,
} from './next-official.js'

/** What the site knows that a file is held against. */
export type Known = {
  /** Every file that something can be sent in for. */
  rooms: FileRooms[]
  history: (chapter: string) => Promise<Official>
  chapters: Map<string, Chapter>
  /** How the files of other kinds went in the real game with ours in them. */
  others: Map<string, Pick<Other, 'run' | 'with'>>
  /** What is on the site. */
  entries: Brief[]
  /** The text of a file of ours. */
  file: (sha: string) => Promise<string | undefined>
  /** Of these only the one with this checksum can be what it was made on, and with null none of them. */
  on?: string | null
  github: Fetch
}
/** Every file of ours of a chapter that somebody can have gone on with, the one of today first. */
export const collected = (c?: Pick<Chapter, 'ours' | 'older'>): Collected[] =>
  [...(c?.ours ?? []), ...(c?.older ?? []).map((o) => ({ ...o, rooms: o.keys ?? [] }))]
    .filter((f) => f.rooms.length)
    .map(({ sha, name, time, frames, timing, base, rooms }) => ({
      ...{ sha, name, time, frames, timing, rooms },
      commit: base.commit,
    }))
/** The rooms of every file, with those that ours plays another way, to tell which one somebody has. */
export const allRooms = (today: FileRooms[], chapters: Map<string, Pick<Chapter, 'ours'>>): FileRooms[] =>
  today.map((f) => {
    const now = new Map(f.rooms)
    return { ...f, ours: chapters.get(f.id)?.ours[0]?.rooms.filter(([r, h]) => now.get(r) !== h) }
  })
/** How many frames the official file of today takes. A chapter it plays can have got faster, and nobody wrote that
 *  into this one: then what it took when it was played is right. */
export const framesNow = (chapter: string, now: Pick<Now, 'frames'>, known: Pick<Known, 'others'>) =>
  Math.min(now.frames, known.others.get(chapter)?.run?.official ?? now.frames)
/** An entry without its address, its sentence and its name. */
export type Made = Omit<Brief, 'id' | 'how' | 'how_en' | 'by'> & Detail
export type FromFile = {
  entry: Made
  comments: [line: number, text: string][]
  bytes: number
  lines: number
}

/** The entry worked out once more. What somebody wrote about it, and its address, stay. */
export const again = (made: FromFile, was: Brief & Detail): Brief & Detail => ({
  ...made.entry,
  ...{ id: was.id, how: was.how, how_en: was.how_en, by: was.by },
})
/** What is stored about a file, for another file in its place. Who sent it and what they wrote stay. */
export const instead = <T extends { entry: Brief & Detail }>(d: T, made: FromFile) => ({
  ...d,
  entry: again(made, d.entry),
  ...{ comments: made.comments, bytes: made.bytes, lines: made.lines },
})
const no = (code: string, say: string, more: Record<string, unknown> = {}): never => {
  throw new Problem(code, 422, { field: 'text', say, ...more })
}
const few = (list: string[], n = 6) => {
  const some = list.slice(0, n).join('、')
  return list.length > n ? `${some} 等 ${list.length} 间` : some
}

/** Entries that already have these keys in these rooms, or null when some room is played in a new way. A lead does
 *  not have them: it is not done, and whoever gets it done may play a room the very same way. */
export function already(
  after: Fingerprint[],
  chapter: string,
  known: Pick<Known, 'chapters'> & {
    entries: (Pick<Brief, 'id' | 'chapter' | 'after'> & { status?: string })[]
  },
) {
  const ours = new Map(known.chapters.get(chapter)?.ours[0]?.rooms)
  const here = known.entries.filter((e) => e.chapter === chapter && e.after && e.status !== 'lead')
  const ids = after.map(
    ([room, keys]) =>
      (
        here.find((e) => e.after!.some(([r, k]) => r === room && k === keys)) ??
        (ours.get(room) === keys ? here.find((e) => e.after!.some(([r]) => r === room)) : undefined)
      )?.id,
  )
  return ids.includes(undefined) ? null : [...new Set(ids as string[])]
}

type Of = { chapter?: string; name?: string }
/** What a file is, whatever it is sent in for: of which chapter, made from which version, and in which rooms it is
 *  another one. `of`: which one it is, when somebody said so, and what it was called, which is only a hint. */
async function opened(text: string, of: Of, known: Known, lead = false) {
  const bytes = Buffer.byteLength(text)
  if (bytes > LIMITS.file)
    no('TOO_BIG', `文件太大了，最多 ${LIMITS.file / 1000} KB。官方最长的一份也就 36 KB。`)
  const lines = split(text)
  if (lines.length > LIMITS.lines) no('TOO_BIG', `行数太多了，最多 ${LIMITS.lines} 行。`)
  const odd = forbidden(lines)
  if (odd.length) refuseLines(odd)
  if (unrolled(lines) > LIMITS.unrolled) no('TOO_BIG', 'Repeat 展开以后太长了，不像一章的 TAS。')
  if (lines.filter((l) => readOf(l)).length > LIMITS.reads) no('TOO_BIG', 'Read 太多了，不像一章的 TAS。')

  if (isWhole(lines)) no('WHOLE_RUN', WHOLE_RUN)
  const found = of.chapter ? { id: of.chapter, near: [] } : whichFile(lines, known.rooms, of.name)
  const chapter = found.id
  if (!chapter)
    return found.near.length
      ? no(
          'WHICH_FILE',
          `看不出是哪一份，可能是 ${found.near.map((id) => baseline(id)!.short).join('、')}。在 chapter 里写明再交。`,
          { near: found.near },
        )
      : no('UNKNOWN_CHAPTER', '认不出是哪一份。要交整份 .tas，里面得有 #lvl_ 开头的房间标记。')
  const o = await known.history(chapter)
  const open = (commit: string) =>
    officialText(known.github, o, commit).catch(() => {
      throw new Problem('GITHUB_UNAVAILABLE', 502, { say: '官方仓库这会儿连不上，过几分钟再交。' })
    })
  const now = await open(o.now.commit)
  const today = roomsNow(o.now).map(([id, h]) => ({ id, h }))
  const mineOf = collected(known.chapters.get(chapter)).filter(
    (c) => known.on === undefined || c.sha === known.on,
  )
  const { base, from: on } = check(text, { ...o.now, rooms: today }, o.history, now.reads, mineOf)
  if (!base) return no('UNKNOWN_BASE', `和 ${chapter} 的哪一版官方文件都差太多，认不出是在哪一版上改的。`)
  const n = o.history.v.findLastIndex((v) => v[3] === base.commit)
  const [date, by, , commit, path, , key] = o.history.v[n]
  const current = key === o.now.text
  const { lines: old, reads } = current ? now : await open(commit)
  const f: Files = { name: path, lines: old, reads }
  const more = forbidden(lines, f, path)
  if (more.length) refuseLines(more)

  // What it is held against: our file, when it was made on that one, or else the official version itself.
  const ours = on && (await known.file(on.sha))
  if (on && ours === undefined) throw Error(`the text of ${on.name} is missing`)
  // It is put where the official one is, and reads the same files.
  const against = on ? withOurs(f, split(ours!)) : f
  const what = on ? '收录版' : '官方版'
  const whole = flat(against.lines, reads, against.name)
  const most = mostOf(chapter)
  if (lines.length > whole.length + most.lines + 200)
    no('TOO_MUCH', `比${what}多出 ${lines.length - whole.length} 行，多得不像只改了一处。`)

  // The same rooms, in the same order.
  const was = rooms(whole)
  const is = rooms(flat(lines, reads, against.name))
  const mine = new Map(is.map((r) => [r.id, r]))
  const lost = was.filter((r) => !mine.has(r.id)).map((r) => r.id || '开头')
  const extra = is.filter((r) => !was.some((w) => w.id === r.id)).map((r) => r.id || '开头')
  if (lost.length || extra.length)
    no(
      'OTHER_ROOMS',
      `房间和${what}对不上：${[lost.length ? `少了 ${few(lost)}` : '', extra.length ? `多了 ${few(extra)}` : ''].filter(Boolean).join('，')}。${lead ? '要附整份文件，没做完的那几间留着原来的按键。' : '要交整份文件；要是走的房间真的不一样，先交一条线索说清楚。'}`,
    )
  if (is.some((r, i) => r.id !== was[i].id))
    no(
      'OTHER_ROOMS',
      `走房间的先后和${what}不一样。${lead ? '只写线索，先别附文件。' : '先交一条线索说清楚。'}`,
    )
  const changed = was.filter((r) => mine.get(r.id)!.h !== r.h)
  if (!changed.length) {
    if (!on) return no('NOTHING_CHANGED', `按键和 ${chapter} 的官方版一样，一间都没改。`)
    const official = new Map(rooms(flat(old, reads, path)).map((r) => [r.id, r.h]))
    const all = on.rooms.filter(([id, h]) => official.get(id) !== h)
    return no('ALREADY_HERE', '和收录版一模一样，里面的改动都已经收过了。', {
      ids: already(all, chapter, known) ?? [],
    })
  }
  if (changed.length > most.rooms)
    no('TOO_MUCH', `改了 ${changed.length} 间，最多 ${most.rooms} 间。一份只收一处，改了几处就分几份交。`)
  return {
    ...{ bytes, lines, chapter, o, old, reads, path, key, current, on, f, against, what, mine, changed },
    ...{ commit, date, by },
  }
}
type Opened = Awaited<ReturnType<typeof opened>>
/** The lines that it replaces. */
function blocksOf({ chapter, against, lines, changed, mine, what }: Opened) {
  const most = mostOf(chapter)
  const blocks = place(against, lines, changed, mine, what)
  const put = blocks.reduce((sum, b) => sum + Math.max(b.new.length, b.old.length), 0)
  if (put > most.lines)
    no('TOO_MUCH', `一共换了 ${put} 行，最多 ${most.lines} 行。一份只收一处，改了几处就分几份交。`)
  return blocks
}

export async function fromFile(text: string, of: Of, known: Known): Promise<FromFile> {
  const file = await opened(text, of, known)
  const { bytes, lines, chapter, o, old, reads, path, key, current, on, f, against, what } = file
  const { mine, changed, commit, date, by } = file
  if (isDashless(chapter)) {
    // The official one dashes as well, but only where it is over.
    const fine = new Map(rooms(flat(old, reads, path)).map((r) => [r.id, dashes(r)]))
    const odd = changed.filter((r) => dashes(mine.get(r.id)!) && !fine.get(r.id)).map((r) => r.id || '开头')
    if (odd.length) no('DASHES', `${chapter} 是无冲的，${few(odd)} 里按了冲刺键，官方版这里没有。`)
  }

  // Its own timing, held against that of the version it was made from.
  const [mineTimes, oldTimes] = [times(lines), times(old)]
  const kind: Kind = oldTimes['文件计时'] ? '文件计时' : '章节计时'
  const label = kind === '文件计时' ? 'FileTime' : 'ChapterTime'
  const [time, written] = [mineTimes[kind], oldTimes[kind]]
  const real = framesNow(chapter, o.now, known)
  const under = written && current && real < o.now.frames ? { time: clock(real), frames: real } : written
  const before = on ? { time: on.time, frames: on.frames } : under
  if (!before || !under)
    return no(
      'NO_TIMING',
      o.now.time
        ? '你改的那一版官方文件没写计时，比不出省了几帧。搬到现在的官方版上再交。'
        : `官方的 ${chapter} 没写计时，比不出省了几帧。先交一条线索，说清楚怎么省的。`,
    )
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
      `没有省帧：你这份 ${time.frames} 帧，改自的${what} ${before.frames} 帧。要是其实省了，在 CelesteTAS 里从头跑一遍，让 ${label} 那一行更新。`,
    )
  if (frames > LIMITS.frames || frames > before.frames / 2)
    no('ODD_TIMING', `计时少了 ${frames} 帧，多半是 ${label} 那一行不对。在 CelesteTAS 里重新跑一遍。`)

  // Does it still fit the official version of today?
  const keysNow = new Map(roomsNow(o.now))
  const keysThen = new Map(fingerprints(rooms(flat(old, reads, path))))
  if (changed.every((r) => keysNow.get(r.id) === mine.get(r.id)!.h))
    no('OFFICIAL_HAS_IT', '官方版已经是这样按的了，不用再交。')
  const moved = changed.filter((r) => keysNow.get(r.id) !== keysThen.get(r.id)).map((r) => r.id)
  if (moved.length) no('ROOM_MOVED', `${few(moved)} 官方后来也改过。先把你的改动搬到现在的官方版上，再交。`)

  const blocks = blocksOf(file)
  const s = shape(against, blocks)
  const same = already(s.after, chapter, known)
  if (same) no('ALREADY_HERE', '这处已经收过了，按键一模一样。', { ids: same })
  const at = played(against)
  const sha = hash(Buffer.from(text))
  const from: Base = { ...under, timing: kind, file: path, commit, date: moment(date), by, text: key }
  return {
    entry: {
      chapter,
      ...s,
      order: Math.min(...blocks.map((b) => at(b.file, b.from))),
      frames,
      status: 'unverified',
      base: from,
      ...(on && {
        on: { sha: on.sha, name: on.name, time: on.time, frames: on.frames, keys: s.before },
        before: s.before.map(([id]): Fingerprint => [id, keysThen.get(id)!]),
      }),
      alone: true,
      with: [],
      blocks,
      starts: startsOf(s.places, blocks, blocks),
      download: {
        ...time,
        sha,
        name: `${chapter}_${s.rooms.map(inFile).join('_')}`.slice(0, 60) + `_${frames}f.tas`,
        needs: readsOf(lines, path),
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
  const some = odd.slice(0, 3).map(show).join('，')
  return no(
    'LINE_NOT_ALLOWED',
    `${odd.length > 3 ? `${some}，一共 ${odd.length} 行` : some}。这样的行不收，删掉再交。只收按键、注释和你改的那一版官方文件里有的指令。`,
    { lines: odd.slice(0, 20) },
  )
}
/** The lines to replace, tried out once: put into the file it was made on they have to give the same keys. */
function place(f: Files, lines: string[], changed: Room[], mine: Map<string, Room>, what: string): Block[] {
  try {
    const blocks = diff(f, lines)
    const { after } = shape(f, blocks)
    const fits = after.length === changed.length && after.every(([id, h]) => mine.get(id)?.h === h)
    if (blocks.length && fits) return blocks
  } catch (e) {
    if (!(e instanceof Problem)) throw e
  }
  return no('CANNOT_PLACE', `没法把你的改动对到${what}的行上。在${what}上只改要改的那几行，再交。`)
}

/** A lead is about rooms of the official version of today. It can come with a file. That one is not played, and
 *  nothing is said about how fast it is: only that it is one of this chapter, and what was changed in it. */
export async function fromLead(
  want: { chapter: string; rooms: string[]; frames: number; text?: string },
  known: Known,
): Promise<Pick<FromFile, 'entry'> & Partial<FromFile>> {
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
  const entry: Made = {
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
  if (want.text === undefined) return { entry }
  const file = await opened(want.text, { chapter: want.chapter }, known, true)
  const { bytes, lines, old, reads, path, key, on, f, against, commit, date, by } = file
  const official = rooms(flat(old, reads, path))
  const named = (id: string) => want.rooms.includes(plain(id))
  const keys = leadKeys(against, blocksOf(file), named, fingerprints(official))
  const kind: Kind = times(old)['文件计时'] ? '文件计时' : '章节计时'
  const { time, frames } = times(old)[kind] ?? now
  const under = { time, frames, timing: kind, commit, date: moment(date), by, text: key }
  return {
    entry: {
      ...entry,
      ...keys.entry,
      base: { ...under, file: official.find((r) => named(r.id))?.file ?? path },
      ...(on && { on: { sha: on.sha, name: on.name, time: on.time, frames: on.frames, keys: keys.was } }),
      download: {
        ...(times(lines)[kind] ?? { time: (on ?? under).time, frames: (on ?? under).frames }),
        sha: hash(Buffer.from(want.text)),
        name: `${want.chapter}_${want.rooms.map(inFile).join('_')}`.slice(0, 60) + '_lead.tas',
        needs: readsOf(lines, path),
        replayed: null,
      },
    },
    comments: comments(want.text, f),
    bytes,
    lines: lines.length,
  }
}
