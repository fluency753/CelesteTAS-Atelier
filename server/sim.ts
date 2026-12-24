// Plays a .tas file on a simulator of the game and says whether it does what it claims: from the start of the
// chapter to its end, alive, in the time that is written in it. The simulator is a program of its own that
// is neither in this repository nor on the site: this runs on the computer that has it. What it prints stays
// in here. Only a Verdict leaves.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { times, type Kind, type Reads } from '../next/core.js'
import { Unreadable, flatten, frames, inputs, type Source } from './sim-input.js'

/** One part of a chapter, as the official version plays it. Most chapters are one part. Where the simulator
 *  cannot follow, in a scene or on the way back from the map, the next part starts behind that. */
export type Part = {
  /** The state it starts from: a file that lies beside the program. */
  start: string
  /** The official keys since the end of the part before, or since the start of the file. Nobody can replay
   *  these, so another file has to have the same. */
  between: string[]
  /** Frames on the clock. */
  frames: number
  /** How it ends, in the words of the simulator. */
  end: string
  /** How often the level is left and entered again. */
  leaves: number
  /** The clock of the level at its start, when it goes on in the level of the part before. Spikes and
   *  the like follow that clock, so a file that came earlier meets them in another phase. */
  goesOn?: Clock
  /** And at its end, when the part after it goes on in the same level. */
  endsAt?: number
}
type Clock = { TimeActive: number; RawTimeActive: number }
/** What a file of a chapter is held against. Made with the same simulator (`refer`). */
export type Reference = { commit: string; kind: Kind; frames: number; parts: Part[] }
export type File = { lines: string[]; reads: Reads }

export type Verdict =
  /** `frames`: what the clock says in the end, the same as in the file. */
  | { is: 'good'; frames: number }
  /** In which room, and how many frames after it was entered. */
  | { is: 'dead'; room: string; frame: number }
  /** The file says one time, the simulator another. */
  | { is: 'off'; written: number; frames: number }
  /** All keys are pressed and the chapter is not over. */
  | { is: 'unfinished'; room: string }
  /** Nobody can tell. That says nothing against the file. `room`: where keys were changed that cannot be
   *  replayed. */
  | { is: 'unsure'; why: Unsure; room?: string }
export type Unsure =
  'no_reference' | 'unreadable' | 'between' | 'unsupported' | 'leaves' | 'too_slow' | 'too_much' | 'broken'

/** How long all of it may take, and how much one answer may hold. */
export const CAPS = { ms: 45_000, bytes: 4_000_000 }
const TICKS = 170_000

