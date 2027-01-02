// Rules shared by the pages, the server and the sync command: reading a .tas file, splitting it into
// rooms, which version of a chapter is the fastest, and whether a change still applies after the
// official file has moved on. Nothing here touches a page, a database or the network.

export type Line = [text: string, file: string, line: number]
/** Files a chapter pulls in with `Read`, by their path in the repository. */
export type Reads = Record<string, string[]>
export type Room = {
  id: string
  /** Fingerprint of the keys pressed. Spacing, comments and the order of keys on a line do not count. */
  h: string
  /** Frames of input. */
  n: number
  runs: [keys: string, frames: number][]
  /** The lines as written, without the room label and the timing line, */
  raw: string[]
  /** and where each of them sits in the flat list. */
  at: number[]
  file: string
  /** The line right after the room label. */
  line: number
}
export type Fingerprint = [room: string, hash: string]
export type Timing = { time: string; frames: number }
export type Kind = '文件计时' | '章节计时'
export type Version = Timing & {
  src: 'official' | 'atelier'
  kind: Kind
  /** Fingerprint of the whole file. */
  sig: string
  /** Played from start to finish in the real game, with the time it claims. */
  real?: boolean
  failed?: boolean
  /** The official version ours was built on. */
  base?: { sig: string }
}
/** One update of the official file: which rooms it changed and what it saved (negative is faster). */
export type Update = { date: string; who: string; commit: string; d: number; rooms: string[] }

export const INP = /^\s*(\d+)\s*(?:,(.*))?$/
/** A room in the name of a file: `c-00 (0)` is written c-00-0. */
export const inFile = (room: string) => room.replace(/[^\w-]+/g, '-').replace(/-$/, '')
export const LABEL = /^\s*#\s*lvl_(.*\S)\s*$/i
export const TIME = /^\s*#?\s*(Midway)?(ChapterTime|FileTime)\s*:\s*([\d:.]+)\s*\((\d+)\)/i
const REPEAT = /^Repeat[ ,]+(\d+)/i
const END_REPEAT = /^EndRepeat/i

/** What a line like `Read,file,from,to` asks for. Taken apart by hand: a pattern for it goes through every
 *  way to share out the spaces of a line that has many. */
