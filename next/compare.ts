// Two versions of one room side by side: the routes drawn frame by frame, the status panel, and the
// keys. Drawing, panel and wording follow the sample they were approved with.
import {
  get,
  type Entity,
  type Piece,
  type RoomMap,
  type RoomWays,
  type Shape,
  type TextPage,
  type Way,
} from './api.js'
import { VEILS, areaOf, areas, type Areas } from './areas.js'
import { flat, rooms, type Line } from './core.js'
import { entity } from './entities.js'
import { copy, fromText, list, match, pad, reach, type Book, type Match } from './keys.js'
import { ahead, moments } from './lead.js'
import { LAG, PANEL, bodyOf, last, unpack, type Route } from './route.js'
import { dated, recent, roomName } from './parts.js'
import { here } from './time.js'
import { t, word } from './words.js'

/** A room to compare. A file that was just dropped in brings its own lines and has no route. */
export type Compared = Omit<RoomWays, 'versions'> & {
  versions: (Way & { raw?: string[]; first?: number })[]
}
type Side = Omit<Way, 'route'> & {
  short: string
  raw: string[]
  numbers: number[] | null
  book: Book
  route: Route | null
}
export type Options = {
  chapter: string
  room?: string
  /** When the official version was uploaded that a change was made on. */
  base?: string
  /** The official version saves the frames there in its own way by now: that is what it is held against. */
  today?: boolean
  a?: string
  b?: string
  /** The lines come from a file in this browser. */
  fresh?: boolean
  onPick?: (a: string, b: string, room: string) => void
}
type View = [x: number, y: number, w: number, h: number]
type Context = CanvasRenderingContext2D
const COLOURS = [
  'collect',
  'bg',
  'ink',
  'sub',
  'line',
  'wall',
  'edge',
  'same',
  'red',
  'grid',
  'dot',
  'mid',
  ...VEILS,
] as const

const HTML = `
<div class="seg rooms" id="rms" role="group" aria-label="${t`房间`}" hidden></div>
<div class="pick" id="pick">
<label><i></i>${t`甲`}<select id="pa"></select></label><label><i></i>${t`乙`}<select id="pb"></select></label></div>
<p class="sub" id="what" hidden></p><p class="ctl" id="solo" hidden><button>${t`和官方旧版比`}</button></p>
<p class="note" id="nort" role="status" hidden></p>
<div class="work" id="work" hidden>
<div class="top"><div class="scr" id="scr"><canvas id="stage" role="img" aria-label="${t`房间里两条路线的位置`}"></canvas></div>
<div class="ctl"><button id="bk" aria-label="${t`退一帧`}">‹</button><button id="play">${t`播放`}</button>
<button id="fw" aria-label="${t`进一帧`}">›</button><span id="lead" role="status"></span></div></div>
<div class="more" id="more">
<canvas id="map" tabindex="0" role="img" aria-label="${t`整间房的缩略图，点哪里跳到哪里`}"></canvas>
<div class="ctl"><button id="jump">${t`跳到不同处`}</button><button id="nj">${t`下一次起跳`}</button><button id="nd">${t`下一次冲刺`}</button>
<div class="seg" id="spd" role="group" aria-label="${t`速度`}"><button data-v="1">${t`原速`}</button><button data-v=".5">½</button><button data-v=".25">¼</button><button data-v=".1">⅒</button></div>
<div class="seg" id="zm" role="group" aria-label="${t`放大`}"><button data-v="1">${t`整屏`}</button><button data-v="2">2×</button><button data-v="4">4×</button><button data-v="8">8×</button></div></div>
<ul class="key"><li><i></i>${t`碰撞箱`}</li><li><i class="h"></i>${t`伤害箱`}</li><li><i class="t"></i>${t`触发范围`}</li><li><i class="c"></i>${t`能拿的`}</li>
<li id="kz" hidden><i class="z"></i>${t`淡的刺球这一帧还没醒，碰到不会死`}</li>
<li><i class="p"></i>${t`角色坐标 Pos，含亚像素，8× 看得最清楚`}</li><li><i class="j"></i>${t`起跳`}</li>
<li>${t`方格 8×8 像素，数字是坐标`}</li>
<li id="k8" hidden><i class="b"></i>${t`中心是整数坐标，也就是碰撞箱底边正中；点出了框，箱子就挪一个像素`}</li></ul>
</div>
<section class="panel" aria-label="${t`状态面板`}"><table><colgroup><col><col><col></colgroup>
<thead><tr><th></th><th>${t`甲`}</th><th>${t`乙`}</th></tr></thead><tbody id="pn"></tbody></table>
<p class="sub">${t`项目和算法照 Celeste Studio 的面板（CelesteTAS 3.47.1），数字是还剩几帧，不显示就是没有。一步是游戏里的一帧，冻结帧也走。甲乙按章节计时同步：一边冻结时计时不走，另一边停着等。早几帧，是乙现在的位置，甲还要几帧才到。`}</p></section>
</div>
<div id="keys" hidden>
<h2 id="hd">${t`按键差在哪`}</h2>
<p class="sub" id="cap">${t`一行是一份按键，从左到右是整间房。灰的两边一样，上色的不一样`}<span id="un">${t`，细的是没走到的`}</span><span id="hs">${t`，上沿的短线是起跳。点一下跳过去`}</span>${t`。`}</p>
<canvas id="strip" role="img" aria-label="${t`两份按键的对照条`}"></canvas>
<div class="two" id="two"><div><h3 id="na"></h3><pre id="ta" tabindex="0" aria-label="${t`甲的按键`}"></pre></div>
<div><h3 id="nb"></h3><pre id="tb" tabindex="0" aria-label="${t`乙的按键`}"></pre></div></div>
<div class="ctl"><button id="cp">${t`复制乙这间房的全部按键`}</button><span id="cps" class="sub" role="status"></span></div></div>`

/** What each version is called, in full and behind 甲 or 乙, with days by the calendar of this computer. */
function called(ways: Compared['versions'], base?: string) {
  const all = ways.filter((v) => v.id[0] === 'y').map((v) => here(v.date!).join(' '))
  const alone = (when: string) => all.filter((x) => x.startsWith(when)).length === 1
  return ways.map((way) => {
    // Whether it is our file is known by its name, which is Chinese in every answer.
    const v = { ...way, name: word(way.name), ours: way.name === '收录版' }
    if (v.id === 'base') {
      const short = t`官方版 ${dated(here(base!)[0])}`
      return { ...v, name: short + t`（底稿）`, short }
    }
    if (v.id === 'prev') {
      const [day, time] = v.date!.length > 10 ? here(v.date!) : [v.date!]
      const when = recent(day) + (time ? ' ' + time.slice(0, 5) : '')
      return { ...v, name: t`上一版 ${when}`, short: t`上一版` }
    }
    if (v.id[0] !== 'y') return { ...v, short: v.id === 'official' ? t`官方版` : v.name }
    const [day, time] = here(v.date!)
    // The month will do for the only one in it, and the day for the only one of that day.
    const one = [day.slice(0, 7), day].find(alone)
    const when = one ? dated(one) : `${dated(day)} ${time}`
    return { ...v, name: t`旧版 ${when}`, short: t`${when} 旧版` }
  })
}
type Named = ReturnType<typeof called>[number]