/* ---------- the program ---------- */
class Trouble extends Error {
  constructor(public why: 'too_slow' | 'too_much' | 'broken') {
    super(why)
  }
}
/** What to run, the folder with the maps, and the one it is run in. */
export type Program = { command: string[]; maps: string; home: string; env?: NodeJS.ProcessEnv }
type Answer = {
  ok: boolean
  stop: string
  detail?: string | null
  room?: string | null
  count: number
  time: number
  events: [frame: number, what: string, detail?: string | null][]
  clock?: Clock
}
/** Asked one thing after the other, a line each way. It knows nothing of what this server knows. */
export class Simulator {
  private child: ChildProcessWithoutNullStreams
  private heard = ''
  private waiting?: { done: (line: string) => void; failed: (e: Error) => void }
  private over?: Trouble
  private timer: NodeJS.Timeout
  /** Shared libraries it could not find, by the message of the system that loads it. */
  missing: string[] = []
  constructor(
    { command, maps, home, env }: Program,
    private caps = CAPS,
  ) {
    const [file, ...args] = command
    this.child = spawn(file, [...args, 'serve'], {
      cwd: home,
      // Not the environment of the server: that has the way into the database.
      env: {
        HOME: home,
        TMPDIR: home,
        CELESTE_SIM_MAPS: maps,
        DOTNET_BUNDLE_EXTRACT_BASE_DIR: home,
        DOTNET_EnableDiagnostics: '0',
        DOTNET_gcServer: '0',
        SIM_PREFIX_CACHE: '0',
        ...env,
      },
      stdio: 'pipe',
      windowsHide: true,
    })
    this.timer = setTimeout(() => this.fail('too_slow'), caps.ms)
    this.child.stdout.setEncoding('utf8')
    this.child.stdout.on('data', (text: string) => {
      this.heard += text
      if (this.heard.length > this.caps.bytes) return this.fail('too_much')
      const at = this.heard.indexOf('\n')
      if (at < 0) return
      const line = this.heard.slice(0, at)
      this.heard = this.heard.slice(at + 1)
      const { waiting } = this
      this.waiting = undefined
      waiting?.done(line)
    })
    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', (text: string) => {
      const [, name] = /shared librar[^:]*: (lib[\w.+-]{1,60}):/.exec(text) ?? []
      if (name && this.missing.length < 9) this.missing.push(name)
    })
    this.child.stdin.on('error', () => this.fail('broken'))
    this.child.on('error', () => this.fail('broken'))
    this.child.on('close', () => this.fail('broken'))
  }
  get pid() {
    return this.child.pid
  }
  private fail(why: Trouble['why']) {
    this.over ??= new Trouble(why)
    clearTimeout(this.timer)
    this.child.kill('SIGKILL')
    this.waiting?.failed(this.over)
    this.waiting = undefined
  }
  async ask<T>(question: unknown): Promise<T & { ok: boolean }> {
    if (this.over) throw this.over
    const line = await new Promise<string>((done, failed) => {
      this.waiting = { done, failed }
      this.child.stdin.write(JSON.stringify(question) + '\n')
    })
    try {
      return JSON.parse(line)
    } catch {
      throw new Trouble('broken')
    }
  }
  /** Plays keys from a state to where they or the simulator end. */
  async play(state: string, keys: string[], clock?: Clock) {
    const { ok, info } = await this.ask<{ info: { room: string; frame: number } }>({ state })
    if (!ok) throw new Trouble('broken')
    const answer = await this.ask<Answer>({
      inputs: keys,
      stop_on_death: false,
      stop_on_room: false,
      stop_on_cutscene: false,
      rows: 'last',
      time: true,
      clock: true,
      ...(clock && { set_clock: clock }),
    })
    if (!answer.ok) throw new Trouble('broken')
    return { ...answer, from: info }
  }
  close() {
    this.over ??= new Trouble('broken')
    clearTimeout(this.timer)
    this.child.kill('SIGKILL')
  }
}

/* ---------- a chapter ---------- */
/** The keys of some frames, whatever order they are written in. */
function pressed(s: Source, from: number, to: number) {
  const out: string[] = []
  let last = ''
  let n = 0
  for (let i = from; i <= to; i++) {
    const h = s.frames[i]
    const keys = i < to && h ? [...h.keys].sort().join('') + (h.stick ? ' ' + h.stick : '') : undefined
    const leaves = i > from && s.leaves.includes(i)
    if (n && (keys !== last || leaves)) {
      out.push(last ? `${n} ${last}` : `${n}`)
      n = 0
    }
    if (leaves) out.push('!')
    if (keys === undefined) break
    last = keys
    n++
  }
  return out
}
const lengthOf = (keys: string[]) => keys.reduce((sum, k) => sum + (parseInt(k) || 0), 0)
const endOf = (a: Answer) => [a.stop, a.detail ?? '', a.room ?? ''].join(' ')
const onClock = (a: Answer, s: Source, at: number) =>
  // The simulator needs a frame more than the game in some menus, and the clock runs there.
  Math.round(a.time / TICKS) - s.added.filter((i) => i >= at && i < at + a.count).length