export function readOf(line: string): [file: string, from?: string, to?: string] | null {
  const [command, ...rest] = line.split(',').map((part) => part.trim())
  const fine = /^read$/i.test(command) && rest.length > 0 && rest.length < 4 && rest.every(Boolean)
  return fine ? [rest[0], rest[1], rest[2]] : null
}
/** The path of a file that another one reads: next to it, and `../1B` one folder up. */
export function pathOf(name: string, from: string) {
  const path = from.split('/').slice(0, -1)
  for (const part of name.split('/'))
    if (part === '..') path.pop()
    else path.push(part)
  return path.join('/') + '.tas'
}
export const split = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
/** 17 ms a frame, as the game counts it. */
export function clock(frames: number) {
  const ms = frames * 17
  const pad = (n: number, width: number) => String(n).padStart(width, '0')
  const [hours, minutes] = [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60]
  const start = hours ? `${hours}:${pad(minutes, 2)}` : minutes
  return `${start}:${pad(Math.floor(ms / 1000) % 60, 2)}.${pad(ms % 1000, 3)}`
}
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
/** The same keys in another order are the same input. An angle belongs to the F before it. */
export function norm(keys: string) {
  const p = keys
    .split(',')
    .map((k) => k.trim().toUpperCase())
    .filter(Boolean)
  const i = p.indexOf('F')
  if (i < 0) return p.sort(byText).join(',')
  return [...p.slice(0, i).sort(byText), 'F' + p.slice(i + 1).join('/')].join(',')
}
/** Where a `Read` label points: the exact label, else one that starts with it, else a line number. */
function find(lines: string[], label: string, from = 0) {
  const want = label.trim().toLowerCase()
  const at = (i: number) => {
    const s = lines[i].trim()
    return s[0] === '#' ? s.slice(1).trim().toLowerCase() : null
  }
  for (let i = from; i < lines.length; i++) if (at(i) === want) return i
  for (let i = from; i < lines.length; i++) if (at(i)?.startsWith(want)) return i
  return /^\d+$/.test(want) ? +want - 1 : null
}
/** Files read files that read files. More of that than here is a circle. */
export const DEEP = 8
/** The file with every `Read` opened. Each line remembers the file and line it came from. */
export function flat(lines: string[], reads: Reads = {}, name = '', depth = 0): Line[] {
  const out: Line[] = []
  lines.forEach((text, n) => {
    const m = readOf(text)
    const file = m && pathOf(m[0], name)
    const sub = file && depth < DEEP && reads[file]
    if (file && sub) {
      const from = m[1] ? find(sub, m[1]) : 0
      const to = m[2] ? find(sub, m[2], (from || 0) + 1) : sub.length
      if (from !== null && to !== null) {
        for (const [t, f, k] of flat(sub.slice(from, to), reads, file, depth + 1))
          out.push([t, f, f === file ? k + from : k])
        return
      }
    }
    out.push([text, name, n + 1])
  })
  return out
}
export function hash(runs: [string, number][]) {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (const c of runs.map(([k, n]) => k + '*' + n).join('|')) {
    const v = c.codePointAt(0)!
    a = Math.imul(a ^ v, 0x01000193) >>> 0
    b = Math.imul((b + v) >>> 0, 0x85ebca6b) >>> 0
    b = (b ^ (b >>> 13)) >>> 0
  }
  return (a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')).slice(0, 12)
}
/** Files besides its own that a change touches in a room running on from one file into another, with the new keys in
 *  one of them and lines only taken out of the other. Done by hand there, it would spoil whatever else reads them. */
export function shared(changes: { room: string; file: string; new: string[] }[], own: string) {
  const torn = changes.filter((c) =>
    changes.some((x) => x.room === c.room && x.file !== c.file && !x.new.length !== !c.new.length),
  )
  return [...new Set(torn.map((c) => c.file))].filter((file) => file !== own)
}
/** What stands before the first label is a room too, and its name is ''. Whoever writes down rooms calls it 开头. */
export const HEAD = '开头'
/** And where only plain letters will do: in an address, in the name of a file, and in English. */
export const OPENING = 'opening'
export const readRoom = (s: string) => (s.trim() === HEAD ? '' : s.trim())
export const writeRooms = (list: string[]) => list.map((r) => r || HEAD).join('、')
/** Rooms in the order of their #lvl_ labels. A label seen again gets #2, #3 and so on. */
export function rooms(lines: Line[]): Room[] {
  const room = (id: string, file = '', line = 0): Room => ({
    id,
    h: '',
    n: 0,
    runs: [],
    raw: [],
    at: [],
    file,
    line,
  })
  const out = [room('')]
  const seen: Record<string, number> = {}
  const loops: [start: number, left: number][] = []
  const kept = new Set<number>()
  for (let i = 0, steps = 0; i < lines.length && steps < 3e5; i++, steps++) {
    const [text, file, line] = lines[i]
    const s = text.trim()
    const label = LABEL.exec(s)?.[1]
    const last = out[out.length - 1]
    if (label) {
      seen[label] = (seen[label] || 0) + 1
      const empty = !last.n && !last.raw.some((l) => INP.test(l))
      if (seen[label] > 1 && last.id.split('#')[0] === label && empty) {
        // The same label twice in a row with nothing in between is one room. Some wait there for a frame or two, and
        // whoever does not need that writes a 0: then it is still the two that it was.
        seen[label]--
        Object.assign(last, { file, line: line + 1, raw: [], at: [] })
      } else out.push(room(seen[label] === 1 ? label : `${label}#${seen[label]}`, file, line + 1))
      continue
    }
    if (TIME.test(s)) continue
    if (!kept.has(i)) {
      kept.add(i)
      last.raw.push(s)
      last.at.push(i)
    }
    if (!s) continue
    const repeat = REPEAT.exec(s)
    if (repeat) loops.push([i, +repeat[1]])
    else if (END_REPEAT.test(s)) {
      const loop = loops[loops.length - 1]
      if (loop && --loop[1] > 0) i = loop[0]
      else loops.pop()
    } else if (s[0] !== '#' && !s.startsWith('***')) {
      const m = INP.exec(s)
      if (!m) last.runs.push(['!' + s.replace(/\s+/g, '').toUpperCase(), 0])
      else if (+m[1]) {
        const keys = norm(m[2] || '')
        const run = last.runs[last.runs.length - 1]
        last.n += +m[1]
        if (run && run[0] === keys) run[1] += +m[1]
        else last.runs.push([keys, +m[1]])
      }
    }
  }
  for (const r of out) {
    while (r.raw.length && !r.raw[r.raw.length - 1]) {
      r.raw.pop()
      r.at.pop()
    }
    r.h = hash(r.runs)
  }
  return out.filter((r) => r.n || r.id)
}
/** Every frame of input in order, as the flat line it comes from. Repeat blocks are unrolled. */
export function frames(lines: Line[]) {
  const out: number[] = []
  const loops: [start: number, left: number][] = []
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i][0].trim()
    const input = INP.exec(s)
    const repeat = REPEAT.exec(s)
    if (input) for (let n = +input[1]; n > 0; n--) out.push(i)
    else if (repeat) loops.push([i, +repeat[1]])
    else if (END_REPEAT.test(s) && loops.length) {
      const loop = loops[loops.length - 1]
      if (--loop[1] > 0) i = loop[0]
      else loops.pop()
    }
  }
  return out
}
/** Whether she is told to dash in a room, standing or crouched. */
export const dashes = (r: Pick<Room, 'runs'>) =>
  r.runs.some(([keys]) => keys.split(',').some((k) => /^[XCZV]$/.test(k)))
