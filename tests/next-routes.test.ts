// What a route brings into a room besides the player: things that come later, follow, change or fire.
import test from 'node:test'
import assert from 'node:assert/strict'
import { areaOf, areas } from '../next/areas.js'
import type { Entity, Piece } from '../next/api.js'
import { flat, frames, split } from '../next/core.js'
import { PANEL, bodyOf, unpack, type Cell, type Route } from '../next/route.js'
import { cut, mapOf, type RoomMap, type Track } from '../server/next-routes.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const text =
  '#Start\n  10,R\n\n#lvl_a\n  10,R\n  10,R,J\n\n#lvl_b\n  20,R\n  10,R,X\nChapterTime: 0:01.020(60)\n'
const room = (name: string, x: number, ents: RoomMap['ents']): RoomMap => ({
  ...{ name, x, y: 0, w: 320, h: 184 },
  solids: Array(23).fill('.'.repeat(40)),
  ents,
})
const berry = { t: 'Strawberry', id: 5, x: 40, y: 80, k: '收集', b: [['方', 14, 14, -7, -7]] }
const maps = new Map(
  [
    room('a', 0, [
      berry,
      {
        t: 'Seeker',
        id: 6,
        x: 90,
        y: 60,
        k: '伤害',
        b: [['方', 6, 6, -3, -3]],
        b2: [['伤', '方', 12, 8, -6, -2]],
      },
      { t: 'WindTrigger', id: 7, x: 16, y: 0, k: '区', b: [['方', 64, 184, 0, 0]] },
      { t: 'musicFadeTrigger', id: 8, x: 16, y: 0, k: '区', b: [['方', 64, 184, 0, 0]] },
      { t: 'Torch', id: 9, x: 16, y: 0, k: '触发', b: [['方', 8, 8, 0, 0]] },
      { t: 'Bonfire', id: 10, x: 16, y: 0, k: '触发', b: [] },
    ]),
    room('b', 320, [{ t: 'FireBall', id: 1, x: 400, y: 60, k: '伤害', b: [['圆', 6, 6, 0, 0]] }]),
  ].map((r) => [r.name, r]),
)
/** Rows 0 to 29 are in room a, the others in b. */
function route(mv: Track['mv']): Track {
  const n = 60
  const row = (c: string) => c.repeat(n)
  const zero = Array<number>(n).fill(0)
  const keys = Object.fromEntries([...'jcdmrlzaw'].map((k) => [k, row('0')]))
  return {
    格式: 'celeste-route/2',
    ...{ 章: '1A', sha256: '', n, 总计时: n, 计时种类: '章节计时', 没放的: 0, tas展开后行数: n },
    ...{ 段: [{ 行: [0, n - 1] }], 行号: [[0, 0]], 插入: [], 事件: [[29, 'room', 'b']] },
    ...{ 房间: [['a', 0, 29], ['b', 30, 59]] as Track['房间'] }, // prettier-ignore
    ...{
      t: row('1'),
      px: zero.map((_, i) => (i ? 8 : 16)),
      py: zero,
      sx: zero,
      sy: zero,
      vx: zero,
      vy: zero,
    },
    ...{ st: [[0, 'Normal']], d: row('1'), g: row('1'), f: row('1'), boxes: [], bx: [[0, 0]] },
    pn: { ...keys, jk: [] },
    mv,
  }
}
const pieces = (mv: Track['mv'], on = maps) => {
  const lines = flat(split(text), {}, '1A.tas')
  eq(frames(lines).length, 60)
  return cut(route(mv), lines, on).visits.map((v) => v.body as unknown as Piece)
}

test('the map has what touches the player, and areas that change how a room is played', () => {
  const map = mapOf(maps.get('a')!)
  eq(
    map.ents.map((e) => e.id),
    ['Strawberry#5', 'Seeker#6', 'WindTrigger#7'],
  )
  eq([map.ents[1].b, map.ents[1].b2], [[[6, 6, -3, -3]], [['伤', 12, 8, -6, -2]]])
})

test('a berry follows into the next room until it counts, and one that lies there still does not', () => {
  const [a, b] = pieces({
    a: {
      'Strawberry#5': { s: [[0, 40, 80, 1], [12, 44, 78, 1], [31, 330, 70, 1], [40, 400, 70, 1]], e: 55, 拿: [10, 45] }, // prettier-ignore
      'Torch#9': { s: [[0, 16, 0, 1]], e: 20 },
    },
  })
  eq([a.got, a.gone, a.own], [{ 'Strawberry#5': 10 }, {}, undefined])
  eq(a.mv['Strawberry#5'].slice(0, 2), [
    [0, 40, 80],
    [12, 44, 78],
  ])
  const id = 'Strawberry#5@a'
  eq([b.own!.map((e) => [e.id, e.k, e.b]), b.got], [[[id, '收集', [[14, 14, -7, -7]]]], { [id]: 0 }])
  // Rows count from the one on which the room begins. After 45 only the picture of its counting is left.
  eq([b.mv[id].map((m) => m[0]), b.gone[id]], [[0, 1, 10], 15])
  const [, none] = pieces({ a: { 'Strawberry#5': { s: [[0, 40, 80, 1]], e: 29 } } })
  eq(none.own, undefined)
})

