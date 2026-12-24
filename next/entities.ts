// Things in a room, drawn as simple shapes on top of their boxes, so that a box never hides them.
import type { Entity } from './api.js'

const flat = (e: Entity) => (e.b[0][0] === '圆' ? [0, 0, 0, 0] : (e.b[0] as number[]))
type Draw = (
  g: CanvasRenderingContext2D,
  at: { e: Entity; x: number; y: number; w: number; h: number; bx: number; by: number; ice: boolean },
) => void

const ring = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.moveTo(x + r, y)
  g.arc(x, y, r, 0, 7)
}
const star = (g: CanvasRenderingContext2D, x: number, y: number, inner: number, outer: number, n: number) => {
  for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n + 0.2
    const r = i % 2 ? inner : outer
    g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r)
  }
  g.closePath()
}
const frame: Draw = (g, { bx, by, w, h }) => g.strokeRect(bx + 1.5, by + 1.5, w - 3, h - 3)
const spikes: Draw = (g, { e, x, y, w, h }) => {
  if (!e.d) return
  const along = e.d === 'Up' || e.d === 'Down'
  const k = e.d === 'Up' || e.d === 'Left' ? -6 : 6
  g.beginPath()
  for (let i = 0; i < (along ? w : h); i += 4)
    if (along) {
      g.moveTo(x + i + 0.3, y)
      g.lineTo(x + i + 2, y + k)
      g.lineTo(x + i + 3.7, y)
    } else {
      g.moveTo(x, y + i + 0.3)
      g.lineTo(x + k, y + i + 2)
      g.lineTo(x, y + i + 3.7)
    }
  g.fill()
}
const spring: Draw = (g, { e, x, y }) => {
  const side = e.d === 'WallRight' ? -1 : 1
  const at = (a: number, b: number) =>
    (e.d === 'Floor' ? [x + a, y - b] : [x + side * b, y + a]) as [number, number]
  const bar = (b: number, n: number) => {
    const [p, q] = at(-8, b)
    const [r, s] = at(8, b + n)
    g.fillRect(Math.min(p, r), Math.min(q, s), Math.abs(r - p), Math.abs(s - q))
  }
  bar(0, 1.4)
  bar(4.4, 1.6)
  g.beginPath()
  for (let i = 0; i <= 6; i++) g[i ? 'lineTo' : 'moveTo'](...at(-6 + i * 2, i % 2 ? 4.4 : 1.4))
  g.stroke()
}
const platform: Draw = (g, { bx, by, w }) => {
  g.fillRect(bx, by, w, 2)
  for (const i of [2, w - 4]) g.fillRect(bx + i, by + 2, 2, 2.5)
}
const crystal: Draw = (g, { x, y }) => {
  g.beginPath()
  star(g, x, y, 4.2, 8.2, 8)
  g.stroke()
}
const dust: Draw = (g, { x, y }) => {
  g.beginPath()
  ring(g, x, y, 5)
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    g.moveTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5)
    g.lineTo(x + Math.cos(a + 0.25) * 8.4, y + Math.sin(a + 0.25) * 8.4)
  }
  g.stroke()
}
/** An arrow head pointing up, for things that throw or carry you up. */
const up = (g: CanvasRenderingContext2D, x: number, y: number, r: number) => {
  g.moveTo(x - r, y + r)
  g.lineTo(x, y)
  g.lineTo(x + r, y + r)
}

/** A shape that is easy to see and still shows what is behind it. */
const solid = (g: CanvasRenderingContext2D) => {
  const before = g.globalAlpha
  g.globalAlpha = before * 0.35
  g.fill()
  g.globalAlpha = before
  g.stroke()
}
/** A row of flames, or of icicles, along the upper edge of a box. `tall` below zero hangs down from there. */
const teeth = (g: CanvasRenderingContext2D, x: number, y: number, w: number, tall: number, wide = 8) => {
  for (let i = 0; i + wide <= w + 0.1; i += wide) {
    g.moveTo(x + i, y)
    g.quadraticCurveTo(x + i + wide * 0.2, y - tall * 0.7, x + i + wide / 2, y - tall)
    g.quadraticCurveTo(x + i + wide * 0.8, y - tall * 0.7, x + i + wide, y)
  }
}
const waves = (g: CanvasRenderingContext2D, x: number, y: number, w: number) => {
  for (let i = 0; i <= w; i += 4) g[i ? 'lineTo' : 'moveTo'](x + i, y + Math.sin(i * 0.4) * 1.6)
}
/** The sign of what cannot be seen in the game. */
const unseen: Draw = (g, { bx, by, w, h }) => {
  g.save()
  g.globalAlpha *= 0.6
  g.setLineDash([1, 2])
  g.strokeRect(bx + 1.5, by + 1.5, w - 3, h - 3)
  g.restore()
}
const lava: Draw = (g, { e, x, y }) => {
  g.beginPath()
  for (const b of e.b) {
    const [w, h, ox, oy] = b as number[]
    // The one that comes from above has its surface below.
    waves(g, x + ox, y + oy + (oy < 0 ? h - 3 : 3), w)
  }
  g.stroke()
}
const blade: Draw = (g, { x, y }) => {
  g.beginPath()
  star(g, x, y, 3.5, 8, 6)
  ring(g, x, y, 1.5)
  g.stroke()
}