export function times(lines: string[]) {
  const out: Partial<Record<Kind, Timing>> = {}
  for (const l of lines) {
    const m = TIME.exec(l)
    if (m && !m[1])
      out[m[2].toLowerCase() === 'filetime' ? '文件计时' : '章节计时'] = { time: m[3], frames: +m[4] }
  }
  return out
}
export const fingerprints = (rs: Room[]): Fingerprint[] => rs.map((r) => [r.id, r.h])
export const signature = (rs: Fingerprint[]) => hash(rs.map(([id, h]) => [id + '=' + h, 0]))

/**
 * Which version of a chapter is the fastest. Worked out every time, never stored. Only the official
 * version and our versions that passed in the real game count, only the same kind of timing is
 * compared, and a tie goes to the official version.
 */
export function fastest<V extends Version>(versions: V[]) {
  const official = versions.find((v) => v.src === 'official')!
  const ours = versions.filter((v) => v !== official && v.kind === official.kind)
  const top = ours.filter((v) => v.real).sort((a, b) => a.frames - b.frames)[0]
  const best = top && top.frames < official.frames ? top : official
  return {
    best,
    official,
    /** Only replayed on the simulator so far: shown beside the fastest, never as the fastest. */
    waiting: ours.filter((v) => !v.real && !v.failed && v.frames < best.frames),
    /** The official file has changed and ours was built on the one before. */
    behind: best !== official && best.base?.sig !== official.sig,
    /** The official version caught up. */
    beaten: best === official ? ours.filter((v) => v.real) : [],
  }
}
export type GameCheck = 'yes' | 'no' | 'not'
/** Result in the real game: `not` means nobody has run it yet, or the run could not be judged. */
export function gameCheck(
  tested: { sig: string; failed?: boolean; note?: string | null },
  v: Version,
): GameCheck {
  if (v.src !== 'official') return v.failed ? 'no' : v.real ? 'yes' : 'not'
  if (v.sig !== tested.sig) return 'not'
  return tested.failed ? 'no' : tested.note ? 'not' : 'yes'
}
/** `fast`: ours is faster. `wait`: it is not, but there are changes that wait for the real game or, sent in
 *  by a visitor, for being put into our file. `lead`: only leads. */
