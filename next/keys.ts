// Keys: what a line of a .tas file does, which frames each line covers, and how two versions line up.
import { INP, norm } from './core.js'
import { EN, t } from './words.js'

/* The keys as CelesteTAS writes them. Two letters for one action are two keys bound to it. */
const ACT: Record<string, string> = {
  J: t`跳1`,
  K: t`跳2`,
  X: t`冲刺1`,
  C: t`冲刺2`,
  Z: t`蹲冲1`,
  V: t`蹲冲2`,
  G: t`抓1`,
  H: t`抓2`,
  S: t`暂停`,
  Q: t`快速重来`,
  N: t`日志`,
  O: t`确认`,
}
const DIR: Record<string, string> = { L: t`左`, R: t`右`, U: t`上`, D: t`下` }
/** A frame the pause command adds by itself. */
export const AUTO = '*'

/** `R,X` in words: 右，冲刺1. */
export function action(keys: string) {
  if (!keys) return t`不按`
  if (keys === AUTO) return t`StunPause 自动补的暂停`
  const out: string[] = []
  const held: string[] = []
  const p = keys.split(',').map((x) => x.trim().toUpperCase())
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (DIR[c]) held.push(c)
    else if (c === 'F') {
      out.push(t`摇杆 ${p[++i] ?? ''} 度`)
      if (p[i + 1] && !isNaN(+p[i + 1])) i++
    } else if (/^[AM][LRUD]+$/.test(c)) {
      const way = [...c.slice(1)].map((x) => DIR[x]).join(EN ? ' ' : '')
      out.push((c[0] === 'A' ? t`只管冲刺方向：` : t`只管走动方向：`) + way)
    } else out.push(ACT[c] || c)
  }
  const pick = (s: string) => held.filter((c) => s.includes(c)).map((c) => DIR[c])
  const way = [...pick('LR'), ...pick('UD')].join(EN ? ' ' : '')
  if (way) out.unshift(way)
  return out.join(t`，`)
}
/** Frame counts are padded, as Celeste Studio does. */
export const pad = (line: string) => line.replace(/^\d+/, (n) => n.padStart(4))
const count = (line: string) => +(/^\s*(\d+)/.exec(line) || [0, 0])[1]

/** The lines of a room and the frames each of them covers. */
export type Book = {
  /** `end` is -1 for a line that is never pressed. */
  rows: { text: string; start: number; end: number }[]
  /** Keys of every frame, in one spelling, */
  keys: string[]
  /** and as written. */
  typed: string[]
  spans: [start: number, end: number][]
  /** Rows of the picture: one more than there are frames. */
  count: number
}
export function book(raw: string[]) {
  const b: Book = {
    rows: raw.map((text) => ({ text, start: -1, end: -1 })),
    keys: [],
    typed: [],
    spans: [],
    count: 1,
  }
  const put = (row: number, frames: number, keys: string) => {
    const start = b.keys.length
    const same = keys === AUTO ? keys : norm(keys)
    for (let i = 0; i < frames; i++) {
      b.keys.push(same)
      b.typed.push(keys)
    }
    const end = b.keys.length
    b.spans.push([start, end])
    b.count = end + 1
    if (b.rows[row]) {
      if (b.rows[row].start < 0) b.rows[row].start = start
      b.rows[row].end = end
    }
  }
  return { b, put }
}
/** Which frames each line covers, counted from the text alone. */
export function fromText(raw: string[]) {
  const { b, put } = book(raw)
  const loops: [start: number, left: number][] = []
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i]
    const m = INP.exec(s)
    if (m) put(i, +m[1], (m[2] || '').trim())
    else if (/^Repeat[ ,]+\d+/i.test(s)) loops.push([i, +s.match(/\d+/)![0]])
    else if (/^EndRepeat/i.test(s) && loops.length) {
      const loop = loops[loops.length - 1]
      if (--loop[1] > 0) i = loop[0]
      else loops.pop()
    }
  }
  return b
}

/** For every frame of one side, the frame of the other side with the same keys, or -1. */
export type Match = { a: Int32Array; b: Int32Array }
/** The same start and end are taken off, the longest common run is found in between, and matches that
 *  are too short to mean anything are dropped. */
