// Which lines of the official files a changed .tas replaces, as blocks that stay inside one room.
import {
  LABEL,
  TIME,
  clock,
  fingerprints,
  flat,
  readOf,
  rooms,
  type Fingerprint,
  type Line,
  type Reads,
} from '../next/core.js'
import { pad } from '../next/keys.js'
import { check } from './core.js'

export type Block = {
  room: string
  file: string
  /** Lines from…to of `file` are replaced by `new`. */
  from: number
  to: number
  old: string[]
  new: string[]
}
/** A chapter's official files: the main one by name, the others by the name `Read` uses. */
export type Files = { name: string; lines: string[]; reads: Reads }

/** The same with a file of ours in the place of the main one. Another that reads the main one reads ours then. */
export const withOurs = (f: Files, lines: string[]): Files => ({
  ...{ ...f, lines },
  reads: f.name in f.reads ? { ...f.reads, [f.name]: lines } : f.reads,
})

const isLabel = (s: string) => LABEL.test(s)
/** Keys, or a command. */
const does = (s: string) => !/^\s*(?:$|#|\*{3})/.test(s) && !TIME.test(s)

/** Longest-match-first comparison (Ratcliff and Obershelp), the way Python's difflib does it. */
function changes(a: string[], b: string[]) {
  const where = new Map<string, number[]>()
  b.forEach((line, j) => where.set(line, [...(where.get(line) ?? []), j]))
  const longest = (alo: number, ahi: number, blo: number, bhi: number) => {
    let best = [alo, blo, 0]
    let before = new Map<number, number>()
    for (let i = alo; i < ahi; i++) {
      const row = new Map<number, number>()
      for (const j of where.get(a[i]) ?? []) {
        if (j < blo) continue
        if (j >= bhi) break
        const k = (before.get(j - 1) ?? 0) + 1
        row.set(j, k)
        if (k > best[2]) best = [i - k + 1, j - k + 1, k]
      }
      before = row
    }
    return best
  }
  const matches: number[][] = []
  const todo = [[0, a.length, 0, b.length]]
  while (todo.length) {
    const [alo, ahi, blo, bhi] = todo.pop()!
    const [i, j, k] = longest(alo, ahi, blo, bhi)
    if (!k) continue
    matches.push([i, j, k])
    if (alo < i && blo < j) todo.push([alo, i, blo, j])
    if (i + k < ahi && j + k < bhi) todo.push([i + k, ahi, j + k, bhi])
  }
  matches.sort((x, y) => x[0] - y[0] || x[1] - y[1])
  const out: [a0: number, a1: number, b0: number, b1: number][] = []
  let i = 0
  let j = 0
  for (const [x, y, k] of [...matches, [a.length, b.length, 0]]) {
    if (i < x || j < y) out.push([i, x, j, y])
    i = x + k
    j = y + k
  }
  return out
}

export function diff(official: Files, ours: string[]): Block[] {
  // A Read that both have stays closed. One that our file opened, or shortened, is opened on both sides.
  const plain = (l: string) => l.replace(/\s/g, '')
  const open = (list: string[], other: string[]) => {
    const kept = new Set(other.map(plain))
    const all = list.flatMap((l, n): Line[] =>
      readOf(l) && !kept.has(plain(l))
        ? flat([l], official.reads, official.name)
        : [[l, official.name, n + 1]],
    )
    // The label right before a Read is also its first line. Once is enough.
    return all.filter(([l], i) => !isLabel(l) || l.trim() !== all[i + 1]?.[0].trim())
  }
  const lines = open(official.lines, ours)
  const a = lines.map((l) => l[0].trimEnd())
  const b = open(ours, official.lines).map((l) => l[0].trimEnd())
  const near: [number, number, number, number][] = []
  for (const [a0, a1, b0, b1] of changes(a, b)) {
    const last = near[near.length - 1]
    if (last && a0 - last[1] <= 3) {
      last[1] = a1
      last[3] = b1
    } else near.push([a0, a1, b0, b1])
  }
  const skip = (s: string) => !s.trim() || TIME.test(s)
  /** What a Read begins or ends at. Where a room loses lines this one stays, or that Read would not find it. */
  const marks = [official.lines, ...Object.values(official.reads)].flatMap((list) =>
    list.flatMap((l) => (readOf(l) ?? []).slice(1).flatMap((m) => (m ? [m.trim().toLowerCase()] : []))),
  )
  const isMark = (s: string) => {
    const name = /^\s*#\s*(.*?)\s*$/.exec(s)?.[1].toLowerCase()
    return name !== undefined && marks.some((m) => name.startsWith(m))
  }
  const out: Block[] = []
  for (let [a0, a1, b0, b1] of near) {
    while (a1 > a0 && !does(a[a1 - 1]) && !isLabel(a[a1 - 1])) a1--
    while (b1 > b0 && !does(b[b1 - 1]) && !isLabel(b[b1 - 1])) b1--
    // A block can run from one file into the next, where a Read begins or ends: cut it at the label there. In the
    // middle of a room there is none. Then what is new stands where the block begins, and what the room had from the
    // other file goes.
    const cuts = [a0]
    for (let i = a0 + 1; i < a1; i++) if (lines[i][1] !== lines[i - 1][1]) cuts.push(i)
    const pieces: [number, number, number, number][] = []
    let from = b0
    cuts.forEach((start, n) => {
      const end = cuts[n + 1] ?? a1
      let stop = b1
      let next = b1
      if (cuts[n + 1] !== undefined) {
        const label = a.slice(end, a1).find(isLabel)
        if (label) {
          const hits = b.flatMap((l, j) => (j >= b0 && j < b1 && l.trim() === label.trim() ? [j] : []))
          check(hits.length, 'NO_LABEL_WHERE_THE_FILE_CHANGES')
          stop = hits[0]
          next = hits[hits.length - 1]
        }
      }
      pieces.push([start, end, from, stop])
      from = next
    })
    for (const [i0, i1, j0, j1] of pieces) {
      // and at every label both sides have, so that a block stays inside one room.
      let p = i0
      let q = j0
      const parts: [number, number, number, number][] = []
      for (let i = i0; i < i1; i++) {
        if (j0 === j1 && isMark(a[i])) {
          parts.push([p, i, q, q])
          p = i + 1
          continue
        }
        if (!isLabel(a[i])) continue
        let j = q
        while (j < j1 && b[j].trim() !== a[i].trim()) j++
        if (j < j1 && (i > p || j > q)) {
          parts.push([p, i, q, j])
          p = i
          q = j
        }
      }
      parts.push([p, i1, q, j1])
      for (const [x0, x1, y0, y1] of parts) {
        const old = a.slice(x0, x1)
        const put = b.slice(y0, y1)
        let at = x0
        const same = (x?: string, y?: string) => x !== undefined && y !== undefined && x.trim() === y.trim()
        const tail = (list: string[]) => list[list.length - 1]
        while (old.length && put.length && skip(tail(old)) && skip(tail(put))) {
          old.pop()
          put.pop()
        }
        while (put.length && skip(tail(put)) && !(old.length && skip(tail(old)))) put.pop()
        while (old.length && skip(tail(old)) && !put.length) old.pop()
        const head = () => {
          while (old.length && put.length && same(old[0], put[0])) {
            old.shift()
            put.shift()
            at++
          }
        }
        head()
        while (old.length && !old[0].trim() && put.length) {
          old.shift()
          at++
        }
        while (put.length && old.length && !put[0].trim()) put.shift()
        head()
        while (old.length && put.length && same(tail(old), tail(put))) {
          old.pop()
          put.pop()
        }
        while (old.length && !tail(old).trim()) old.pop()
        if (![...old, ...put].some(does)) continue // only the timing line, a comment or a label
        if (!old.length) {
          // Lines that are only added: the one before them says where they go, or else the one after.
          const beside = (i: number, from: number) =>
            !isLabel(a[i] ?? '#lvl_x') && lines[i][1] === lines[from][1]
          let k = at - 1
          while (k >= 0 && !a[k].trim()) k--
          if (beside(k, at - 1)) {
            put.unshift(...a.slice(k, at))
            old.push(...a.slice(k, at))
            at = k
          } else {
            for (k = at; k < a.length && !a[k].trim();) k++
            check(beside(k, at), 'NO_LINE_BESIDE_WHAT_IS_NEW')
            put.push(...a.slice(at, k + 1))
            old.push(...a.slice(at, k + 1))
          }
        }
        const [, file, line] = lines[at]
        out.push({
          room: '',
          file,
          from: line,
          to: line + old.length - 1,
          old: old.map((s) => s.trim()),
          new: put.map((s) => s.trim()),
        })
      }
    }
  }
  // A room can begin in one file and go on in another, so this goes by the order in which the lines are played.
  const all = flat(official.lines, official.reads, official.name)
  const home = rooms(all).filter((r) => r.at.length)
  for (const block of out) {
    const at = all.findIndex(([, file, line]) => file === block.file && line === block.from)
    const room = home.findLast((r) => r.at[0] <= at)
    check(room, 'BLOCK_OUTSIDE_ANY_ROOM')
    block.room = room.id
  }
  return out
}

/** The official files with these blocks put in, frame counts padded as Celeste Studio writes them. */
export function apply(official: Files, blocks: Block[]): Files {
  const put = (name: string, lines: string[]) => {
    const out = [...lines]
    for (const b of blocks.filter((b) => b.file === name).sort((x, y) => y.from - x.from)) {
      const old = out.slice(b.from - 1, b.to).map((l) => l.trim())
      check(JSON.stringify(old) === JSON.stringify(b.old), 'BLOCK_DOES_NOT_FIT')
      out.splice(b.from - 1, b.old.length, ...b.new.map(pad))
    }
    return out
  }
  return {
    name: official.name,
    lines: put(official.name, official.lines),
    reads: Object.fromEntries(Object.entries(official.reads).map(([name, l]) => [name, put(name, l)])),
  }
}
/** How far into the chapter a line is played. */
export const played = (f: Files) => {
  const at = new Map<string, number>()
  flat(f.lines, f.reads, f.name).forEach(([, file, line], i) => {
    if (!at.has(file + line)) at.set(file + line, i)
  })
  return (file: string, line: number) => at.get(file + line) ?? 0
}
/** Where the changed rooms sit, and their keys before and after. */
export const shape = (f: Files, blocks: Block[]) => {
  const was = rooms(flat(f.lines, f.reads, f.name))
  const done = apply(f, blocks)
  const now = new Map(fingerprints(rooms(flat(done.lines, done.reads, done.name))))
  const changed = was.filter((r) => now.get(r.id) !== r.h)
  return {
    rooms: [...new Set(changed.map((r) => r.id.split('#')[0]))],
    before: changed.map((r): Fingerprint => [r.id, r.h]),
    after: changed.map((r): Fingerprint => [r.id, now.get(r.id)!]),
    places: Object.fromEntries(
      changed.map((r) => [r.id, [r.file, r.line, r.raw.length] as [string, number, number]]),
    ),
  }
}
const inBlock = (b: Block, file: string, from: number, length: number) =>
  b.file === file && from <= b.from && b.from <= from + length
const shift = (blocks: Block[]) => blocks.reduce((n, b) => n + b.new.length - b.old.length, 0)
/** On which line of each changed room the change starts, in a file that has `all` of these blocks. */
export const startsOf = (
  places: Record<string, [file: string, line: number, length: number]>,
  own: Block[],
  all: Block[],
) =>
  Object.fromEntries(
    Object.entries(places).map(([room, [file, line, length]]) => {
      const inside = all.filter((b) => inBlock(b, file, line, length))
      const first = own.filter((b) => inBlock(b, file, line, length)).sort((a, b) => a.from - b.from)[0]
      return [room, first ? first.from - line + shift(inside.filter((b) => b.from < first.from)) : 0]
    }),
  )

/** What a page says of a lead that has a file: how each room is played in it, both those that the lead names and those
 *  that the file changes. `then`: the rooms of the official version under it. */
export function leadKeys(f: Files, blocks: Block[], named: (room: string) => boolean, then: Fingerprint[]) {
  const s = shape(f, blocks)
  const other = new Map(s.after)
  const shown = rooms(flat(f.lines, f.reads, f.name)).filter((r) => named(r.id) || other.has(r.id))
  const old = new Map(then)
  return {
    /** The rooms as they are in the file it was made from. */
    was: fingerprints(shown),
    changed: s.rooms,
    entry: {
      before: shown.map((r): Fingerprint => [r.id, old.get(r.id)!]),
      after: s.after,
      blocks,
      places: Object.fromEntries(
        shown.map((r) => [r.id, [r.file, r.line, r.raw.length] as [string, number, number]]),
      ),
      starts: startsOf(s.places, blocks, blocks),
    },
  }
}

/** The same as one file a player can run: a Read is opened only when a block falls inside it. */
export function whole(official: Files, blocks: Block[], before: number, after: number) {
  const done = apply(official, blocks)
  const inside = new Set(blocks.map((b) => b.file).filter((f) => f !== official.name))
  // Asked of the official files: there may be nothing left of it now.
  const touched = (l: string) =>
    readOf(l) && flat([l], official.reads, official.name).some(([, file]) => inside.has(file))
  const out = done.lines.flatMap((l) =>
    touched(l) ? flat([l], done.reads, done.name).map((x) => x[0]) : [l],
  )
  let timed = 0
  const text = out.map((l) => {
    if (+(TIME.exec(l)?.[4] ?? -1) !== before) return l
    timed++
    return `${l.split(':')[0]}: ${clock(after)}(${after})`
  })
  check(timed === 1, 'TIMING_LINE_NOT_FOUND')
  return text
}