export function chapterState(
  versions: Version[],
  entries: { status: string; sender?: string; done_by?: string }[],
) {
  const f = fastest(versions)
  if (f.best !== f.official) return 'fast'
  const lead = (e: (typeof entries)[number]) => e.status === 'lead'
  if (entries.some((e) => !lead(e) && (e.status !== 'verified' || e.sender))) return 'wait'
  return entries.some((e) => lead(e) && !e.done_by) ? 'lead' : 'none'
}

type Mark = {
  kind: 'moved' | 'has' | 'part'
  same?: boolean
  told?: boolean
  update: Update | null
  /** For `part`: the rooms that the official version did as well. */
  rooms?: string[]
}
/**
 * Does a change still fit the official file? `before` and `after` are its rooms with the old and the
 * new keys, `now` the rooms of the official file today, `updates` what the official file did since.
 * `taken` is the update after which the list has it no more: the official version made the same find by other keys,
 * or only some of its rooms, and with those the rest is of no use as it is.
 */
export function mark(
  change: {
    frames: number
    by_room?: unknown
    before: Fingerprint[]
    after?: Fingerprint[]
    taken?: string
  },
  now: Fingerprint[],
  updates: Update[],
): Mark | null {
  const current = new Map(now)
  const mine = (room: string) => change.before.some(([r]) => r === room)
  const hits = (u: Update) => u.rooms.some(mine)
  if (change.before.every(([r, h]) => current.get(r) === h)) return null
  const last = [...updates].reverse().find(hits) || null
  if (change.after?.every(([r, h]) => current.get(r) === h)) return { kind: 'has', same: true, update: last }
  const told = updates.find((u) => u.commit === change.taken)
  if (told) {
    const had = change.before.filter(([r, h]) => current.get(r) !== h).map(([r]) => r)
    const all = had.length === change.before.length || (-told.d >= change.frames && told.rooms.every(mine))
    return { kind: all ? 'has' : 'part', told: true, update: told, ...(!all && { rooms: had }) }
  }
  // An update that touched only these rooms and saved at least as much is the same find. Of a -0f that says nothing:
  // every update saves at least as much.
  const own = !change.by_room && updates.find((u) => hits(u) && -u.d >= change.frames && u.rooms.every(mine))
  return own ? { kind: 'has', update: own } : { kind: 'moved', update: last }
}

/** Every official version of a chapter: `h` lists each way a room was ever played, `v` points into it. */
export type History = {
  h: string[]
  v: [
    date: string,
    who: string,
    frames: number | null,
    commit: string,
    path: string,
    rooms: number[],
    text: string,
  ][]
}
/** How frames that are saved are written everywhere: "-1f" is one less, "+1f" one more. */
export const minus = (saved: number) => `${saved < 0 ? '+' : '-'}${Math.abs(saved)}f`
export const roomOf = (key: string): Fingerprint => {
  const at = key.lastIndexOf('|')
  return [key.slice(0, at), key.slice(at + 1)]
}