export function match(x: string[], y: string[]): Match {
  const m = new Int32Array(y.length).fill(-1)
  let s = 0
  while (s < x.length && s < y.length && x[s] === y[s]) {
    m[s] = s
    s++
  }
  let e = 0
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) {
    m[y.length - 1 - e] = x.length - 1 - e
    e++
  }
  const p = x.length - s - e
  const q = y.length - s - e
  if (p > 0 && q > 0) {
    const w = q + 1
    const t = new Int16Array((p + 1) * w)
    for (let i = p - 1; i >= 0; i--)
      for (let j = q - 1; j >= 0; j--)
        t[i * w + j] =
          x[s + i] === y[s + j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1])
    for (let i = 0, j = 0; i < p && j < q;)
      if (x[s + i] === y[s + j]) m[s + j++] = s + i++
      else if (t[(i + 1) * w + j] >= t[i * w + j + 1]) i++
      else j++
    for (let j = s; j < y.length - e;) {
      let k = j
      while (k < y.length - e && m[k] >= 0 && (k === j || m[k] === m[k - 1] + 1)) k++
      if (k === j) {
        j++
        continue
      }
      if (k - j < 14 && j > s && k < y.length - e) m.fill(-1, j, k)
      j = k
    }
  }
  const back = new Int32Array(x.length).fill(-1)
  m.forEach((v, j) => {
    if (v >= 0) back[v] = j
  })
  return { a: back, b: m }
}