/** The room a flat line is in. */
const roomAt = (flat: string[], line: number) =>
  flat
    .slice(0, line)
    .findLast((l) => /^\s*#\s*lvl_/i.test(l))
    ?.replace(/^\s*#\s*lvl_/i, '')
    .trim()
/** Plays the file part by part. A part that does not end like the official one is the last. */
export async function judge(sim: Simulator, ref: Reference, file: File): Promise<Verdict> {
  try {
    const flat = flatten(file.lines, file.reads)
    const s = frames(flat)
    const written = times(file.lines)[ref.kind]?.frames
    if (written === undefined) return { is: 'unsure', why: 'unreadable' }
    let at = 0
    let faster = 0
    let leaves = 0
    let early = 0
    for (const part of ref.parts) {
      const to = at + lengthOf(part.between)
      const mine = pressed(s, at, to)
      if (mine.join() !== part.between.join()) {
        const other = mine.findIndex((k, i) => k !== part.between[i])
        const n = other < 0 ? mine.length : other
        // The same keys for a shorter or longer time: they differ from where the shorter ends.
        const [a = '', b = ''] = [mine[n], part.between[n]]
        const same = a.replace(/^\d+/, '') === b.replace(/^\d+/, '') && Math.min(parseInt(a), parseInt(b))
        const line = s.lines[at + lengthOf(mine.slice(0, n)) + (same || 0)]
        return { is: 'unsure', why: 'between', room: line ? roomAt(flat, line) : undefined }
      }
      at = to
      const { inputs: keys, whole } = inputs(s, at)
      const clock = Math.abs(early) > 1e-4 ? part.goesOn : undefined
      const a = await sim.play(
        part.start,
        keys,
        clock && { TimeActive: clock.TimeActive - early, RawTimeActive: clock.RawTimeActive - early },
      )
      const dead = a.events.find((e) => e[1] === 'death')
      if (dead) {
        const door = a.events.findLast((e) => e[1] === 'entered' && e[0] <= dead[0])
        return { is: 'dead', room: door?.[2] ?? a.from.room, frame: dead[0] - (door?.[0] ?? a.from.frame) }
      }
      if (endOf(a) !== part.end) {
        if (a.stop !== 'done') return { is: 'unsure', why: 'unsupported' }
        return whole ? { is: 'unfinished', room: a.room ?? '' } : { is: 'unsure', why: 'unreadable' }
      }
      faster += part.frames - onClock(a, s, at)
      leaves += a.events.filter((e) => e[1] === 'save_quit').length - part.leaves
      early = part.endsAt !== undefined && a.clock ? part.endsAt - a.clock.TimeActive : 0
      at += a.count
    }
    // The time of a save file also has what happens outside of the level, and that is not played here.
    if (leaves && ref.kind === '文件计时') return { is: 'unsure', why: 'leaves' }
    const total = ref.frames - faster
    return total === written ? { is: 'good', frames: total } : { is: 'off', written, frames: total }
  } catch (e) {
    if (e instanceof Unreadable) return { is: 'unsure', why: 'unreadable' }
    if (e instanceof Trouble) return { is: 'unsure', why: e.why }
    throw e
  }
}

/** Makes the reference of a chapter out of its official file. `parts`: the state of each part, and the line
 *  it starts on once every Read and Repeat is written out. */
export async function refer(
  sim: Simulator,
  file: File,
  kind: Kind,
  parts: { start: string; line: number }[],
  commit: string,
): Promise<Reference> {
  const s = frames(flatten(file.lines, file.reads))
  const out: Part[] = []
  let at = 0
  let before: Answer | undefined
  for (const { start, line } of parts) {
    const from = s.lines.findIndex((l) => l >= line)
    if (from < at) throw Error(`${start}: the part before it does not end before line ${line}`)
    const a = await sim.play(start, inputs(s, from).inputs)
    if (a.events.some((e) => e[1] === 'death') || a.stop === 'done')
      throw Error(`${start}: the official version ends with ${endOf(a)}`)
    // Without a key pressed the clock stands where it starts.
    const { clock } = await sim.play(start, [])
    const between = pressed(s, at, from)
    // The same level goes on when its clock did, by no more than what lies between.
    const since = clock && before?.clock ? clock.TimeActive - before.clock.TimeActive : -1
    const goesOn = !between.includes('!') && since >= 0 && since < (from - at) / 60 + 1
    if (goesOn) out.at(-1)!.endsAt = before!.clock!.TimeActive
    out.push({
      start,
      between,
      frames: onClock(a, s, from),
      end: endOf(a),
      leaves: a.events.filter((e) => e[1] === 'save_quit').length,
      ...(goesOn && { goesOn: clock }),
    })
    before = a
    at = from + a.count
  }
  const written = times(file.lines)[kind]
  if (!written) throw Error('the official version has no timing')
  return { commit, kind, frames: written.frames, parts: out }
}