test('Theo stays when he is carried into the next room, and then nobody else waits there', () => {
  const theo = (id: number, x: number): RoomMap['ents'][number] => ({
    ...{ t: 'TheoCrystal', id, x, y: 100, k: '触发' },
    b: [['方', 8, 10, -4, -10]],
    b2: [['抓', '方', 16, 22, -8, -16]],
  })
  const two = new Map([room('a', 0, [theo(3, 60)]), room('b', 320, [theo(3, 340)])].map((r) => [r.name, r]))
  const way: [number, number, number, number][] = [[0, 60, 100, 1], [10, 80, 90, 1], [30, 330, 90, 1], [50, 480, 90, 1]] // prettier-ignore
  const [a, b] = pieces({ a: { 'TheoCrystal#3': { s: way, e: 59 } } }, two)
  eq([a.own, a.gone, a.mv['TheoCrystal#3'].length], [undefined, {}, 2])
  const id = 'TheoCrystal#3@a'
  eq([b.own!.map((e) => [e.id, e.b2]), b.mv[id][0]], [[[id, [['抓', 16, 22, -8, -16]]]], [0, 330, 90]])
  eq(b.gone, { 'TheoCrystal#3': -1 })
  // Left behind in his room, he is not there in the next one, where another one waits.
  const [, alone] = pieces({ a: { 'TheoCrystal#3': { s: way.slice(0, 2), e: 28 } } }, two)
  eq([alone.own, alone.gone], [undefined, {}])
})

test('what the map does not have is in the room where it is, not where it was noted down', () => {
  const ball = { t: 'Snowball', k: '伤害', b: [['方', 12, 9, -5, -2]], b2: [['弹', '方', 16, 6, -6, -8]] }
  const [a, b] = pieces({
    a: {
      'Snowball~new1': { ...ball, s: [[20, 300, 50, 1], [21, 290, 50, 1]], e: 26 }, // prettier-ignore
      'Curtain~new2': {
        t: 'Curtain',
        k: '碰撞',
        b: [['方', 140, 12, -70, 33]],
        s: [[28, 500, 90, 1]],
        e: 59,
      },
      'ClutterBlock~new3': {
        t: 'ClutterBlock',
        k: '碰撞',
        b: [['方', 8, 8, 0, 0]],
        s: [[0, 100, 90, 1]],
        e: 59,
      },
    },
  })
  eq(
    a.own!.map((e) => [e.id, e.b2]),
    [['Snowball~new1', [['弹', 16, 6, -6, -8]]]],
  )
  // It is not there before the first row of its way, nor after the last.
  eq([a.mv['Snowball~new1'][0], a.gone['Snowball~new1']], [[20, 300, 50], 26])
  eq(
    b.own!.map((e) => e.id),
    ['Curtain~new2'],
  )
})

test('lasers, ice, fire and boxes that change begin with what was so when the room began', () => {
  const [a, b] = pieces({
    a: {
      'FinalBossBeam~new1': {
        ...{ t: 'FinalBossBeam', k: '伤害', b: [], s: [[25, 0, 0, 1]], e: 40 },
        线: [[25, 330, 50, 1, 0], [35, 330, 50, 1, 2]], // prettier-ignore
      },
    },
    b: {
      'FireBall#1': {
        s: [[30, 400, 60, 1]],
        e: 59,
        冰: [[30, 0], [50, 1]], // prettier-ignore
        bs: [[30, [['圆', 6, 6, 0, 0]]], [44, [['圆', 6, 6, 0, 2]]]], // prettier-ignore
      },
    },
  })
  eq(a.beam, { 'FinalBossBeam~new1': [[25, 330, 50, 1, 0]] })
  eq(b.beam!['FinalBossBeam~new1'], [
    [0, 330, 50, 1, 0],
    [5, 330, 50, 1, 2],
  ])
  eq([b.gone['FinalBossBeam~new1'], b.ice, b.fire], [10, { 'FireBall#1': [[0, 0], [20, 1]] }, undefined]) // prettier-ignore
  eq(b.bs!['FireBall#1'][1], [14, [['圆', 6, 6, 0, 2]]])
  assert.ok(!('own' in pieces({})[0]), 'nothing is said about what is not there')
})

