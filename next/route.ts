// A route in one room, unpacked: where the player is on every frame, and what the status panel says.
import type { Piece } from './api.js'
import { AUTO, action, book, type Book } from './keys.js'
import type { Line } from './core.js'
import { only, t, word } from './words.js'

/** Row r of the picture shows what was pressed on frame r - 1. */
export const LAG = 1

export type Route = Piece & {
  /** Position with sub-pixels. */
  x: number[]
  y: number[]
  rows: number
  /** Frames of the chapter timer since entering the room. */
  timed: number[]
  states: string[]
  /** Who the keys move on a row. Empty: the player. */
  other: string[]
  jumpOn: Map<number, string>
  jumps: number[]
  dashes: number[]
  keys: Book
}
const sums = (deltas: number[]) => {
  let v = 0
  return deltas.map((d) => (v += d))
}
export function unpack(p: Piece, lines: Line[], rows: string[], at: number[]): Route {
  const px = sums(p.px)
  const py = sums(p.py)
  const n = px.length
  const timed = [0]
  for (let i = 1; i < n; i++) timed[i] = timed[i - 1] + +p.t[i - 1]
  // The visit starts and ends a few frames away from the label, so some lines belong to the next room.
  const row = new Map(at.map((line, i) => [line, i]))
  const { b, put } = book(rows)
  for (const [frames, line] of p.runs) {
    const keys = line < 0 ? AUTO : lines[line][0].trim().replace(/^\d+\s*,?/, '')
    put(row.get(line) ?? -1, frames, keys.trim())
  }
  const dash = [...p.pn.d]
  const states = p.st.flatMap(([frames, state]) => Array<string>(frames).fill(state))
  const other = Array<string>(n).fill('')
  for (const [from, to, type] of p.who ?? []) other.fill(type, from, to + 1)
  return {
    ...p,
    px,
    py,
    x: px.map((v, i) => v + p.sx[i]),
    y: py.map((v, i) => v + p.sy[i]),
    rows: n,
    timed,
    states,
    other,
    jumpOn: new Map(p.pn.jk),
    jumps: p.pn.jk.map(([r]) => r).filter(Boolean),
    dashes: dash.flatMap((c, i) => {
      const began = other[i]
        ? states[i] === SEEKER_DASH && states[i - 1] !== SEEKER_DASH
        : parseInt(String(c), 36) > parseInt(String(dash[i - 1]), 36)
      return i && began ? [i] : []
    }),
    keys: b,
  }
}
const SEEKER_DASH = 'SeekerDash'
/** Whom the keys can move besides her. What touches things and what gets hurt is the same box there. */
const OTHERS: Record<string, number[]> = { PlayerSeeker: [10, 10, -5, -5, 10, 10, -5, -5] }
/** The two boxes on a row, each as width, height and where it is from Pos, and how far up from there the middle is. */
export function bodyOf(v: Route, r: number): { box: number[]; up: number } {
  const theirs = OTHERS[v.other[r]]
  return theirs ? { box: theirs, up: 0 } : { box: v.boxes[+v.bx[r]] || v.boxes[0], up: 5 }
}
/** The entry of a [row, …] list in force on a row. */
export function last<T extends [number, ...unknown[]]>(runs: T[], row: number): T | undefined {
  let a = 0
  let b = runs.length - 1
  while (a < b) {
    const m = (a + b + 1) >> 1
    if (runs[m][0] <= row) a = m
    else b = m - 1
  }
  return runs[a] && runs[a][0] <= row ? runs[a] : undefined
}

const STATE: Record<string, string> = {
  Normal: only`普通`,
  Dash: only`冲刺`,
  Climb: only`攀爬`,
  Swim: only`游泳`,
  Boost: only`泡泡`,
  RedDash: only`红泡泡`,
  Launch: only`弹飞`,
  Pickup: only`拾取`,
  DreamDash: only`梦境冲刺`,
  StarFly: only`羽毛`,
  SummitLaunch: only`山顶弹射`,
  Attract: only`被吸住`,
  Dummy: only`剧情`,
  HitSquash: only`撞扁`,
  IntroJump: only`跳进房间`,
  IntroRespawn: only`重生`,
  IntroWakeUp: only`醒来`,
  Seeker: only`操纵追踪怪`,
  SeekerDash: only`冲刺`,
  none: only`没有人物`,
}
type Runs = [row: number, value: any][]
/** A count of frames written as one character. */
const frames = (v: Route, k: string, r: number) => parseInt((v.pn[k] as string)[r], 36)
const value = (v: Route, k: string, r: number) => {
  const runs = v.pn[k] as Runs
  return (last(runs, r) ?? runs[0] ?? [0, 0])[1]
}
const two = (x: number) => x.toFixed(2)
const left = (n: number) => (n > 0 ? String(n) : '')
/** Text, or text in grey. null is the sub-pixel square. */
export type Cell = string | { faint: string }

