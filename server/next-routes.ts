// Cuts an exported route (one whole chapter, frame by frame) and a chapter's room maps into rooms.
// The sync does that with the routes of a list, and the site with one that was asked for in the cloud (next-drawn.ts).
// The keys pressed are not copied into a piece. It says which line of the .tas each frame comes from.
import { gzipSync } from 'node:zlib'
import { areaOf } from '../next/areas.js'
import { frames, rooms, type Line } from '../next/core.js'
import { check } from './core.js'
import type { TrackInfo } from './next-data.js'

type Runs<T extends unknown[]> = [row: number, ...T][]
/** A route file as exported. A row is one frame of the game, counted from 0. */
export type Track = {
  格式: string
  章: string
  sha256: string
  n: number
  总计时: number
  计时种类: string
  没放的: number
  tas展开后行数: number
  段: { 行: [number, number] }[]
  房间: [name: string, first: number, last: number][]
  行号: [row: number, input: number][]
  插入: [row: number, frames: number][]
  事件: [row: number, kind: string, ...rest: unknown[]][]
  t: string
  px: number[]
  py: number[]
  sx: number[]
  sy: number[]
  vx: number[]
  vy: number[]
  st: [number, string][]
  d: string
  g: string
  f: string
  boxes: number[][]
  bx: [number, number][]
  pn: Record<string, string | Runs<unknown[]>>
  mv: Record<string, Record<string, Thing>>
  /** Rows on which the keys move somebody else, the first and the last one: px, py, sx, sy, vx, vy and st are theirs. */
  who?: [first: number, last: number, type: string][]
}
type Box = (string | number)[]
/** What moves, or can be taken, from the row on which it is first there to the last one, `e`. */
type Thing = {
  s: [row: number, x: number, y: number, touchable?: number][]
  e?: number
  /** Only for what the map of the room does not have. */
  t?: string
  k?: string
  d?: unknown
  b?: Box[]
  b2?: Box[]
  bs?: [row: number, boxes: Box[]][]
  /** The row it was taken on, and the one it counted on. */
  拿?: [number, number | null]
  线?: [row: number, x: number, y: number, angle: number, phase: number][]
  冰?: [row: number, is: number][]
  火?: [row: number, is: number][]
}
export type RoomMap = {
  name: string
  x: number
  y: number
  w: number
  h: number
  solids: string[]
  ents: {
    t: string
    id: number
    x: number
    y: number
    k: string
    d?: unknown
    b: Box[] | null
    b2?: Box[]
  }[]
}
export type Entity = {
  t: string
  id: string
  x: number
  y: number
  k: string
  d?: unknown
  b: Box[]
  b2?: Box[]
}
/** Things a player neither touches nor sees. Drawing them would only hide the route. */
const HIDDEN =
  /Trigger$|^(NPC|(SummitCheckpoint|Checkpoint|Lookout|Door|Torch|Trapdoor|DreamMirror|FloatingDebris|ClutterBlock|WaterSurface|BadelineDummy)$)/
const hidden = (type: string) => HIDDEN.test(type) && !areaOf(type)

/** The entry of a [row, …] list in force on a row. */
function at<T extends [number, ...unknown[]]>(runs: T[], row: number) {
  let a = 0
  let b = runs.length
  while (a < b) {
    const m = (a + b) >> 1
    if (runs[m][0] <= row) a = m + 1
    else b = m
  }
  return a - 1
}
/** A [row, …] list limited to rows from…to and counted from there, starting with what was in force. */
const part = <T extends [number, ...unknown[]]>(runs: T[], from: number, to: number) =>
  runs
    .slice(Math.max(0, at(runs, from)))
    .filter(([row]) => row <= to)
    .map(([row, ...rest]) => [Math.max(0, row - from), ...rest] as unknown as T)
const spread = (runs: [number, unknown][], length: number) =>
  runs.map(([row, v], i) => [(runs[i + 1]?.[0] ?? length) - row, v] as const)
const sums = (deltas: number[]) => {
  let v = 0
  return deltas.map((d) => (v += d))
}