test('keys that move somebody else: the route is theirs, and nothing of hers is said about them', () => {
  const seeker = { t: 'PlayerSeeker', id: 3, x: 200, y: 90, k: '触发', b: [['方', 10, 10, -5, -5]] }
  const lines = flat(split(text), {}, '1A.tas')
  const mirror = new Map([room('a', 0, [berry, seeker]), room('b', 320, [])].map((r) => [r.name, r]))
  const base = route({ a: { 'PlayerSeeker#3': { s: [[12, 200, 90, 1], [20, 210, 90, 1]], e: 40 } } }) // prettier-ignore
  const px = base.px.map((d, i) => (i === 12 ? 100 : d))
  const st: Track['st'] = [[0, 'Normal'], [12, 'Seeker'], [20, 'SeekerDash'], [26, 'Seeker'], [27, 'SeekerDash'], [36, 'Normal']] // prettier-ignore
  const pn = { ...base.pn, d: [...'0'.repeat(60)].map((c, i) => (i === 5 || i === 22 ? '9' : c)).join('') }
  const all = (last: number) => {
    const track: Track = { ...base, px, st, pn, who: [[12, last, 'PlayerSeeker']] }
    return cut(track, lines, mirror).visits.map((v) => v.body as unknown as Piece)
  }
  const [a, b] = all(35)
  eq([a.who, b.who], [[[12, 29, 'PlayerSeeker']], [[0, 5, 'PlayerSeeker']]])
  // Whoever the keys move is not drawn a second time as a thing.
  eq([a.gone, a.mv, a.own, b.own], [{ 'PlayerSeeker#3': -1 }, {}, undefined, undefined])
  // Where the next room begins with her again, she does not come from where the seeker was.
  const at = (p: Piece) => p.px[0]
  eq([b.x0[0], all(29)[1].x0[0]], [at(b) - 8, at(b)])
  assert.ok(!('who' in pieces({})[0]))

  const v = unpack(a, lines, [], [])
  eq([v.other[11], v.other[12], v.other[29]], ['', 'PlayerSeeker', 'PlayerSeeker'])
  eq(v.dashes, [5, 20, 27], 'her dash, and two of the seeker')
  const own = [8, 11, -4, -11, 8, 9, -4, -11]
  const boxed = { ...v, boxes: [own], bx: '0'.repeat(30) }
  eq([bodyOf(boxed, 11), bodyOf(boxed, 12)], [{ box: own, up: 5 }, { box: [10, 10, -5, -5, 10, 10, -5, -5], up: 0 }]) // prettier-ignore
  const full: Route = { ...v, pn: { ...v.pn, ...Object.fromEntries(['wl', 'wr', 'cd'].map((k) => [k, '1'.repeat(30)])), ...Object.fromEntries(['rv', 'lb', 's', 'mf', 'mv'].map((k): [string, [number, number][]] => [k, [[0, 1]]])) } } // prettier-ignore
  const said = (r: number) =>
    Object.fromEntries(
      PANEL.flatMap(([name, , cell]): [string, Cell][] => (cell ? [[name, cell(full, r)]] : [])),
    )
  const [hers, theirs, change] = [said(11), said(20), said(12)]
  eq([hers.CanDash, hers.Vel, hers.状态], ['能', '480.00, 0.00', 'StNormal 普通'])
  const left = Object.keys(theirs).filter((name) => theirs[name])
  eq(left, ['按键', 'Pos', 'Speed', 'Vel', '状态', '计时'])
  eq([theirs.状态, theirs.Vel, change.Vel], ['StSeekerDash 冲刺', '480.00, 0.00', ''])
})

test('areas of one kind are one shape, and those that touch have one name', () => {
  /** Notes down what is drawn. */
  class Path {
    boxes: number[][] = []
    rect = (...box: number[]) => void this.boxes.push(box)
  }
  Object.assign(globalThis, { Path2D: Path })
  const at = (t: string, x: number, y: number, w: number, h: number): Entity => ({
    ...{ t, id: t + x, x, y, k: '区' },
    b: [[w, h, 0, 0]],
  })
  const [camera, wind, ...others] = areas([
    at('CameraTargetTrigger', 0, 0, 16, 16),
    at('CameraOffsetTrigger', 8, 8, 16, 16),
    at('cameraOffsetTrigger', 100, 0, 8, 8),
    at('WindTrigger', 0, 0, 8, 8),
    at('WindAttackTrigger', 8, 0, 8, 8),
    at('Spikes', 0, 0, 8, 8),
  ])
  eq(others, [])
  eq([camera.veil, camera.named.map((n) => n.boxes.length)], ['camera', [2, 1]])
  // Filled at once, so where two lie on each other it is no darker.
  eq((camera.all as unknown as Path).boxes, [
    [0, 0, 16, 16],
    [8, 8, 16, 16],
    [100, 0, 8, 8],
  ])
  eq([wind.veil, wind.named.map((n) => n.name)], ['wind', ['风', '雪球']])
  eq([areaOf('lightFadeTrigger'), areaOf('NoRefillTrigger')], [undefined, ['story', '不补冲刺']])
})