const DRAW: Record<string, Draw> = {
  Spikes: spikes,
  TriggerSpikes: spikes,
  Spring: spring,
  JumpthruPlatform: platform,
  MovingPlatform: platform,
  SinkingPlatform: platform,
  FallingBlock: frame,
  CassetteBlock: frame,
  SwitchGate: frame,
  TempleGate: frame,
  DashBlock: frame,
  ExitBlock: frame,
  LockBlock: frame,
  DashSwitch: frame,
  FinalBossMovingBlock: frame,
  ClutterBlockBase: frame,
  Cloud(g, { bx, by, w }) {
    g.beginPath()
    g.moveTo(bx, by + 5)
    for (let i = 0; i < 3; i++) g.arc(bx + (w * (i + 0.5)) / 3, by + 4, w / 6, Math.PI, 0)
    g.closePath()
    g.globalAlpha = 0.55
    g.fill()
    g.globalAlpha = 1
  },
  Refill(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y - 5)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 5)
    g.lineTo(x - 5, y)
    g.closePath()
    g.fill()
  },
  Booster(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 9)
    ring(g, x, y, 6)
    g.stroke()
  },
  Bumper(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 8)
    ring(g, x, y, 3)
    g.stroke()
  },
  BadelineBoost(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 8)
    g.moveTo(x, y - 5)
    g.lineTo(x + 4.5, y + 3)
    g.lineTo(x - 4.5, y + 3)
    g.closePath()
    g.stroke()
  },
  FinalBoss(g, { x, y }) {
    g.beginPath()
    ring(g, x, y - 6, 10)
    g.moveTo(x - 4, y - 8)
    g.lineTo(x - 1, y - 7)
    g.moveTo(x + 4, y - 8)
    g.lineTo(x + 1, y - 7)
    g.stroke()
  },
  BadelineOldsite(g, { x, y }) {
    g.beginPath()
    ring(g, x, y - 9, 3.5)
    g.moveTo(x - 2.5, y)
    g.lineTo(x, y - 5.5)
    g.lineTo(x + 2.5, y)
    g.stroke()
  },
  Seeker(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 6)
    ring(g, x, y, 2)
    g.stroke()
  },
  TouchSwitch(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 5)
    ring(g, x, y, 2)
    g.stroke()
  },
  CoreModeToggle(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y - 7)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 7)
    g.lineTo(x - 5, y)
    g.closePath()
    g.stroke()
    g.beginPath()
    g.moveTo(x, y - 7)
    g.lineTo(x + 5, y)
    g.lineTo(x, y + 7)
    g.fill()
  },
  FireBall(g, { x, y, ice }) {
    g.beginPath()
    if (ice)
      for (let i = 0; i < 3; i++) {
        const [a, b] = [Math.cos((i * Math.PI) / 3) * 6, Math.sin((i * Math.PI) / 3) * 6]
        g.moveTo(x - a, y - b)
        g.lineTo(x + a, y + b)
      }
    else star(g, x, y, 4.5, 7, 6)
    g.stroke()
  },
  AngryOshiro(g, { x, y }) {
    const [a, b] = [x + 3, y + 4]
    g.beginPath()
    // Brows, eyes, and the mouth.
    g.moveTo(a - 9, b - 7)
    g.lineTo(a - 2, b - 3)
    g.moveTo(a + 9, b - 7)
    g.lineTo(a + 2, b - 3)
    g.stroke()
    g.beginPath()
    ring(g, a - 5, b - 1, 1.6)
    ring(g, a + 5, b - 1, 1.6)
    g.ellipse(a, b + 6.5, 5.5, 3.6, 0, 0, 7)
    g.fill()
  },
  Snowball(g, { x, y }) {
    g.beginPath()
    ring(g, x + 1, y + 1.5, 6.5)
    g.moveTo(x + 11, y - 2)
    g.lineTo(x + 17, y - 2)
    g.moveTo(x + 10, y + 4)
    g.lineTo(x + 15, y + 4)
    g.stroke()
  },
  FinalBossShot(g, { x, y }) {
    g.beginPath()
    star(g, x, y, 1.6, 4.4, 4)
    g.fill()
  },
  Lightning(g, { bx, by, w, h }) {
    g.beginPath()
    // Bolts along the longer side, one for every few tiles.
    const along = w >= h
    const [long, short] = along ? [w, h] : [h, w]
    const at = (a: number, b: number) => (along ? [bx + a, by + b] : [bx + b, by + a]) as [number, number]
    const n = Math.max(2, Math.round(long / 6))
    for (let i = 0; i <= n; i++)
      g[i ? 'lineTo' : 'moveTo'](...at((long * i) / n, short * (i % 2 ? 0.72 : 0.28)))
    g.stroke()
  },
  FireBarrier(g, { bx, by, w, h }) {
    g.beginPath()
    teeth(g, bx, by + h, w, Math.min(h, 9))
    g.stroke()
  },
  IceBlock(g, { bx, by, w, h }) {
    g.beginPath()
    for (let i = 4; i < w + h - 4; i += 10) {
      g.moveTo(bx + Math.min(w, i), by + Math.max(0, i - w))
      g.lineTo(bx + Math.max(0, i - h), by + Math.min(h, i))
    }
    g.stroke()
  },
  RisingLava: lava,
  SandwichLava: lava,
  Killbox(g, { bx, by, w }) {
    g.beginPath()
    for (let i = 8; i < w; i += 16) {
      g.moveTo(bx + i - 3, by + 3)
      g.lineTo(bx + i + 3, by + 9)
      g.moveTo(bx + i + 3, by + 3)
      g.lineTo(bx + i - 3, by + 9)
    }
    g.stroke()
  },
  Puffer(g, { x, y }) {
    g.beginPath()
    star(g, x, y, 5.2, 7.6, 10)
    g.stroke()
    g.beginPath()
    ring(g, x - 2.2, y - 1, 0.9)
    ring(g, x + 2.2, y - 1, 0.9)
    g.fill()
  },
  InvisibleBarrier: unseen,
  Curtain: unseen,
  FloatySpaceBlock(g, { bx, by, w, h }) {
    g.beginPath()
    // It gives way a little under whoever stands on it.
    for (const [x, y] of w > h
      ? [
          [bx + 8, by + h / 2],
          [bx + w - 8, by + h / 2],
        ]
      : [[bx + w / 2, by + h / 2]]) {
      up(g, x, y - 3, 2.5)
      g.moveTo(x - 2.5, y + 1)
      g.lineTo(x, y + 3.5)
      g.lineTo(x + 2.5, y + 1)
    }
    g.stroke()
  },
  TempleCrackedBlock(g, { bx, by, w, h }) {
    g.beginPath()
    g.moveTo(bx + w * 0.42, by)
    g.lineTo(bx + w * 0.55, by + h * 0.3)
    g.lineTo(bx + w * 0.38, by + h * 0.55)
    g.lineTo(bx + w * 0.6, by + h)
    g.moveTo(bx + w * 0.55, by + h * 0.3)
    g.lineTo(bx + w, by + h * 0.42)
    g.moveTo(bx + w * 0.38, by + h * 0.55)
    g.lineTo(bx, by + h * 0.7)
    g.stroke()
  },
  StarJumpBlock(g, { bx, by, w, h }) {
    g.beginPath()
    star(g, bx + w / 2, by + h / 2, 2, 5, 5)
    g.stroke()
  },
  ClutterDoor(g, { bx, by, w, h }) {
    g.strokeRect(bx + 2, by + 2, w - 4, h - 4)
    g.beginPath()
    for (const i of [1, 2]) {
      g.moveTo(bx + (w * i) / 3, by + 2)
      g.lineTo(bx + (w * i) / 3, by + h - 2)
    }
    g.stroke()
  },
  MrOshiroDoor(g, { bx, by, w, h }) {
    g.strokeRect(bx + 2.5, by + 2.5, w - 5, h - 5)
    g.beginPath()
    ring(g, bx + w - 8, by + h / 2, 1.8)
    g.fill()
  },
  ClutterSwitch(g, { bx, by, w, h }) {
    g.fillRect(bx + 4, by + 1, w - 8, 3)
    g.strokeRect(bx + 2, by + 5, w - 4, h - 7)
  },
  Gondola: platform,
  ResortRoofEnding: platform,
  TheoCrystalPedestal(g, { bx, by, w, h }) {
    g.strokeRect(bx + 2, by + 2, w - 4, 4)
    g.strokeRect(bx + 7, by + 6, w - 14, h - 6)
  },
  TempleMirrorPortal(g, { x, y }) {
    g.beginPath()
    g.ellipse(x, y, 26, 28, 0, 0, 7)
    g.moveTo(x + 21, y)
    g.ellipse(x, y, 21, 23, 0, 0, 7)
    g.stroke()
  },
  TempleBigEyeball(g, { x, y }) {
    g.beginPath()
    ring(g, x, y, 22)
    ring(g, x, y, 9)
    g.stroke()
    g.beginPath()
    ring(g, x, y, 4)
    g.fill()
  },
  TempleBigEyeballShockwave(g, { bx, by, h }) {
    g.beginPath()
    for (const i of [8, 20, 32]) {
      g.moveTo(bx + i + 6, by + 12)
      g.quadraticCurveTo(bx + i - 6, by + h / 2, bx + i + 6, by + h - 12)
    }
    g.stroke()
  },
  Strawberry(g, { x, y }) {
    g.beginPath()
    g.moveTo(x - 5, y - 2.5)
    g.quadraticCurveTo(x - 5, y + 3, x, y + 6.5)
    g.quadraticCurveTo(x + 5, y + 3, x + 5, y - 2.5)
    g.quadraticCurveTo(x, y - 5.5, x - 5, y - 2.5)
    solid(g)
    g.beginPath()
    for (const [a, b] of [
      [-2.2, -0.5],
      [2.2, -0.5],
      [0, 2.5],
    ])
      ring(g, x + a, y + b, 0.7)
    g.fill()
    g.beginPath()
    g.moveTo(x - 3.5, y - 6.5)
    g.lineTo(x, y - 4)
    g.lineTo(x + 3.5, y - 6.5)
    g.moveTo(x, y - 4)
    g.lineTo(x, y - 8)
    g.stroke()
  },
  StrawberrySeed(g, { x, y }) {
    g.beginPath()
    g.ellipse(x, y, 2, 3.4, 0, 0, 7)
    g.fill()
  },
  HeartGem(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y + 6)
    g.bezierCurveTo(x - 10, y - 1, x - 6, y - 8, x, y - 3)
    g.bezierCurveTo(x + 6, y - 8, x + 10, y - 1, x, y + 6)
    solid(g)
  },
  Cassette(g, { x, y }) {
    g.strokeRect(x - 7, y - 4.5, 14, 9)
    g.beginPath()
    ring(g, x - 3, y - 0.5, 1.6)
    ring(g, x + 3, y - 0.5, 1.6)
    g.moveTo(x - 4, y + 4.5)
    g.lineTo(x - 3, y + 2.6)
    g.lineTo(x + 3, y + 2.6)
    g.lineTo(x + 4, y + 4.5)
    g.stroke()
  },
  Key(g, { x, y }) {
    g.beginPath()
    ring(g, x, y - 3.5, 3)
    g.moveTo(x, y - 0.5)
    g.lineTo(x, y + 7)
    g.moveTo(x, y + 3.5)
    g.lineTo(x + 2.8, y + 3.5)
    g.moveTo(x, y + 6.5)
    g.lineTo(x + 2.8, y + 6.5)
    g.stroke()
  },
  SummitGem(g, { x, y }) {
    g.beginPath()
    g.moveTo(x - 5, y - 2)
    g.lineTo(x - 2.5, y - 5)
    g.lineTo(x + 2.5, y - 5)
    g.lineTo(x + 5, y - 2)
    g.lineTo(x, y + 5.5)
    g.closePath()
    g.moveTo(x - 5, y - 2)
    g.lineTo(x + 5, y - 2)
    g.stroke()
  },
  TheoCrystal(g, { x, y }) {
    g.beginPath()
    g.moveTo(x, y - 20)
    g.lineTo(x + 7, y - 15)
    g.lineTo(x + 7, y - 4)
    g.lineTo(x, y)
    g.lineTo(x - 7, y - 4)
    g.lineTo(x - 7, y - 15)
    g.closePath()
    g.stroke()
    g.beginPath()
    ring(g, x, y - 12, 2.2)
    g.moveTo(x - 3, y - 5)
    g.quadraticCurveTo(x, y - 11, x + 3, y - 5)
    g.stroke()
  },
  Glider(g, { x, y }) {
    g.beginPath()
    g.moveTo(x - 9, y - 9)
    g.quadraticCurveTo(x, y - 24, x + 9, y - 9)
    g.closePath()
    for (const i of [-5, 0, 5]) {
      g.moveTo(x + i, y - 9)
      g.quadraticCurveTo(x + i + 2, y - 6, x + i, y - 3)
    }
    g.stroke()
  },
  LightningBreakerBox(g, { bx, by, w, h }) {
    g.strokeRect(bx + 2, by + 2, w - 4, h - 4)
    g.beginPath()
    g.moveTo(bx + w / 2 + 3, by + 6)
    g.lineTo(bx + w / 2 - 3, by + h / 2 + 1)
    g.lineTo(bx + w / 2 + 3, by + h / 2 - 1)
    g.lineTo(bx + w / 2 - 3, by + h - 6)
    g.stroke()
  },
  BladeTrackSpinner: blade,
  BladeRotateSpinner: blade,
  WallBooster(g, { bx, by, w, h }) {
    g.beginPath()
    for (let i = 3; i < h - 3; i += 8) up(g, bx + w / 2, by + i, 2.5)
    g.stroke()
  },
  BounceBlock(g, { bx, by, w, h }) {
    g.strokeRect(bx + 3, by + 3, w - 6, h - 6)
    g.beginPath()
    up(g, bx + w / 2, by + h / 2 - 2, 4)
    g.stroke()
  },
  CrushBlock(g, { bx, by, w, h }) {
    g.strokeRect(bx + 1.5, by + 1.5, w - 3, h - 3)
    g.fillRect(bx + w / 2 - 6, by + h / 2 - 3, 3, 3)
    g.fillRect(bx + w / 2 + 3, by + h / 2 - 3, 3, 3)
    g.fillRect(bx + w / 2 - 5, by + h / 2 + 3, 10, 1.5)
  },
  ZipMover(g, { bx, by, w, h }) {
    g.beginPath()
    g.arc(bx + w / 2, by + h / 2, 3.5, 0, 7)
    g.stroke()
    g.strokeRect(bx + 2.5, by + 2.5, w - 5, h - 5)
  },
  SwapBlock(g, { bx, by, w, h }) {
    g.fillRect(bx + w / 2 - 2, by + h / 2 - 2, 4, 4)
    g.strokeRect(bx + 2.5, by + 2.5, w - 5, h - 5)
  },
  MoveBlock(g, { bx, by, w, h }) {
    const x = bx + w / 2
    const y = by + h / 2
    g.beginPath()
    g.moveTo(x - 4, y - 4)
    g.lineTo(x + 4, y)
    g.lineTo(x - 4, y + 4)
    g.fill()
  },
  DreamBlock(g, { bx, by, w, h }) {
    for (let i = 0; i < (w * h) / 60; i++)
      g.fillRect(bx + 2 + ((i * 37) % (w - 4)), by + 2 + ((i * 53) % (h - 4)), 1, 1)
  },
  SeekerBarrier(g, { bx, by, w, h }) {
    for (let i = 0; i < (w * h) / 40; i++)
      g.fillRect(bx + 1 + ((i * 29) % (w - 2)), by + 1 + ((i * 41) % (h - 2)), 1, 1)
  },
  CrumblePlatform(g, { bx, by, w, h }) {
    for (let i = 8; i < w; i += 8) g.fillRect(bx + i - 0.3, by, 0.6, h)
  },
  Water(g, { bx, by, w }) {
    g.beginPath()
    for (let i = 0; i <= w; i += 2) g[i ? 'lineTo' : 'moveTo'](bx + i, by + 1.5 + Math.sin(i * 0.8))
    g.stroke()
  },
  FlyFeather(g, { x, y }) {
    g.beginPath()
    g.ellipse(x, y, 3, 7, 0.6, 0, 7)
    g.moveTo(x - 4, y + 6)
    g.lineTo(x + 4, y - 6)
    g.stroke()
  },
}

/** Draws a thing at a place. The caller has set the colours and the line width. */
export function entity(g: CanvasRenderingContext2D, e: Entity, x: number, y: number, ice = false) {
  const draw =
    DRAW[e.t] ?? (e.t.startsWith('CrystalStatic') ? crystal : e.t.startsWith('Dust') ? dust : undefined)
  const [w, h, ox, oy] = flat(e)
  draw?.(g, { e, x, y, w, h, bx: x + ox, by: y + oy, ice })
}
