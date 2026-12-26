// Areas of a room that do something once the player is in them. Each kind is a light veil under everything else,
// so that walls, things and routes look the same with it and without it.
import type { Entity } from './api.js'
import { t } from './words.js'

/** Also the names of their colours. */
export const VEILS = ['camera', 'wind', 'spawn', 'story'] as const
type Veil = (typeof VEILS)[number]
type Box = [x: number, y: number, w: number, h: number]

const AREAS: Record<string, [Veil, name: string]> = {
  cameraoffsettrigger: ['camera', t`镜头`],
  cameratargettrigger: ['camera', t`镜头`],
  cameraadvancetargettrigger: ['camera', t`镜头`],
  lookoutblocker: ['camera', t`望远镜`],
  windtrigger: ['wind', t`风`],
  windattacktrigger: ['wind', t`雪球`],
  changerespawntrigger: ['spawn', t`重生点`],
  respawntargettrigger: ['spawn', t`重生点`],
  spawnfacingtrigger: ['spawn', t`重生点`],
  checkpointblockertrigger: ['spawn', t`存档点`],
  eventtrigger: ['story', t`剧情`],
  interacttrigger: ['story', t`剧情`],
  oshirotrigger: ['story', t`旅馆老板`],
  norefilltrigger: ['story', t`不补冲刺`],
  blockfield: ['story', t`草莓不落袋`],
  goldenberrycollecttrigger: ['story', t`金草莓落袋`],
}
/** What an area is, or undefined for light, music and other things that do not change how a room is played. */
export const areaOf = (type: string) => AREAS[type.toLowerCase()]

export type Areas = {
  veil: Veil
  /** All of one kind as one shape: where two lie on each other it is no darker. */
  all: Path2D
  /** Those that touch each other and are called the same get one name. */
  named: { name: string; boxes: Box[] }[]
}[]
const touch = ([x, y, w, h]: Box, [a, b, c, d]: Box) => x <= a + c && a <= x + w && y <= b + d && b <= y + h

export function areas(ents: Entity[]): Areas {
  const found = ents.flatMap((e) => {
    const is = areaOf(e.t)
    return is
      ? e.b.map(([w, h, x, y]) => ({ veil: is[0], name: is[1], box: [e.x + +x, e.y + +y, +w, +h] as Box }))
      : []
  })
  return VEILS.flatMap((veil) => {
    const mine = found.filter((f) => f.veil === veil)
    if (!mine.length) return []
    const all = new Path2D()
    for (const { box } of mine) all.rect(...box)
    const named: Areas[number]['named'] = []
    for (const { name, box } of mine) {
      const near = named.filter((n) => n.name === name && n.boxes.some((b) => touch(b, box)))
      for (const n of near) named.splice(named.indexOf(n), 1)
      named.push({ name, boxes: [...near.flatMap((n) => n.boxes), box] })
    }
    return [{ veil, all, named }]
  })
}