/* ---------- getting a version ---------- */
const opened = new Map<string, Promise<{ lines: Line[]; rooms: ReturnType<typeof rooms> }>>()
function textOf(chapter: string, text: string) {
  const path = `text/${chapter.toLowerCase()}/${text}.json`
  let found = opened.get(path)
  if (!found) {
    found = get<TextPage>(path).then((t) => {
      const lines = flat(t.lines, t.reads, t.path)
      return { lines, rooms: rooms(lines) }
    })
    found.catch(() => opened.delete(path))
    opened.set(path, found)
  }
  return found
}
async function side(chapter: string, room: string, way: Named): Promise<Side> {
  if (way.raw) {
    const from = way.first ?? 0
    const numbers = way.raw.map((_, i) => from + i)
    return { ...way, raw: way.raw, numbers, book: fromText(way.raw), route: null }
  }
  const [text, piece] = await Promise.all([
    textOf(chapter, way.text),
    way.route ? get<Piece>(`routes/${way.route}.json`) : null,
  ])
  const found = text.rooms.find((r) => r.id === room)!
  // Same keys as in the file the page talks about, but its line numbers may have moved.
  const shift = way.lines && way.lines[2] === found.raw.length ? way.lines[1] - found.line : 0
  const own = found.at.map((i) => text.lines[i][2])
  const numbers = way.lines && way.lines[2] !== found.raw.length ? null : own.map((n) => n + shift)
  return {
    ...way,
    raw: found.raw,
    numbers,
    book: fromText(found.raw),
    route: piece && unpack(piece, text.lines, found.raw, found.at),
  }
}

/** Is the player of one route ever at this place on the other? */
const close = (u: Route, w: Route) =>
  Array.from(u.x, (x, i) => {
    for (let k = Math.max(0, i - 40); k < Math.min(w.rows, i + 41); k++)
      if (Math.abs(w.x[k] - x) + Math.abs(w.y[k] - u.y[i]) < 0.6) return true
    return false
  })

