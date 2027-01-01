// The list has several rows for one file that a visitor sent in, where whoever plays them found that it is several
// changes, each of which works without the others: the same 编号, and 第几条 says which one it is. Here each of them
// is held against what was sent in. Nothing of it is taken when anything is off.
import type { Entry, Base } from '../server/next-data.js'
import { diff, played, shape, startsOf, type Files } from '../server/next-diff.js'
import { fingerprints, flat, rooms, times, type Fingerprint, type Timing, writeRooms } from '../next/core.js'

/** A row of the list. `rooms`: all that it names, also those in which its keys are the ones that were there before. */
export type Piece = { nth: number; rooms: string[]; frames: number }
/** What one of them was put into, alone: the official file, or one of ours over it. */
export type Under = { f: Files; base: Base; on?: Timing & { sha: string; name: string; file: Files } }

const label = (room: string) => room.split('#')[0]
const list = (rooms: string[]) =>
  writeRooms(rooms.slice(0, 6)) + (rooms.length > 6 ? ` 等 ${rooms.length} 间` : '')
function must(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message)
}
const keysIn = (f: Files, lines = f.lines) => rooms(flat(lines, f.reads, f.name))

/** Whether they are all of it, and nothing twice. */
export function complete(whole: Pick<Entry, 'id' | 'rooms' | 'frames'>, all: Piece[]) {
  const nth = all.map((p) => p.nth)
  must(all.length > 1, '只有一条，没拆开的不写第几条')
  must(
    nth.every((n, i) => n === i + 1),
    `第几条要从 1 起连着编，这里是 ${nth.join('、')}`,
  )
  const odd = all.find((p) => !(p.frames > 0))
  must(!odd, `第 ${odd?.nth} 条没有快`)
  const sum = all.reduce((n, p) => n + p.frames, 0)
  must(sum === whole.frames, `${all.length} 条加起来 ${sum} 帧，交来的那一份是 ${whole.frames} 帧`)
  const named = all.flatMap((p) => p.rooms)
  const twice = named.filter((r, i) => named.indexOf(r) !== i)
  must(!twice.length, `${list(twice)} 有两条都写了`)
  const [lost, more] = [
    whole.rooms.filter((r) => !named.includes(r)),
    named.filter((r) => !whole.rooms.includes(r)),
  ]
  must(!lost.length, `${list(lost)} 哪一条都没写`)
  must(!more.length, `${list(more)} 不在交来的那一份里`)
}

/** What a file has that was made by putting a change into another one, and nothing else. `where`: what it is called.
 *  `level`: for a -0f, which takes as long as before. */
export function put(where: string, named: string[], lines: string[], { f, base, on }: Under, level = false) {
  const against = on?.file ?? f
  const what = on ? `收录版（${on.frames} 帧）` : '官方版'
  const [was, is] = [keysIn(f, against.lines), keysIn(f, lines)]
  must(was.map((r) => r.id).join() === is.map((r) => r.id).join(), `${where}的房间和${what}对不上`)
  const mine = new Map(fingerprints(is))
  const changed = was.filter((r) => mine.get(r.id) !== r.h)
  const other = changed.map((r) => label(r.id)).filter((r) => !named.includes(r))
  must(!other.length, `${where}的单处文件里，${list([...new Set(other)])} 也和${what}不一样`)
  must(changed.length, `${where}的单处文件和${what}一样`)
  const time = times(lines)[base.timing]
  const before = (on ?? base).frames
  if (level) must(time?.frames === before, `${where}写的是 0 帧，单处文件的计时却和${what}不一样`)
  must(time && (level || time.frames < before), `${where}的单处文件不比${what}快`)

  const blocks = diff(against, lines).filter((b) => named.includes(label(b.room)))
  const s = shape(against, blocks)
  must(
    s.after.length === changed.length && s.after.every(([r, h]) => mine.get(r) === h),
    `${where}的改动对不到${what}的行上`,
  )
  const official = new Map(fingerprints(keysIn(f)))
  const at = played(against)
  return {
    /** How it plays every room. */
    keys: mine,
    time,
    entry: {
      // In the order in which they are played.
      rooms: [...new Set(was.map((r) => label(r.id)))].filter((r) => named.includes(r)),
      order: Math.min(...blocks.map((b) => at(b.file, b.from))),
      base,
      before: s.before.map(([r]): Fingerprint => [r, official.get(r)!]),
      after: s.after,
      ...(on && { on: { sha: on.sha, name: on.name, time: on.time, frames: on.frames, keys: s.before } }),
      blocks,
      places: s.places,
      starts: startsOf(s.places, blocks, blocks),
    },
  }
}
/** One of them as an entry. `theirs`: how the file that was sent in plays each room. */
export function piece(
  whole: Entry,
  theirs: Map<string, string>,
  { nth, rooms: named, frames }: Piece,
  all: number,
  lines: string[],
  under: Under,
): Omit<Entry, 'download'> & { time: Timing } {
  const where = `第 ${nth} 条（${list(named)}）`
  const { keys, time, entry } = put(where, named, lines, under)
  const wrong = [...keys].filter(([r, h]) => named.includes(label(r)) && theirs.get(r) !== h).map(([r]) => r)
  must(!wrong.length, `${where}的单处文件里，${list(wrong)} 和他交的不一样`)
  return {
    ...entry,
    id: `${whole.id}-${nth}`,
    chapter: whole.chapter,
    split: { of: whole.id, nth, all },
    frames,
    status: 'verified',
    // All that somebody wrote stays with the whole.
    ...{ how: '', by: [] },
    alone: true,
    with: [],
    time,
  }
}