/** A file of the official repository as it is today, with what tells it apart from the others. */
export type FileRooms = {
  id: string
  /** Where it is in the repository. */
  path: string
  rooms: Fingerprint[]
  /** Which of these begin in a file that it reads, by their place in the list. */
  elsewhere: number[]
  /** The files it reads. */
  reads: string[]
  /** The rooms that ours plays another way. */
  ours?: Fingerprint[]
}
const readNames = (lines: string[]) => [...new Set(lines.flatMap((l) => readOf(l)?.[0] ?? []))]
/** Whether a file is a whole run. That is put together from files of several chapters, and has little of its own. */
export const isWhole = (lines: string[]) =>
  new Set(readNames(lines).map((name) => name.replace(/^\.\.\//, '')[0])).size > 1
/** Which of them a file is: `id` when that is plain to see. Otherwise it can be any of `near`, the most likely one
 *  first, and with none there it is something else.
 *
 *  Several files of one chapter have the same labels, and what they read is not in the file itself. So this goes by
 *  the keys of the rooms that are written out in it, by their labels, and by the names it reads. A file can also have
 *  every Read written out. Then it is held against all rooms, as long as those that only this one has are in there. */
export function whichFile(
  lines: string[],
  files: FileRooms[],
  name = '',
): { id: string | null; near: string[] } {
  const rs = rooms(flat(lines))
  const labels = new Set(rs.map((r) => r.id.toLowerCase()))
  const names = readNames(lines)
  const up = names.some((n) => n.startsWith('../'))
  const hint = name.replace(/\.tas$/i, '').toUpperCase()
  const scores = files.map((f) => {
    const away = new Set(f.elsewhere)
    const own = f.rooms.filter((_, i) => !away.has(i))
    /** How many rooms have the same keys, and the same label, among those that either of the two has. */
    const alike = (all: Fingerprint[]) => {
      const keys = new Set([...all, ...(f.ours ?? [])].map(([id, h]) => id + '|' + h))
      const ids = new Set(all.map(([id]) => id.toLowerCase()))
      const either = Math.max(1, new Set([...labels, ...own.map(([id]) => id.toLowerCase())]).size)
      const same = rs.filter((r) => keys.has(r.id + '|' + r.h)).length
      return { same, keys: same / either, near: [...labels].filter((l) => ids.has(l)).length / either }
    }
    // Files that read from one folder up are in a folder, and the others are not.
    const found = names.filter((n) => f.reads.includes(pathOf(n, f.path))).length
    const read = !names.length ? 1 : up === f.path.includes('/') ? found / names.length : 0
    const closed = alike(own)
    const total = 2 * closed.keys + closed.near + (names.length || !f.reads.length ? read : 0)
    const fits = closed.same > 1 || closed.near >= 0.6 || (names.length > 0 && read >= 0.5)
    if (!f.reads.length || !own.length) return { id: f.id, total, fits }
    const mine = new Set(rs.map((r) => r.id + '|' + r.h))
    const there = Math.min(1, (2 * own.filter(([id, h]) => mine.has(id + '|' + h)).length) / own.length)
    const theirs = files.flatMap((x) => (f.reads.includes(x.path) ? (x.ours ?? []) : []))
    const opened = alike([...f.rooms, ...theirs])
    const other = there * (2 * opened.keys + opened.near + read)
    return other > total ? { id: f.id, total: other, fits: true } : { id: f.id, total, fits }
  })
  scores.sort((a, b) => b.total - a.total || +(b.id === hint) - +(a.id === hint))
  const [best, second] = scores
  if (!best?.fits) return { id: null, near: [] }
  // Tried on 1701 versions of these files without their names. One that was this far ahead was the wrong one only for
  // a few golden runs of old, written out in full.
  const sure = !second || best.total - second.total >= 0.2
  const near = scores.filter((s) => s.fits && best.total - s.total < 0.5).map((s) => s.id)
  return { id: sure ? best.id : null, near: near.slice(0, 6) }
}
/** The official version a file was most likely made from: the latest one it shares most rooms with. */
export function whichBase(rs: Room[], history: History) {
  const index = new Map(history.h.map((k, i) => [k, i]))
  const have = new Set(rs.map((r) => index.get(r.id + '|' + r.h)).filter((i) => i !== undefined))
  let best: { shared: number; version: History['v'][number] } | null = null
  for (const version of history.v) {
    const shared = version[5].filter((k) => have.has(k)).length
    if (!best || shared >= best.shared) best = { shared, version }
  }
  if (!best || best.shared < Math.max(1, best.version[5].length * 0.5)) return null
  return described(best.version, history)
}
const described = ([date, who, frames, commit, , list]: History['v'][number], history: History) => ({
  ...{ date, who, frames, commit },
  rooms: new Map(list.map((k) => roomOf(history.h[k]))),
})
/** Our file of a chapter, the one of today or one before it, that somebody can have gone on with. `commit`: the
 *  official version it was made on itself. */
export type Collected = Timing & {
  sha: string
  name: string
  timing: Kind
  commit: string
  rooms: Fingerprint[]
}
/** Which of ours a file was made from, if it was: the one that has the fewest rooms played another way. When an
 *  official one has as few, it was made from that: whoever took a single change of ours to an official file did not
 *  go on with ours. A room of ours can be back at the official keys. */
export function whichOurs(rs: Pick<Room, 'id' | 'h'>[], ours: Collected[], history: History) {
  const mine = new Map(rs.map((r) => [r.id, r.h]))
  // A room that only one of the two has counts as well: some of the first versions of a file are a single room.
  const apart = (rooms: Fingerprint[]) => {
    const has = new Set(rooms.map(([id]) => id))
    return rooms.filter(([id, h]) => mine.get(id) !== h).length + rs.filter((r) => !has.has(r.id)).length
  }
  let best: { from: Collected; base: ReturnType<typeof described>; changed: number } | null = null
  for (const from of ours) {
    const version = history.v.findLast((v) => v[3] === from.commit)
    if (!version) continue
    const base = described(version, history)
    if (!from.rooms.some(([id, h]) => base.rooms.get(id) !== h && mine.get(id) === h)) continue
    const changed = apart(from.rooms)
    if (!best || changed < best.changed) best = { from, base, changed }
  }
  const official = history.v.map((v) => apart(v[5].map((k) => roomOf(history.h[k]))))
  return best && official.every((n) => best.changed < n) ? best : null
}
/** Commands no official file uses. Some commands make the game run code, so none of these is accepted. */
export function strange(lines: string[], known: string[]) {
  const ok = new Set(known)
  const out: [line: number, text: string][] = []
  lines.forEach((l, i) => {
    const t = l.trim()
    if (!t || t[0] === '#' || t.startsWith('***') || INP.test(t) || TIME.test(t)) return
    if (!ok.has(command(t))) out.push([i + 1, t])
  })
  return out
}
export const command = (line: string) =>
  line
    .trim()
    .split(/[\s,:]+/)[0]
    .toLowerCase()
/** Compares a file with the official version of its chapter. */
export function check(
  text: string,
  official: { rooms: Pick<Room, 'id' | 'h'>[]; kind: Kind; frames: number },
  history: History,
  reads: Reads,
  ours: Collected[] = [],
) {
  const lines = split(text)
  const rs = rooms(flat(lines, reads))
  const time = times(lines)[official.kind] || null
  const own = whichOurs(rs, ours, history)
  const base = own?.base ?? whichBase(rs, history)
  const now = new Map(official.rooms.map((r) => [r.id, r.h]))
  const under = base ? base.rooms : now
  const was = own ? new Map(own.from.rooms) : under
  const mine = new Set(rs.map((r) => r.id))
  const changed = rs.filter((r) => now.has(r.id) && now.get(r.id) !== r.h)
  // Held against ours, a room that is back at the official keys is another one too.
  const yours = (own ? rs : changed).filter((r) => was.has(r.id) && was.get(r.id) !== r.h)
  return {
    rooms: rs,
    time,
    base,
    /** Our file it was made from. `base` is the official version under that one. */
    from: own?.from,
    /** Made from today's official version. */
    current: !own && yours.length === changed.length && yours.every((r) => was.get(r.id) === now.get(r.id)),
    yours,
    /** Rooms the official version changed after the one this file was made from. */
    moved: official.rooms.filter((r) => under.has(r.id) && under.get(r.id) !== r.h).map((r) => r.id),
    lost: official.rooms.filter((r) => r.id && !mine.has(r.id)).map((r) => r.id),
    saved: time ? official.frames - time.frames : null,
  }
}