/** Squares are the most, so they do without a name. */
const shape = (b: Box) => (b[0] === '方' ? b.slice(1) : b)
const boxes = (e: { b?: Box[] | null; b2?: Box[] }) => ({
  b: (e.b ?? []).map(shape),
  ...(e.b2?.length ? { b2: e.b2.map(([use, ...b]) => [use, ...shape(b)]) } : {}),
})

export function mapOf(room: RoomMap) {
  return {
    name: room.name,
    x: room.x,
    y: room.y,
    w: room.w,
    h: room.h,
    solids: room.solids,
    ents: room.ents
      .filter((e) => e.b?.length && !hidden(e.t))
      .map((e): Entity => ({
        t: e.t,
        id: `${e.t}#${e.id}`,
        x: e.x,
        y: e.y,
        k: e.k,
        ...('d' in e ? { d: e.d } : {}),
        ...boxes(e),
      })),
  }
}

/** Every visit to a room, in order, with the label the .tas file has for it (null when it has none). `lead`: nobody
 *  says that it gets through. Where the last visit is not left, the piece says how it ends. */
export function cut(track: Track, lines: Line[], maps: Map<string, RoomMap>, lead = false) {
  const input = frames(lines)
  check(input.length === track.tas展开后行数, 'ROUTE_DOES_NOT_FIT_THE_FILE')
  const px = sums(track.px)
  const py = sums(track.py)
  const enters = track.事件.filter((e) => e[1] === 'room').map((e) => e[0])
  const segment = (row: number) => track.段.find(({ 行: [a, b] }) => a <= row && row <= b)!.行
  const starts = track.房间.map((r) => r[1])
  /** Whoever the keys move is not one of the things there. */
  const played = new Set(track.who?.map(([, , type]) => type))
  const whoAt = (row: number) => track.who?.find(([a, b]) => a <= row && row <= b)?.[2]
  /** What can be in a room without being on its map: it came later, or was taken along from another room. */
  const guests = Object.entries(track.mv).flatMap(([room, things]) =>
    Object.entries(things).flatMap(
      ([id, v]): { room: string; id: string; e: Omit<Entity, 'id'>; v: Thing }[] => {
        const type = id.split(/[#~]/)[0]
        const e = v.t
          ? { t: v.t, k: v.k!, d: v.d, b: v.b, b2: v.b2 }
          : maps.get(room)?.ents.find((e) => `${e.t}#${e.id}` === id)
        // Theo and a jellyfish are carried, what can be collected follows. The rest stays in its room.
        const held = e?.b2?.some(([use]) => use === '抓')
        if (!e || hidden(type) || played.has(type) || !(v.t || v.拿 || held)) return []
        const at = {
          t: e.t,
          x: v.s[0][1],
          y: v.s[0][2],
          k: e.k,
          ...(e.d === undefined ? {} : { d: e.d }),
          ...boxes(e),
        }
        return [{ room, id, e: at, v }]
      },
    ),
  )
  /** The flat line pressed on a row, or -1 for a frame the pause command adds by itself. */
  const lineOf = (row: number) => {
    if (track.插入.some(([from, n]) => from <= row && row < from + n)) return -1
    const [from, first] = track.行号[at(track.行号, row)]
    return input[first + row - from] ?? -1
  }
  const visits = track.房间.map(([name, from, last], nth) => {
    const end = segment(from)[1]
    const next = enters.find((row) => row >= from)
    // The last row is the one on which the next room begins.
    const out = next !== undefined && next <= end && next <= last + 1
    let to = out ? next : Math.min(last, end)
    let over: 'died' | 'stuck' | undefined
    if (
      lead &&
      !out &&
      nth === track.房间.length - 1 &&
      !track.事件.some((e) => e[1] === 'cutscene' && e[0] >= to)
    ) {
      const died = track.事件.find((e) => e[1] === 'death' && e[0] > from)
      over = died ? 'died' : 'stuck'
      if (died) to = Math.min(to, died[0])
    }
    const rows = to - from + 1
    const slice = <T>(list: T[]) => list.slice(from, to + 1)
    const delta = (list: number[]) => slice(list).map((v, i) => (i ? v - list[from + i - 1] : v))
    const pn: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(track.pn)) {
      if (typeof value === 'string') pn[key] = value.slice(from, to + 1)
      else if (key === 'jk') {
        // Still rising from a jump on entry: say which one, or that the game threw us up into the room.
        const i = at(value, from)
        const held = parseInt((track.pn.j as string)[from], 36)
        const first = i >= 0 && from - value[i][0] <= 14 ? value[i][1] : '进房上冲'
        pn[key] = [
          ...(held ? [[0, first]] : []),
          ...value.filter(([row]) => from < row && row <= to).map(([row, kind]) => [row - from, kind]),
        ]
      } else if (key === 'mf')
        pn[key] = part(value, from, to).map(([row, v]) => [row, Math.round((v as number) * 100) / 100])
      else pn[key] = part(value, from, to)
    }
    const home = new Map(maps.get(name)?.ents.map((e) => [`${e.t}#${e.id}`, [e.x, e.y]]))
    const mv: Record<string, number[][]> = {}
    const on: Record<string, number[][]> = {}
    const gone: Record<string, number> = {}
    const got: Record<string, number> = {}
    const more: Record<'bs' | 'beam' | 'ice' | 'fire', Record<string, unknown[]>> = {
      bs: {},
      beam: {},
      ice: {},
      fire: {},
    }
    const add = (id: string, v: Thing) => {
      // Once it counted, only the picture of that is left of it.
      const e = Math.min(v.e ?? Infinity, v.拿?.[1] ?? Infinity)
      if (from <= e && e < to - 1) gone[id] = e - from
      const seen = part(v.s, from, to)
      if (!seen.length || v.s[0][0] > to || e < from) return
      const moves = seen.filter((v, i) => !i || v[1] !== seen[i - 1][1] || v[2] !== seen[i - 1][2])
      const live = seen.filter((v, i) => v.length > 3 && (!i || v[3] !== seen[i - 1][3]))
      const start = home.get(id)
      if (moves.length > 1 || !start || start[0] !== moves[0][1] || start[1] !== moves[0][2])
        mv[id] = moves.map((v) => v.slice(0, 3) as number[])
      if (live.some((v) => !v[3])) on[id] = live.map((v) => [v[0], v[3]!])
      if (v.拿 && v.拿[0] <= to) got[id] = Math.max(0, v.拿[0] - from)
      if (v.bs) more.bs[id] = part(v.bs, from, to).map(([row, b]) => [row, b.map(shape)])
      if (v.线) more.beam[id] = part(v.线, from, to)
      if (v.冰) more.ice[id] = part(v.冰, from, to)
      if (v.火) more.fire[id] = part(v.火, from, to)
    }
    for (const [id, v] of Object.entries(track.mv[name] ?? {}))
      if (!v.t && !hidden(id.split('#')[0]) && !played.has(id.split('#')[0])) add(id, v)
    const own: Entity[] = []
    const plan = maps.get(name)
    for (const e of plan?.ents ?? []) if (played.has(e.t)) gone[`${e.t}#${e.id}`] = -1
    for (const { room, id, e, v } of guests) {
      const last = Math.min(v.e ?? Infinity, v.拿?.[1] ?? Infinity)
      if ((!v.t && room === name) || v.s[0][0] > to || last < from) continue
      // Something the game made while the player was on the way here is noted down under the room before.
      const way: [row: number, x: number, y: number, ...unknown[]][] = v.线 ?? v.s
      const inside = ([, x, y]: (typeof way)[number]) =>
        !plan || (x > plan.x - 48 && x < plan.x + plan.w + 48 && y > plan.y - 48 && y < plan.y + plan.h + 48)
      if (!part(way, from, to).some(inside)) continue
      const key = v.t ? id : `${id}@${room}`
      add(key, v)
      own.push({ ...e, id: key } as Entity)
    }
    // Whoever comes in with Theo does not find the one who waits in that room.
    if (own.some((e) => e.t === 'TheoCrystal'))
      for (const e of plan?.ents ?? []) {
        const id = `${e.t}#${e.id}`
        if (e.t === 'TheoCrystal' && !track.mv[name]?.[id]) gone[id] = -1
      }
    // Row r shows what was pressed on row r-1, so the first line belongs to row 1.
    const runs: [frames: number, line: number][] = []
    const until = Math.min(starts.find((row) => row > from) ?? Infinity, over ? to : segment(from)[1])
    for (let row = from + 1; row <= until; row++) {
      const line = lineOf(row)
      const run = runs[runs.length - 1]
      if (run && run[1] === line) run[0]++
      else runs.push([1, line])
    }
    const t = track.t.slice(from + 1, to + 1)
    // Nobody comes from where somebody else was.
    const before = whoAt(from) === whoAt(from - 1) ? Math.max(0, from - 1) : from
    const who = (track.who ?? [])
      .filter(([a, b]) => a <= to && b >= from)
      .map(([a, b, type]) => [Math.max(a, from) - from, Math.min(b, to) - from, type])
    return {
      name,
      body: {
        timer: t.split('1').length - 1,
        t,
        px: delta(px),
        py: delta(py),
        sx: slice(track.sx),
        sy: slice(track.sy),
        vx: slice(track.vx),
        vy: slice(track.vy),
        x0: [px[before] + track.sx[before], py[before] + track.sy[before]],
        st: spread(part(track.st, from, to), rows),
        d: track.d.slice(from, to + 1),
        g: track.g.slice(from, to + 1),
        f: track.f.slice(from, to + 1),
        bx: spread(part(track.bx, from, to), rows)
          .map(([n, v]) => String(v).repeat(n))
          .join(''),
        boxes: track.boxes,
        pn,
        mv,
        on,
        gone,
        runs,
        ...(who.length ? { who } : {}),
        ...(over && { over }),
        ...(own.length ? { own } : {}),
        ...(Object.keys(got).length ? { got } : {}),
        ...Object.fromEntries(Object.entries(more).filter(([, of]) => Object.keys(of).length)),
      },
    }
  })
  // A label sits a few frames before or after the game really changes rooms, so each one goes with
  // the visit it shares most frames with.
  const owner = new Map<number, string>()
  for (const r of rooms(lines)) for (const i of r.at) owner.set(i, r.id)
  const shared = new Map<string, Map<number, number>>()
  visits.forEach((v, n) => {
    for (const [count, line] of v.body.runs) {
      const id = owner.get(line)
      if (!id) continue
      if (!shared.has(id)) shared.set(id, new Map())
      shared.get(id)!.set(n, (shared.get(id)!.get(n) ?? 0) + count)
    }
  })
  const labels: Record<string, number> = {}
  for (const [id, by] of shared) {
    const [n] = [...by].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    labels[id] = n
  }
  return { visits, labels, without: unseen() }

  /** Rooms the route leaves out although keys are pressed in them. Waiting and menus do not count. */
  function unseen() {
    const added = new Set(track.插入.flatMap(([row, n]) => Array.from({ length: n }, (_, i) => row + i)))
    const shown = new Set<number>()
    track.行号.forEach(([row, first], i) => {
      const end = track.行号[i + 1]?.[0] ?? track.n
      for (let r = row; r < end; r++) if (!added.has(r)) shown.add(first + r - row)
    })
    const left = new Map<string, { pressed: number; begun: boolean }>()
    input.forEach((line, i) => {
      const id = owner.get(line)
      if (!id) return
      if (!left.has(id)) left.set(id, { pressed: 0, begun: false })
      const room = left.get(id)!
      if (shown.has(i)) room.begun = true
      else if (!room.begun && /^\s*\d+\s*,/.test(lines[line][0])) room.pressed++
    })
    return [...left].flatMap(([id, { pressed, begun }]) =>
      pressed > 10 ? [begun ? `${id} 的前半` : id] : [],
    )
  }
}

/** What is stored of a route that was cut. `only`: the rooms to keep of it, by their labels in the file. */
export function kept(all: ReturnType<typeof cut>, only?: string[]) {
  const labels = Object.entries(all.labels).filter(([id]) => !only || only.includes(id))
  const visits = only ? [...new Set(labels.map(([, n]) => n))] : all.visits.map((_, n) => n)
  return {
    lost: only?.filter((id) => !(id in all.labels)) ?? [],
    d: {
      labels: Object.fromEntries(labels.map(([id, n]) => [id, visits.indexOf(n)])),
      rooms: visits.map((n) => all.visits[n].name),
      without: only ? [] : all.without,
    } satisfies Partial<TrackInfo>,
    pieces: visits.map((n) => gzipSync(JSON.stringify(all.visits[n].body), { level: 9 })),
  }
}