/** The room that is looked at first. What stands before the first label has no picture, and there is little to see. */
export const firstOf = <T extends { room: string }>(list: T[]) => list.find((p) => p.room) ?? list[0]
export function mount(el: HTMLElement, compared: Compared[], o: Options) {
  el.classList.add('cmp')
  el.innerHTML = HTML
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => el.querySelector<T>('#' + id)!
  const canvas = (id: string) => $<HTMLCanvasElement>(id)
  const off = new AbortController()
  function on<K extends keyof HTMLElementEventMap>(
    t: EventTarget,
    kind: K,
    f: (e: HTMLElementEventMap[K]) => void,
  ) {
    t.addEventListener(kind, f as EventListener, { signal: off.signal })
  }

  const places = compared.map((p) => ({ ...p, versions: called(p.versions, o.base) }))
  let place = places[0]
  let picked: [a: string, b: string] = ['', '']
  let solo = false
  let A: Side
  let B: Side
  let map: RoomMap | null = null
  let veils: Areas = []
  /** The routes there are. With only one, the picture shows that one. */
  let routes: [a: Route | null, b: Route | null] | null = null
  let m: Match | null = null
  let near: [a: boolean[], b: boolean[]] = [[], []]
  /** What there is to step through: the row of each route, both at the same time. */
  let steps: [a: number, b: number][] = [[0, 0]]
  let now = 0
  /** How many frames earlier the second one is where it is, for every value of the timer. */
  let early: (number | null)[] = []
  let playing = false
  let speed = 0.25
  let zoom = 2
  let ratio = 9 / 16
  let visible = true
  let turn = 0
  let colour = {} as Record<(typeof COLOURS)[number], string>
  let small: { key: string; picture: HTMLCanvasElement } | null = null

  const both = () => !!(routes?.[0] && routes[1])
  const drawn = (): Route[] => (routes ?? []).flatMap((v) => (v ? [v] : []))
  const books = (): [Book, Book] => (both() ? [routes![0]!.keys, routes![1]!.keys] : [A.book, B.book])
  const end = () => steps.length - 1
  /** The step that first shows a row of one of them. */
  const stepOf = (side: number, row: number) => {
    const at = steps.findIndex((rows) => rows[side] >= row)
    return at < 0 ? end() : at
  }

  /* ---------- canvas. s: device points per game pixel. d: the screen's own scale ---------- */
  function fit(c: HTMLCanvasElement, ratio: number): [g: Context, w: number, h: number, d: number] {
    const w = c.clientWidth
    const h = Math.round(w * ratio)
    const d = Math.min(3, devicePixelRatio || 1)
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) {
      c.width = Math.round(w * d)
      c.height = Math.round(h * d)
      c.style.height = h + c.offsetHeight - c.clientHeight + 'px'
    }
    return [c.getContext('2d')!, c.width, c.height, d]
  }
  function readColours() {
    const probe = document.createElement('i')
    el.append(probe)
    for (const k of COLOURS) {
      probe.style.color = `var(--${k})`
      colour[k] = getComputedStyle(probe).color
    }
    probe.remove()
    small = null
  }
  /** Text on the picture, with an outline so that it can be read on anything. */
  function write(
    g: Context,
    d: number,
    text: string | number,
    x: number,
    y: number,
    ink: string,
    size: number,
    align: CanvasTextAlign,
    line: CanvasTextBaseline,
    bold = false,
  ) {
    g.font = `${bold ? 700 : 400} ${size * d}px system-ui, sans-serif`
    g.textAlign = align
    g.textBaseline = line
    g.lineJoin = 'round'
    g.lineWidth = 3.5 * d
    g.strokeStyle = colour.bg
    g.fillStyle = ink
    g.strokeText(String(text), x, y)
    g.fillText(String(text), x, y)
  }
  /** Squares of eight pixels, in line with the walls. Every pixel when there is room for it. */
  function grid(g: Context, s: number, d: number, [x, y, w, h]: View) {
    const steps: [number, string][] =
      zoom > 4
        ? [
            [1, colour.grid],
            [8, colour.mid],
          ]
        : s / d >= 6
          ? [
              [1, colour.dot],
              [8, colour.grid],
            ]
          : [[8, colour.grid]]
    for (const [step, ink] of steps) {
      g.strokeStyle = ink
      g.lineWidth = d / s
      g.beginPath()
      for (let i = Math.ceil(x / step) * step; i <= x + w; i += step) {
        g.moveTo(i, y)
        g.lineTo(i, y + h)
      }
      for (let i = Math.ceil(y / step) * step; i <= y + h; i += step) {
        g.moveTo(x, i)
        g.lineTo(x + w, i)
      }
      g.stroke()
    }
  }
  /** Coordinates on the grid lines, the same numbers as Pos in the panel. */
  function coordinates(g: Context, s: number, d: number, from: number, [x, y, w, h]: View) {
    let step = 8
    while (step * s < 46 * d) step *= 2
    g.setTransform(1, 0, 0, 1, 0, 0)
    for (let i = Math.ceil(x / step) * step; i <= x + w; i += step) {
      const at = (i - x) * s
      if (at > 20 * d && at < w * s - 18 * d)
        write(g, d, i, from + at, 3 * d, colour.sub, 11, 'center', 'top')
    }
    for (let i = Math.ceil(y / step) * step; i <= y + h; i += step) {
      const at = (i - y) * s
      if (at > 22 * d && at < h * s - 8 * d)
        write(g, d, i, from + 1.5 * d, at, colour.sub, 11, 'left', 'middle')
    }
  }
  /** Walls. With a view, only the part of the room in it, plus the grid and the edges. */
  function walls(g: Context, s: number, d: number, view?: View) {
    const { x, y, solids } = map!
    const clamp = (v: number, n: number) => Math.max(0, Math.min(n, v))
    const across = solids[0].length
    const down = solids.length
    const [r0, r1, c0, c1] = view
      ? [
          clamp(Math.floor((view[1] - y) / 8), down),
          clamp(Math.ceil((view[1] + view[3] - y) / 8), down),
          clamp(Math.floor((view[0] - x) / 8), across),
          clamp(Math.ceil((view[0] + view[2] - x) / 8), across),
        ]
      : [0, down, 0, across]
    g.fillStyle = colour.wall
    for (let r = r0; r < r1; r++)
      for (let c = c0; c < c1;) {
        if (solids[r][c] !== '#') {
          c++
          continue
        }
        let e = c
        while (e < c1 && solids[r][e] === '#') e++
        g.fillRect(x + c * 8, y + r * 8, (e - c) * 8 + 0.05, 8.05)
        c = e
      }
    if (!view) return
    grid(g, s, d, view)
    const solid = (c: number, r: number) => r < 0 || r >= down || c < 0 || c >= across || solids[r][c] === '#'
    g.strokeStyle = colour.edge
    g.lineWidth = (1.2 * d) / s
    g.beginPath()
    for (let r = r0; r < r1; r++)
      for (let c = c0; c < c1; c++) {
        if (solids[r][c] !== '#') continue
        const X = x + c * 8
        const Y = y + r * 8
        const edge = (x0: number, y0: number, x1: number, y1: number) => {
          g.moveTo(x0, y0)
          g.lineTo(x1, y1)
        }
        if (!solid(c, r - 1)) edge(X, Y, X + 8, Y)
        if (!solid(c, r + 1)) edge(X, Y + 8, X + 8, Y + 8)
        if (!solid(c - 1, r)) edge(X, Y, X, Y + 8)
        if (!solid(c + 1, r)) edge(X + 8, Y, X + 8, Y + 8)
      }
    g.stroke()
  }
  /** What does something to whoever is in it: under everything else, and light enough not to be in the way.
   *  Those for the camera are the most, and some fill the room. */
  function under(g: Context) {
    for (const { veil, all } of veils) {
      g.globalAlpha = veil === 'camera' ? 0.075 : 0.15
      g.fillStyle = colour[veil]
      g.fill(all)
    }
    g.globalAlpha = 1
  }
  /** What they are, in the upper left corner of what can be seen of them. */
  function names(g: Context, s: number, d: number, from: number, [x, y, w, h]: View) {
    const { solids } = map!
    // The numbers of the grid stand along the edges of the picture.
    const [left, top] = [x + (32 * d) / s, y + (17 * d) / s]
    const taken: View[] = []
    g.setTransform(1, 0, 0, 1, 0, 0)
    for (const { veil, named } of veils)
      for (const { name, boxes } of named) {
        const [wide, tall] = [(name.length * 11 * d) / s, (14 * d) / s]
        /** Not on a wall, where the veil does not show, nor on another name. */
        const free = ([a, b]: number[]) =>
          a + wide < x + w &&
          b + tall < y + h &&
          solids[Math.floor((b - map!.y + 1) / 8)]?.[Math.floor((a - map!.x + 1) / 8)] !== '#' &&
          !taken.some(([p, q, r]) => p < a + wide && a < p + r && Math.abs(q - b) < tall)
        const spots = boxes.flatMap(([a, b, c, e]) => {
          const [l, t] = [Math.max(a, left), Math.max(b, top)]
          const [across, down] = [a + c - l, b + e - t].map((n) => Math.max(0, Math.ceil(n / 8)))
          return Array.from({ length: across * down }, (_, i) => [
            l + (i % across) * 8,
            t + Math.floor(i / across) * 8,
          ])
        })
        const spot = spots.sort((p, q) => p[1] - q[1] || p[0] - q[0]).find(free)
        if (!spot) continue
        taken.push([spot[0], spot[1], wide, tall])
        write(
          g,
          d,
          name,
          from + (spot[0] - x) * s + 3 * d,
          (spot[1] - y) * s + 2 * d,
          colour[veil],
          11,
          'left',
          'top',
        )
      }
  }
  /** Slanted lines: a hurtbox. The two players slant the other way, so they can be told apart. */
  function hatch(
    g: Context,
    [x, y, w, h]: View,
    ink: string,
    s: number,
    d: number,
    { back = false, round = false } = {},
  ) {
    const u = d / s
    const step = Math.min(4 * u, h * 0.7)
    g.save()
    g.beginPath()
    if (round) g.arc(x + w / 2, y + h / 2, w / 2, 0, 7)
    else g.rect(x, y, w, h)
    g.clip()
    g.strokeStyle = ink
    g.lineWidth = 1.2 * u
    g.beginPath()
    for (let i = -h; i < w + h; i += step) {
      g.moveTo(x + i, back ? y : y + h)
      g.lineTo(x + i + h, back ? y + h : y)
    }
    g.stroke()
    g.restore()
  }
  /** Where a thing is on a row. What came later than the map is not there before that. */
  const where = (v: Route, r: number, e: Entity): [number, number] | null => {
    const move = v.mv[e.id] && last(v.mv[e.id], r)
    return move ? [move[1], move[2]] : v.own?.includes(e) ? null : [e.x, e.y]
  }
  /** A thing can be switched on and off on the way. */
  const is = (runs: Record<string, [number, number][]> | undefined, e: Entity, r: number) => {
    const now = runs?.[e.id] && last(runs[e.id], r)
    return now ? !!now[1] : null
  }
  type Placed = { at: View; round: boolean }
  const placed = (q: Shape, x: number, y: number): Placed => {
    const round = q[0] === '圆'
    const [w, h, ox, oy] = (round ? q.slice(1) : q) as number[]
    return { at: round ? [x + ox - w, y + oy - w, w * 2, w * 2] : [x + ox, y + oy, w, h], round }
  }
  /** A laser: a dashed line while it aims, a full one once it stands still, and as wide as it kills. */
  function laser(g: Context, u: number, [, x, y, angle, phase]: [number, number, number, number, number]) {
    const [a, b] = [Math.cos(angle), Math.sin(angle)]
    g.strokeStyle = colour.ink
    g.beginPath()
    g.moveTo(x + a * 12, y + b * 12)
    g.lineTo(x + a * 2000, y + b * 2000)
    if (phase === 2) {
      g.globalAlpha = 0.35
      g.lineWidth = 4
      g.stroke()
      g.globalAlpha = 1
    }
    g.globalAlpha = phase === 3 ? 0.3 : 1
    g.lineWidth = u
    g.setLineDash(phase ? [] : [5 * u, 4 * u])
    g.stroke()
    g.setLineDash([])
    g.globalAlpha = 1
  }
  /** Things: the ground of the box, the thing itself, then a thin edge. With `than`, only those that
   *  are somewhere else than in the other route. */
  function things(g: Context, v: Route, r: number, s: number, d: number, see: View, than?: [Route, number]) {
    const u = d / s
    const line = ({ at, round }: Placed, half = false) => {
      g.beginPath()
      if (round) g.arc(at[0] + at[2] / 2, at[1] + at[3] / 2, at[2] / 2, 0, half ? Math.PI : 7)
      else g.rect(...at)
      g.stroke()
    }
    for (const e of v.own ? [...map!.ents, ...v.own] : map!.ents) {
      if (r > (v.gone[e.id] ?? Infinity) || areaOf(e.t)) continue
      const spot = where(v, r, e)
      if (!spot) continue
      const beam = v.beam?.[e.id] && last(v.beam[e.id], r)
      if (beam) {
        if (!than) laser(g, u, beam)
        continue
      }
      const [x0, y0] = spot
      const boxes = ((v.bs?.[e.id] && last(v.bs[e.id], r)?.[1]) || e.b).map((q) => placed(q, x0, y0))
      const ice = !!is(v.ice, e, r)
      const more = (e.b2 ?? [])
        .filter(([use]) => use !== '弹' || e.t !== 'FireBall' || ice)
        .map(([use, ...q]) => ({ use, ...placed(q, x0, y0) }))
      const near = ({ at: [x, y, w, h] }: Placed) =>
        x - 12 < see[0] + see[2] && x + w + 12 > see[0] && y - 12 < see[1] + see[3] && y + h + 12 > see[1]
      if (![...boxes, ...more].some(near)) continue
      if (than) {
        const other = where(than[0], than[1], e)
        if (other && other[0] === x0 && other[1] === y0) continue
      }
      const live = is(v.on, e, r) ?? true
      const taken = r >= (v.got?.[e.id] ?? Infinity)
      // Some have a box of their own for that. With `b` they only bump into walls.
      const own = more.filter(({ use }) => use === '伤')
      const bumps = own.length > 0 || e.t === 'Puffer'
      const kills = own.length ? own : e.k === '伤害' || is(v.fire, e, r) ? boxes : []
      if (!than) {
        if (e.k === '碰撞' && live) {
          g.fillStyle = colour.wall
          for (const { at } of boxes) g.fillRect(...at)
        }
        if (live)
          for (const { at, round } of kills) {
            g.globalAlpha = 0.6
            hatch(g, at, colour.ink, s, d, { round })
            g.globalAlpha = 1
          }
      }
      const ink = e.k === '收集' ? colour.collect : colour.edge
      g.globalAlpha = live || taken ? 1 : 0.3
      g.fillStyle = g.strokeStyle = than ? colour.red : ink
      g.lineWidth = 1.2 * u
      entity(g, e, x0, y0, ice)
      g.globalAlpha = 1
      if (taken || (!live && e.k === '伤害')) continue
      g.lineWidth = u
      g.strokeStyle = than
        ? colour.red
        : e.k === '碰撞' || e.k === '单向'
          ? colour.edge
          : e.k === '收集'
            ? colour.collect
            : colour.ink
      g.setLineDash(e.k === '触发' || e.k === '收集' || !live ? [3 * u, 2.5 * u] : [])
      if (!bumps) for (const box of boxes) line(box)
      for (const { use, ...box } of more) {
        g.setLineDash(use === '伤' ? [] : [3 * u, 2.5 * u])
        if (!than && (use === '抓' || use === '炸')) g.strokeStyle = colour.edge
        line(box, use === '炸')
      }
      g.setLineDash([])
    }
  }
  /** A route: grey where the other one goes the same way. `marks` adds every frame and every jump. */
  function path(
    g: Context,
    v: Route,
    same: boolean[],
    ink: string,
    u: number,
    { marks = false, onlyOwn = false, every = false, see = undefined as View | undefined } = {},
  ) {
    const out = (x: number, y: number) =>
      !!see && (x < see[0] - 8 || x > see[0] + see[2] + 8 || y < see[1] - 8 || y > see[1] + see[3] + 8)
    for (const shared of [true, false]) {
      g.strokeStyle = shared ? colour.same : ink
      g.lineWidth = (shared ? 1.1 : 1.5) * u
      g.beginPath()
      for (let i = 1; i < v.rows; i++) {
        // From here on the keys move somebody else: no line leads there.
        if (v.other[i] !== v.other[i - 1]) continue
        if (same[i] !== shared || (out(v.x[i], v.y[i]) && out(v.x[i - 1], v.y[i - 1]))) continue
        g.moveTo(v.x[i - 1], v.y[i - 1])
        g.lineTo(v.x[i], v.y[i])
      }
      g.stroke()
    }
    if (!marks) return
    for (let i = 0; i < v.rows; i++) {
      if ((!every && same[i]) || out(v.x[i], v.y[i])) continue
      g.fillStyle = same[i] ? colour.edge : ink
      g.beginPath()
      g.arc(v.x[i], v.y[i], Math.min(1.7 * u, 0.5), 0, 7)
      g.fill()
    }
    for (const i of v.jumps) {
      if ((onlyOwn && same[i]) || out(v.x[i], v.y[i])) continue
      const x = v.x[i]
      const y = v.y[i]
      const q = Math.min(5 * u, 2.2)
      g.fillStyle = same[i] ? colour.edge : ink
      g.beginPath()
      g.moveTo(x, y - q * 2.1)
      g.lineTo(x + q, y - q * 0.5)
      g.lineTo(x - q, y - q * 0.5)
      g.fill()
    }
  }
  /** The player: hitbox and hurtbox at whole pixels, and a dot at Pos, sub-pixels included. At 8× also
   *  the square Studio draws: its middle is the whole-pixel position, half a pixel to each side. */
  function player(g: Context, v: Route, r: number, ink: string, s: number, d: number, back: boolean) {
    const x = v.px[r]
    const y = v.py[r]
    const b = bodyOf(v, r).box
    const u = d / s
    const big = zoom > 4
    const dot = (radius: number, fill: string) => {
      g.beginPath()
      g.arc(v.x[r], v.y[r], radius * u, 0, 7)
      g.fillStyle = fill
      g.fill()
    }
    g.strokeStyle = ink
    g.lineWidth = 2 * u
    g.strokeRect(x + b[2], y + b[3], b[0], b[1])
    hatch(g, [x + b[6], y + b[7], b[4], b[5]], ink, s, d, { back })
    g.lineWidth = u
    g.beginPath()
    g.moveTo(x + b[6], y + b[7] + b[5])
    g.lineTo(x + b[6] + b[4], y + b[7] + b[5])
    g.stroke()
    if (big) {
      g.setLineDash([2.5 * u, 2 * u])
      g.strokeRect(x - 0.5, y - 0.5, 1, 1)
      g.setLineDash([])
    }
    dot(big ? 4 : 3.6, colour.bg)
    dot(big ? 3 : 2.6, ink)
  }

  /* ---------- status panel ---------- */
  const cells = PANEL.map(([name, what, cell]) => {
    const tr = document.createElement('tr')
    const th = document.createElement('th')
    th.scope = 'row'
    const b = document.createElement('b')
    b.textContent = name
    th.append(b)
    if (what) {
      const zh = document.createElement('span')
      zh.className = 'zh'
      zh.textContent = what
      th.append(' ', zh)
    }
    const td = ['ink', 'red'].map((ink) => {
      const c = document.createElement('td')
      if (!cell) {
        c.innerHTML =
          '<svg viewBox="-.62 -.62 1.24 1.24" aria-hidden="true">' +
          '<path d="M-.5 0H.5M0-.5V.5" stroke="var(--line)" stroke-width=".02"/>' +
          '<rect x="-.5" y="-.5" width="1" height="1" fill="none" stroke="currentColor" stroke-width=".04"/>' +
          '<circle r=".08" fill="currentColor"/></svg><span class="num"></span>'
        c.style.color = `var(--${ink})`
      }
      return c
    })
    tr.append(th, ...td)
    $('pn').append(tr)
    return { tr, td }
  })
  function panel(rows: [number, number]) {
    PANEL.forEach(([, , cell], i) => {
      const { tr, td } = cells[i]
      routes!.forEach((v, k) => {
        const r = rows[k]
        const c = td[k]
        c.firstElementChild?.toggleAttribute('hidden', !v)
        if (!v) {
          ;(c.lastElementChild ?? c).textContent = ''
          return
        }
        if (!cell) {
          const dot = c.querySelector('circle')!
          dot.setAttribute('cx', String(v.sx[r]))
          dot.setAttribute('cy', String(v.sy[r]))
          const text = t`左 ${(v.sx[r] + 0.5).toFixed(8)}\n上 ${(v.sy[r] + 0.5).toFixed(8)}`
          c.lastElementChild!.textContent = text
          return
        }
        const answer = cell(v, r)
        const text = typeof answer === 'string' ? answer : answer.faint
        if (c.textContent !== text) c.textContent = text
        c.className = typeof answer === 'string' ? '' : 'd'
      })
      tr.className = td.some((c) => c.textContent) ? '' : 'off'
    })
  }

  /* ---------- drawing ---------- */
  function strip(rows: [number, number]) {
    const c = canvas('strip')
    if (!c.clientWidth || !m) return
    const [g, w, h, d] = fit(c, Math.max(60 / c.clientWidth, 0.05))
    const sides = books()
    const u = w / Math.max(sides[0].keys.length, sides[1].keys.length, 1)
    const tall = h / 2 - 5 * d
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    sides.forEach((b, k) => {
      const other = k ? m!.b : m!.a
      const ink = k ? colour.red : colour.ink
      const y = k ? h / 2 + 5 * d : 4 * d
      const kind = (i: number) => (i >= other.length ? 'never' : other[i] < 0 ? 'other' : 'same')
      for (const [s, e] of b.spans)
        for (let i = s; i < e;) {
          let j = i
          const is = kind(i)
          while (j < e && kind(j) === is) j++
          g.fillStyle = is === 'other' ? ink : colour.wall
          const gap = j === e ? Math.min(d, u * 0.5) : 0
          const thin = is === 'never' ? tall * 0.4 : 0
          g.fillRect(i * u, y + thin, Math.max((j - i) * u - gap, 0.5), tall - 2 * thin)
          i = j
        }
      if (!both()) return
      g.fillStyle = colour.sub
      for (const i of routes![k]!.jumps) g.fillRect((i - LAG) * u, y - 4 * d, Math.max(u, 1.5 * d), 4 * d)
      const x = Math.min(Math.max(rows[k] - LAG, 0), b.keys.length - 1) * u
      g.fillStyle = colour.bg
      g.fillRect(x - 2.5 * d, y - 1, 5 * d + u, tall + 2)
      g.fillStyle = colour.ink
      g.fillRect(x - d, y, 2 * d + u, tall)
    })
  }
  function draw() {
    if (!m || !el.isConnected) return
    if (!routes || !map) return strip([0, 0])
    if (!canvas('stage').clientWidth) return
    const rows = routes.map((v, k) => (v ? steps[now][k] : 0)) as [number, number]
    const two = picked[0] !== picked[1] && both()
    const people = routes
      .flatMap((v, k): Person[] =>
        v ? [{ v, r: rows[k], same: near[k], ink: k ? colour.red : colour.ink, back: !!k }] : [],
      )
      .slice(0, two ? 2 : 1)
    stage(people, two)
    overview(people)
    strip(rows)
    panel(rows)
    words(rows, two)
  }
  type Person = { v: Route; r: number; same: boolean[]; ink: string; back: boolean }
  let views: View[] = []
  function stage(people: Person[], two: boolean) {
    const [g, w, h, d] = fit(canvas('stage'), ratio)
    const s = (w * zoom) / 320
    const tall = h / s
    const big = zoom > 4
    const { x: rx, y: ry, w: rw, h: rh } = map!
    const clamp = (v: number, lo: number, hi: number) =>
      lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v))
    /** One pane of the picture, `wide` from `from`, around a point, with these people in it. */
    const pane = (from: number, wide: number, cx: number, cy: number, who: Person[]) => {
      const vw = wide / s
      const x = clamp(cx - vw / 2, rx, rx + rw - vw)
      const y = clamp(cy - tall / 2, ry, ry + rh - tall)
      const see: View = [x, y, vw, tall]
      const [p, q] = who
      g.save()
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.beginPath()
      g.rect(from, 0, wide, h)
      g.clip()
      g.fillStyle = colour.bg
      g.fillRect(from, 0, wide, h)
      g.setTransform(s, 0, 0, s, from - x * s, -y * s)
      under(g)
      walls(g, s, d, see)
      things(g, p.v, p.r, s, d, see)
      if (q) things(g, q.v, q.r, s, d, see, [p.v, p.r])
      g.save()
      names(g, s, d, from, see)
      g.restore()
      people.forEach((one, i) =>
        path(g, one.v, one.same, one.ink, d / s, {
          marks: zoom > 1 && who.includes(one),
          onlyOwn: !big && i > 0,
          every: big,
          see,
        }),
      )
      for (const one of who) player(g, one.v, one.r, one.ink, s, d, one.back)
      coordinates(g, s, d, from, see)
      if (big) {
        // The dot's own coordinates beside it, to hold against the numbers on the grid.
        const X = Math.min(from + wide - 52 * d, Math.max(from + 52 * d, from + (p.v.x[p.r] - x) * s))
        const Y = Math.min(h - 32 * d, (p.v.py[p.r] + 0.5 - y) * s + 5 * d)
        write(g, d, p.v.x[p.r].toFixed(8), X, Y, p.ink, 12, 'center', 'top', true)
        write(g, d, p.v.y[p.r].toFixed(8), X, Y + 14 * d, p.ink, 12, 'center', 'top', true)
      }
      g.restore()
      views.push(see)
    }
    views = []
    if (big) {
      const wide = w / people.length
      people.forEach((one, i) => {
        pane(i * wide, wide, one.v.px[one.r], one.v.py[one.r] - bodyOf(one.v, one.r).up, [one])
        g.setTransform(1, 0, 0, 1, 0, 0)
        g.fillStyle = colour.edge
        if (i) g.fillRect(wide - d / 2, 0, d, h)
        if (two)
          write(
            g,
            d,
            [t`甲`, t`乙`][i],
            (i + 1) * wide - 8 * d,
            h - 6 * d,
            one.ink,
            15,
            'right',
            'bottom',
            true,
          )
      })
      return
    }
    // Too far apart for one screen: stay with the second one.
    const p = people[0]
    const q = people[people.length - 1]
    const [ax, ay, bx, by] = [p.v.x[p.r], p.v.y[p.r], q.v.x[q.r], q.v.y[q.r]]
    const far = Math.abs(ax - bx) > w / s - 30 || Math.abs(ay - by) > tall - 30
    pane(0, w, far ? bx : (ax + bx) / 2, (far ? by : (ay + by) / 2) - 6, people)
  }
  function overview(people: Person[]) {
    const { x, y, w: rw, h: rh } = map!
    const [g, w, h, d] = fit(canvas('map'), rh / rw)
    const s = w / rw
    const key = [w, h, place.room, ...picked].join()
    if (small?.key !== key) {
      const picture = document.createElement('canvas')
      picture.width = w
      picture.height = h
      const q = picture.getContext('2d')!
      q.fillStyle = colour.bg
      q.fillRect(0, 0, w, h)
      q.setTransform(s, 0, 0, s, -x * s, -y * s)
      under(q)
      walls(q, s, d)
      for (const one of people) path(q, one.v, one.same, one.ink, d / s)
      small = { key, picture }
    }
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.drawImage(small.picture, 0, 0)
    g.setTransform(s, 0, 0, s, -x * s, -y * s)
    g.strokeStyle = colour.ink
    g.lineWidth = (1.5 * d) / s
    for (const view of views) g.strokeRect(...view)
    const { v, r, ink } = people[people.length - 1]
    g.fillStyle = ink
    g.beginPath()
    g.arc(v.x[r], v.y[r], (3.5 * d) / s, 0, 7)
    g.fill()
  }
  /** How a route ends that does not get out of the room. */
  const ending = ({ over, timed, rows }: Route) =>
    over === 'died' ? t`死在第 ${timed[rows - 1]} 帧` : t`只到第 ${timed[rows - 1]} 帧，没走出这间房`
  /** Which frame this is, and how far ahead the second one is. */
  function words(rows: [number, number], two: boolean) {
    const box = $('lead')
    const people = routes!.flatMap((v, k) => (v ? [{ v, r: rows[k] }] : []))
    const frozen = people.some(({ v, r }) => r && v.timed[r] === v.timed[r - 1])
    box.textContent = t`进房第 ${Math.max(...people.map(({ v, r }) => v.timed[r]))} 帧${frozen ? t`，冻结中` : ''}`
    const add = (text: string, bold = false) => {
      const e = document.createElement(bold ? 'b' : 'span')
      e.textContent = t`，` + text
      box.append(e)
    }
    // One that does not get out of the room is ahead of nobody any more.
    const over = people.findIndex(({ v, r }) => v.over && r === v.rows - 1)
    if (over >= 0) {
      const how = ending(people[over].v)
      return add(!two ? how : over ? t`乙${how}` : t`甲${how}`, true)
    }
    if (!two) return
    const [a, b] = drawn()
    if (people.some(({ v, r }) => r === v.rows - 1)) {
      const lead = a.timer - b.timer
      return add(lead ? t`乙出房${lead > 0 ? t`早` : t`晚`} ${Math.abs(lead)} 帧` : t`两边计时相同`, true)
    }
    const lead = early[b.timed[rows[1]]]
    if (lead === null) add(t`两边走法不同`)
    else if (lead) add(t`乙已经${lead > 0 ? t`早` : t`晚`} ${Math.abs(lead)} 帧`, true)
    else add(t`到这里一样快`)
  }

  /* ---------- moving through the frames ---------- */
  /** Where the change of this page starts: a room with two changes opens at the right one. */
  const start = () =>
    B.id === 'new' && place.start ? Math.max(0, (books()[1].rows[place.start]?.start ?? 0) + LAG - 2) : 0
  const fork = () => {
    if (!both()) return 0
    const from = start()
    const i = near[1].indexOf(false, from)
    return stepOf(1, i < 0 ? from : i)
  }
  const seek = (step: number) => {
    now = Math.max(0, Math.min(end(), Math.round(step)))
    draw()
  }
  /** Where the keys begin to differ. Frames only the first one has count at the place they were. */
  function forks() {
    const rows: number[] = []
    m!.b.forEach((v, i) => {
      if (v < 0) rows.push(i + LAG)
    })
    let j = -1
    m!.a.forEach((v) => {
      if (v >= 0) j = v
      else rows.push(j + 1 + LAG)
    })
    rows.sort((x, y) => x - y)
    return rows
      .filter((r, i) => r >= start() - 2 && (!i || r - rows[i - 1] > 40))
      .map((row) => stepOf(1, row))
  }
  let before = 0
  let owed = 0
  function tick(time: number) {
    if (!playing) return
    owed += Math.min(100, time - before) * 0.06 * speed
    before = time
    if (owed >= 1) {
      const n = Math.floor(owed)
      owed -= n
      if (now + n >= end()) {
        stop()
        seek(end())
      } else seek(now + n)
    }
    if (playing) requestAnimationFrame(tick)
  }
  function stop() {
    playing = false
    $('play').textContent = t`播放`
  }
  function play() {
    if (playing) return stop()
    if (now >= end()) seek((forks()[0] ?? fork()) - 6)
    playing = true
    owed = 0
    before = performance.now()
    $('play').textContent = t`暂停`
    requestAnimationFrame(tick)
  }

  /* ---------- choosing ---------- */
  /** The overview of a tall room stands beside the picture. Any other lies below it, a narrow one next to the buttons. */
  function layout() {
    if (!routes || !map) return
    const k = map.h / map.w
    const small = canvas('map')
    const phone = innerWidth < 700
    // On a computer the readouts stand beside all this, which leaves room for a taller picture.
    const computer = innerWidth >= 1000
    const beside = k >= (computer ? 2 : 1.5)
    $('scr').classList.toggle('side', beside)
    if (beside) $('scr').append(small)
    else $('more').prepend(small)
    const full = Math.max(1, $(beside ? 'scr' : 'more').clientWidth)
    if (beside) {
      const tall = computer ? Math.min(480, full * 0.7) : ((full * 9) / 16) * 0.92
      const most = full * (computer ? 0.26 : 0.22)
      small.style.width = Math.max(phone ? 44 : 56, Math.min(most, tall / k)) + 'px'
      if (small.clientWidth * k > tall * 1.6) small.style.width = Math.max(30, (tall * 1.6) / k) + 'px'
      const wide = Math.max(1, canvas('stage').clientWidth)
      ratio = computer ? tall / wide : Math.min(0.85, Math.max(9 / 16, (small.clientWidth * k) / wide))
    } else {
      const wide = Math.min(full, (phone ? 170 : 240) / k)
      $('more').classList.toggle('beside', computer && wide < full * 0.5)
      small.style.width = wide + 'px'
      ratio = 9 / 16
    }
    if (beside) $('more').classList.remove('beside')
  }
  const find = (id: string) => place.versions.find((v) => v.id === id)
  /** Why there is no picture. */
  function missing() {
    if (o.fresh) return t`刚选的文件还没有路线，先只比按键。`
    if (routes) {
      const [none, shown] = A.route ? [B, A] : [A, B]
      return t`${none.short}${none.unreached ? t`没走到这间房` : t`还没导出路线`}，图里只有${shown.short}。按键照样能比。`
    }
    if (place.never || (solo && !find('official'))) return t`这间房没有路线，只能看按键。`
    return solo ? t`官方现在这一版的路线还没导出，先只看按键。` : t`选的这两版的路线还没导出，先只比按键。`
  }
  async function choose(quiet = false) {
    stop()
    const mine = ++turn
    el.setAttribute('aria-busy', 'true')
    // Until the new one is here, what is on the screen is not what is picked.
    const cp = $<HTMLButtonElement>('cp')
    cp.disabled = true
    const one = picked[0] === picked[1]
    if (!one) solo = false
    $<HTMLSelectElement>('pa').value = picked[0]
    $<HTMLSelectElement>('pb').value = picked[1]
    if (!quiet) o.onPick?.(picked[0], picked[1], place.room)
    const note = $('nort')
    const slow = setTimeout(() => {
      if (mine !== turn) return
      note.textContent = t`正在取这间房…`
      note.hidden = false
    }, 150)
    let got: [a: Side, b: Side, ground: RoomMap | null]
    try {
      const ways = picked.map((id) => find(id)!)
      const routed = ways.some((v) => v.route) && place.map
      got = await Promise.all([
        side(o.chapter, place.room, ways[0]),
        side(o.chapter, place.room, ways[1]),
        routed ? get<RoomMap>(`maps/${place.map}.json`) : null,
      ])
    } catch {
      clearTimeout(slow)
      if (mine !== turn) return
      note.innerHTML = `${t`这间房没取到。`}<button id="again">${t`再取一次`}</button>`
      note.hidden = false
      $('again').onclick = () => void choose(true)
      // Nothing of the one before stays: it would stand under the name of this one.
      routes = m = null
      for (const id of ['work', 'keys', 'what']) $(id).hidden = true
      el.setAttribute('aria-busy', 'false')
      return
    }
    clearTimeout(slow)
    if (mine !== turn) return
    small = null
    ;[A, B, map] = got
    veils = areas(map?.ents ?? [])
    routes = map && (A.route || B.route) ? [A.route, B.route] : null
    const [a, b] = books()
    // Where she dies on one of them, there is nothing to compare with after that.
    const ends = [A, B].map((v) => both() && !one && !!v.route!.over) as [boolean, boolean]
    const { rows, frames } = reach(a, b, ends)
    m = match(a.keys.slice(0, frames[0]), b.keys.slice(0, frames[1]))
    // With one route there is nothing to share, so all of it is in its own colour.
    near = both()
      ? [close(A.route!, B.route!), close(B.route!, A.route!)]
      : ([A, B].map((v) => Array<boolean>(v.route?.rows ?? 0).fill(false)) as typeof near)
    steps = moments(...(routes ?? [null, null]))
    early = both() && !one ? ahead(A.route!, B.route!) : []
    $('work').hidden = !routes
    $('work').classList.toggle('one', one)
    $('keys').hidden = false
    $('hs').hidden = $('jump').hidden = !both()
    $('strip').style.cursor = both() ? '' : 'default'
    note.hidden = both()
    if (!both()) note.textContent = missing()
    $('kz').hidden = !drawn().some((v) => Object.keys(v.on).length)
    $('pick').hidden = solo
    $('solo').hidden = !solo || !place.versions.some((v) => v.id[0] === 'y')
    for (const id of ['strip', 'cap']) $(id).hidden = one
    const official = find('official')
    const lead = both() && !one && start() ? early[B.route!.timed[start()]] : 0
    const what = [
      official?.date && !find('base') ? t`官方版在这间房从 ${dated(here(official.date)[0])} 起没变过。` : '',
      find('new')?.ours ? t`收录版是官方版加上这里收的改动。` : '',
      lead && lead > 0 ? t`到这一处时乙已经早 ${lead} 帧，是这间房前面那处省的。` : '',
      B.route?.over ? t`乙${ending(B.route)}。` : '',
    ].join('')
    $('what').textContent = what
    $('what').hidden = !what || solo
    $('na').textContent = one ? A.name : t`甲，${A.short}`
    $('nb').textContent = t`乙，${B.short}`
    $('two').classList.toggle('one', one)
    $('ta').setAttribute('aria-label', one ? t`按键` : t`甲的按键`)
    $('un').hidden = frames[0] === a.keys.length && frames[1] === b.keys.length
    list($('ta'), a, b, [m.a, m.b], rows, A.numbers, one)
    list($('tb'), b, a, [m.b, m.a], [rows[1], rows[0]], B.numbers, false)
    $('cps').textContent = ''
    $('hd').textContent = one ? t`这间房的按键` : t`按键差在哪`
    const room = roomName(place.room)
    cp.textContent = one ? t`复制整间 ${room} 的按键` : t`复制乙整间 ${room} 的按键`
    cp.disabled = false
    layout()
    // A little into it, unless they only part at the very end.
    const from = fork()
    if (routes) seek(from + 14 < end() ? from + 14 : from)
    else draw()
    el.setAttribute('aria-busy', 'false')
  }
  function enter(room: string | undefined, a?: string, b?: string, quiet = false) {
    place = places.find((p) => p.room === room) || firstOf(places)
    const has = (id?: string) => (id && find(id) ? id : null)
    if (quiet && !a && !find('new')) solo = true
    // The version it was made from, unless only today's can be drawn.
    const old = !o.today && find('new') && (find('base')?.route || !find('official')?.route)
    // A room that the official file has no longer: then the first there is.
    const some = has('official') || place.versions[0]?.id || 'official'
    picked = [has(a) || has(place.against) || (old && has('base')) || some, has(b) || has('new') || some]
    const routed = place.versions.filter((v) => v.route)
    const plain = place.versions.filter((v) => !v.route)
    const group = (label: string, ways: Way[]) => {
      const g = document.createElement('optgroup')
      g.label = label
      g.append(...ways.map((v) => new Option(v.name, v.id)))
      return ways.length ? [g] : []
    }
    for (const id of ['pa', 'pb'])
      $(id).replaceChildren(
        ...(routed.length
          ? [...group(t`能看路线`, routed), ...group(t`只有按键`, plain)]
          : plain.map((v) => new Option(v.name, v.id))),
      )
    for (const x of $('rms').children)
      x.setAttribute('aria-pressed', String((x as HTMLElement).dataset.v === place.room))
    void choose(quiet)
  }

  /* ---------- controls ---------- */
  readColours()
  if (places.length > 1) {
    $('rms').hidden = false
    $('rms').replaceChildren(
      ...places.map((p) => {
        const b = document.createElement('button')
        b.dataset.v = p.room
        b.textContent = roomName(p.room)
        return b
      }),
    )
    on($('rms'), 'click', (e) => {
      const b = (e.target as Element).closest('button')
      if (b) enter(b.dataset.v, ...picked)
    })
  }
  on($('solo').firstChild!, 'click', () => {
    solo = false
    picked[0] = place.versions.find((v) => v.id[0] === 'y')!.id
    void choose().then(() => $('pa').focus())
  })
  for (const [k, id] of ['pa', 'pb'].entries())
    on($(id), 'change', (e) => {
      picked[k] = (e.target as HTMLSelectElement).value
      void choose()
    })
  const step = (n: number) => {
    stop()
    seek(now + n)
  }
  on($('play'), 'click', play)
  on($('bk'), 'click', () => step(-1))
  on($('fw'), 'click', () => step(1))
  on($('jump'), 'click', () => {
    stop()
    const all = forks()
    seek(all.find((i) => i > now) ?? all[0] ?? fork())
  })
  /** The next jump or dash of either side, and round again after the last one. */
  const next = (kind: 'jumps' | 'dashes') => {
    stop()
    const all = routes!
      .flatMap((v, side) => (v ? v[kind].map((row) => stepOf(side, row)) : []))
      .sort((x, y) => x - y)
    if (all.length) seek(all.find((i) => i > now) ?? all[0])
  }
  on($('nj'), 'click', () => next('jumps'))
  on($('nd'), 'click', () => next('dashes'))
  const choice = (id: string, now: number, f: (v: number) => void) => {
    const buttons = [...$(id).children] as HTMLButtonElement[]
    const mark = (v: number) =>
      buttons.forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.v! === v)))
    mark(now)
    on($(id), 'click', (e) => {
      const b = (e.target as Element).closest('button')
      if (!b) return
      mark(+b.dataset.v!)
      f(+b.dataset.v!)
      draw()
    })
  }
  choice('spd', speed, (v) => (speed = v))
  choice('zm', zoom, (v) => {
    zoom = v
    $('k8').hidden = v < 8
  })
  const drag = (c: HTMLElement, f: (e: PointerEvent) => void) => {
    let down = false
    on(c, 'pointerdown', (e) => {
      if (!routes) return
      down = true
      c.setPointerCapture(e.pointerId)
      stop()
      f(e)
    })
    on(c, 'pointermove', (e) => {
      if (down) f(e)
    })
    for (const kind of ['pointerup', 'pointercancel'] as const) on(c, kind, () => (down = false))
  }
  drag($('map'), (e) => {
    const r = $('map').getBoundingClientRect()
    const k = map!.w / r.width
    const x = map!.x + (e.clientX - r.left) * k
    const y = map!.y + (e.clientY - r.top) * k
    const b = drawn().at(-1)!
    // In a wide room the way across says more about which moment is meant.
    const weight = map!.h > map!.w ? 1 : 0.3
    let best = Infinity
    let at = 0
    for (let i = 0; i < b.rows; i++) {
      const far = (b.x[i] - x) ** 2 + (b.y[i] - y) ** 2 * weight
      if (far < best) {
        best = far
        at = i
      }
    }
    seek(stepOf(routes![1] ? 1 : 0, at))
  })
  drag($('strip'), (e) => {
    if (!both()) return
    const r = $('strip').getBoundingClientRect()
    const n = Math.max(...books().map((b) => b.keys.length))
    const side = +(e.clientY > r.top + r.height / 2)
    seek(stepOf(side, Math.floor(((e.clientX - r.left) / r.width) * n) + LAG))
  })
  on(document, 'keydown', (e) => {
    const { tagName } = e.target as Element
    if (!routes || !visible || e.ctrlKey || e.metaKey || e.altKey) return
    if (/^(SELECT|INPUT|TEXTAREA|PRE)$/.test(tagName)) return
    if (e.key === ' ' && /^(BUTTON|A|SUMMARY)$/.test(tagName)) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
      step((e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1))
    else if (e.key === ' ') play()
    else return
    e.preventDefault()
  })
  on($('cp'), 'click', async () => {
    const { rows } = books()[1]
    const lines = rows.map((r) => pad(r.text)).join('\n')
    const label = place.room && `#lvl_${place.room.split('#')[0]}\n`
    const ok = await copy(`${label}${lines}\n`)
    $('cps').textContent = ok ? t`已复制 ${rows.length} 行` : t`浏览器没让复制，请手动选上面的文字`
  })
  const resized = new ResizeObserver(() => {
    layout()
    draw()
  })
  resized.observe(el)
  const seen = new IntersectionObserver((q) => (visible = q[q.length - 1].isIntersecting))
  seen.observe($('work'))
  on(matchMedia('(prefers-color-scheme:dark)'), 'change', () => {
    readColours()
    draw()
  })
  enter(o.room, o.a, o.b, true)
  return {
    destroy() {
      turn++
      stop()
      off.abort()
      resized.disconnect()
      seen.disconnect()
      m = null
    },
  }
}