/** What only she has. */
const hers =
  (cell: (v: Route, r: number) => Cell) =>
  (v: Route, r: number): Cell =>
    v.other[r] ? '' : cell(v, r)

/** Items, order and rounding follow the panel of Celeste Studio (CelesteTAS 3.47.1). */
export const PANEL: [name: string, what: string, cell: ((v: Route, r: number) => Cell) | null][] = [
  [
    t`按键`,
    '',
    (v, r) => {
      const keys = v.keys.typed[r - LAG] ?? ''
      return !keys ? t`不按` : keys === AUTO ? action(keys) : `${keys}　${action(keys)}`
    },
  ],
  ['Pos', only`位置`, (v, r) => `${v.x[r].toFixed(8)}\n${v.y[r].toFixed(8)}`],
  [t`亚像素`, '', null],
  ['Speed', only`速度`, (v, r) => `${two(v.vx[r])}, ${two(v.vy[r])}`],
  [
    'Vel',
    only`实际移动`,
    (v, r) => {
      const [x, y] = r ? [v.x[r - 1], v.y[r - 1]] : v.x0
      if (r && v.other[r] !== v.other[r - 1]) return ''
      return `${two((v.x[r] - x) * 60)}, ${two((v.y[r] - y) * 60)}`
    },
  ],
  [
    'Retained',
    only`保留速度`,
    hers((v, r) => {
      const n = frames(v, 'r', r)
      return n ? t`${n}，${two(value(v, 'rv', r))}` : ''
    }),
  ],
  [
    'LiftBoost',
    only`平台速度`,
    hers((v, r) => {
      const n = frames(v, 'l', r)
      return n ? t`${n}，${[value(v, 'lb', r)].flat().map(two).join(', ')}` : ''
    }),
  ],
  ['Stamina', only`体力`, hers((v, r) => two(value(v, 's', r)))],
  [
    'Wall',
    only`能蹬的墙`,
    hers((v, r) =>
      [v.pn.wr[r] === '1' ? t`R 右` : '', v.pn.wl[r] === '1' ? t`L 左` : ''].filter(Boolean).join(t`，`),
    ),
  ],
  [t`状态§面板`, '', (v, r) => `St${v.states[r]} ${STATE[v.states[r]] || ''}`],
  ['Frozen', only`冻结`, (v, r) => left(frames(v, 'z', r))],
  ['CanDash', only`能冲刺`, hers((v, r) => (v.pn.cd[r] === '1' ? t`能` : ''))],
  ['DashCD', only`冲刺冷却`, hers((v, r) => left(frames(v, 'd', r)))],
  [t`剩余冲刺`, '', hers((v, r) => v.d[r])],
  ['Coyote', only`狼跳`, hers((v, r) => left(frames(v, 'c', r)))],
  [
    t`起跳§面板`,
    '',
    hers((v, r) => {
      const now = v.jumpOn.get(r)
      if (now) return word(now)
      const before = frames(v, 'j', r) ? last(v.pn.jk, r) : undefined
      return before ? { faint: t`${word(before[1])}，${r - before[0]} 帧前` } : ''
    }),
  ],
  ['Jump', only`按住跳`, hers((v, r) => left(frames(v, 'j', r)))],
  [
    'MaxFall',
    only`下落上限`,
    hers((v, r) => (v.states[r] === 'Normal' && v.vy[r] > 0 ? String(+value(v, 'mf', r)) : '')),
  ],
  [
    'ForceMove',
    only`强制走动`,
    hers((v, r) => {
      const n = frames(v, 'm', r)
      const way = value(v, 'mv', r)
      return n ? t`${way > 0 ? t`R 右` : way < 0 ? t`L 左` : t`N 不动`}，${n}` : ''
    }),
  ],
  [t`计时`, only`进房起`, (v, r) => String(v.timed[r])],
]