const spelled = (line: string) => line.replace(/\s+/g, '').toUpperCase()
/** All but the empty lines, the comments and where a debugger stops. */
const works = (line: string) => !/^(#|\*\*\*|$)/.test(spelled(line))

/** How much of both sides can be compared: so many rows, and so many frames. What comes after that she never got to on
 *  one of them, so it is neither the same nor different. */
export type Reach = { rows: [a: number, b: number]; frames: [a: number, b: number] }
/** `ends`: whether she dies on that side or stays in the room. */
export function reach(a: Book, b: Book, ends: [a: boolean, b: boolean]): Reach {
  const books = [a, b]
  const rows: Reach['rows'] = [a.rows.length, b.rows.length]
  const frames: Reach['frames'] = [a.keys.length, b.keys.length]
  for (const k of [0, 1]) {
    if (!ends[k]) continue
    const [mine, theirs] = [books[k], books[1 - k]]
    const last = mine.rows.findLastIndex((r) => r.start >= 0)
    const [p, q] = [mine, theirs].map((b) => b.rows.flatMap(({ text }, i) => (works(text) ? [i] : [])))
    const left = p.filter((i) => i > last).length
    let same = 0
    const from = (list: number[], book: Book) => spelled(book.rows[list[list.length - 1 - same]].text)
    while (same < p.length && same < q.length && from(p, mine) === from(q, theirs)) same++
    /** The line on which it ends, on the other side. */
    let twin = same > left ? q[q.length - 1 - left] : -1
    let row = theirs.rows.length
    if (left > same) {
      // It has other keys after that as well. The same line at about the same time, or whatever the other one does then.
      const line = mine.rows[last]
      const far = (i: number) => Math.abs(theirs.rows[i].start - line.start)
      const [near = -1] = q
        .filter((i) => line && theirs.rows[i].start >= 0 && far(i) <= 30)
        .filter((i) => spelled(theirs.rows[i].text) === spelled(line.text))
        .sort((x, y) => far(x) - far(y))
      twin = near
      const late = theirs.rows.findIndex((r) => r.start >= 0 && r.start + r.end >= 2 * mine.keys.length)
      row = twin >= 0 ? twin + 1 : late < 0 ? row : late
      if (same) row = Math.min(row, q[q.length - same])
    } else if (left) row = left < q.length ? q[q.length - 1 - left] + 1 : 0
    let frame = theirs.rows.slice(row).find((r) => r.start >= 0)?.start ?? theirs.keys.length
    // Here that line is pressed for longer.
    if (twin >= 0 && theirs.rows[twin].start >= 0)
      frame = Math.min(frame, theirs.rows[twin].start + mine.keys.length - mine.rows[last].start)
    if (left) rows[k] = Math.min(rows[k], last + 1)
    rows[1 - k] = Math.min(rows[1 - k], row)
    frames[1 - k] = Math.min(frames[1 - k], frame)
  }
  return { rows, frames }
}

/** Keys for 0 frames. */
const idle = (text: string) => INP.test(text) && !count(text)
/** The lines that are no keys but do something, each with the frame that it stands before. And keys for 0 frames: what
 *  was a wait of 1 frame on the other side is told that way. */
const commands = ({ rows, keys }: Book, until: number) =>
  rows.slice(0, until).flatMap(({ text, start }, row) => {
    if (!idle(text) && (start >= 0 || !works(text) || INP.test(text))) return []
    const at = rows.slice(row).find((r) => r.start >= 0)?.start ?? keys.length
    return [{ row, what: spelled(text), at }]
  })
/** Which lines of one side are not on the other one. Of keys, when their frame count or the keys differ from the line
 *  across. Of commands, when the same one is not at the same place there: SkipInput,3 is not SkipInput,6.
 *  `m` and `back`: the frames that match, there and back. `until`: the rows to compare on both sides. */
export function differs(
  side: Book,
  other: Book,
  [m, back]: [Int32Array, Int32Array],
  until: [here: number, there: number] = [side.rows.length, other.rows.length],
): boolean[] {
  const owner = new Int32Array(other.keys.length).fill(-1)
  other.rows.forEach((r, i) => {
    for (let k = r.start; k >= 0 && k < r.end; k++) owner[k] = i
  })
  const changed = side.rows.map(({ text, start, end }, row) => {
    if (start < 0 || idle(text) || row >= until[0]) return false
    for (let i = start; i < end; i++) if (m[i] < 0 && side.keys[i] !== AUTO) return true
    const j = owner[m[start]]
    return j >= 0 && count(other.rows[j].text) !== count(text)
  })
  /** The place across from the one before frame `p`. -1: all around it is different. */
  const across = (to: Int32Array, p: number, end: number) =>
    to[p] >= 0 ? to[p] : to[p - 1] >= 0 ? to[p - 1] + 1 : p === 0 ? 0 : p === to.length ? end : -1
  const theirs = commands(other, until[1])
  // Before one and the same frame they are in the same order too.
  let last = { at: -1, next: 0 }
  for (const { row, what, at } of commands(side, until[0])) {
    const there = across(m, at, back.length)
    const i = theirs.findIndex((c, k) => {
      if (c.what !== what || (c.at === last.at && k < last.next)) return false
      const here = across(back, c.at, m.length)
      return there === c.at || here === at || (there < 0 && here < 0)
    })
    if (i < 0) changed[row] = true
    else last = { at: theirs.splice(i, 1)[0].at, next: i }
  }
  return changed
}

/** One side of the two lists. Unchanged stretches are folded unless `whole` is set, and so is what she never got to. */
export function list(
  el: HTMLElement,
  side: Book,
  other: Book,
  m: [Int32Array, Int32Array],
  until: [here: number, there: number],
  numbers: number[] | null,
  whole: boolean,
) {
  const changed = differs(side, other, m, until)
  const near = (i: number) => whole || changed[i] || changed[i - 1] || changed[i + 1]
  const out: HTMLElement[] = []
  const add = (n: string, text: string, is: boolean, act: string) => {
    const s = document.createElement('span')
    s.className = is ? 'c' : act ? '' : 'm'
    const no = document.createElement('i')
    const line = document.createElement('u')
    no.textContent = n
    line.textContent = text
    s.append(no, line)
    if (act) {
      const b = document.createElement('b')
      b.textContent = act
      s.append(b)
    }
    out.push(s)
  }
  for (let i = 0; i < until[0];) {
    if (near(i)) {
      const { text } = side.rows[i]
      const p = INP.exec(text)
      const n = numbers ? String(numbers[i] ?? '') : ''
      add(n, p ? pad(text) : text, changed[i], p ? action((p[2] || '').trim()) : '')
      i++
      continue
    }
    let k = i
    while (k < until[0] && !near(k)) k++
    add('', t`… 相同 ${k - i} 行`, false, '')
    i = k
  }
  const rest = side.rows.length - until[0]
  if (rest) add('', t`… 没走到 ${rest} 行`, false, '')
  el.classList.toggle('nonum', !numbers)
  el.replaceChildren(...out)
}

export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Without permission, or not over https: the old way still works in most browsers.
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;opacity:0'
    document.body.append(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  }
}
