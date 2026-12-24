// The simulator that tries out files from visitors. It runs on this computer only: makes the references a file
// is held against, and plays files. Program, maps and states are not in this repository and are not copied
// here either. .local/next/sim.json says where they are.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { times, type Kind } from '../next/core.js'
import { gather } from '../server/next-official.js'
import { Simulator, judge, refer, type Program, type Verdict } from '../server/sim.js'
import { Refused } from './next-build.js'

export type Config = {
  /** A new name for everything that is new, references too. */
  version: string
  /** The program, then the files that have to lie beside it. */
  program: string[]
  /** Folders. Of the states only those named below are used. */
  maps: string
  starts: string
  /** The official version, and for each part of a chapter its state and the line it starts on. */
  commit: string
  chapters: Record<string, [start: string, line: number][]>
  /** The Docker image it runs in on this computer. */
  image: string
}

export function config(folder: string): Config {
  const at = join(folder, 'sim.json')
  if (!existsSync(at)) throw new Refused(`没有 ${at}，里面要写模拟器、地图和起点在哪`)
  return JSON.parse(readFileSync(at, 'utf8')) as Config
}
const referencesAt = (folder: string, c: Config) => join(folder, 'sim', c.version)

/** A container of its own, without network, that is gone afterwards. */
export function docker(c: Config): Program {
  const at = (from: string, to: string) => ['-v', `${resolve(from)}:/sim/${to}:ro`]
  const inside = ['-w', '/sim', '-e', 'CELESTE_SIM_MAPS=/sim/maps', '-e', 'HOME=/tmp', '-e', 'TMPDIR=/tmp']
  const folders = [...at(dirname(c.program[0]), 'bin'), ...at(c.maps, 'maps'), ...at(c.starts, 'starts')]
  const program = ['--entrypoint', '/sim/bin/' + basename(c.program[0]), c.image]
  return {
    command: ['docker', 'run', '-i', '--rm', '--network', 'none', ...folders, ...inside, ...program],
    maps: '',
    home: process.cwd(),
    env: process.env,
  }
}
/** Reads the official files of one version. */
type Official = (path: string) => Promise<string | null>
export const clone =
  (folder: string, commit: string): Official =>
  async (path) => {
    try {
      const args = ['-C', folder, 'show', `${commit}:${path}`]
      return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    } catch {
      return null
    }
  }
/** Makes the reference of every chapter, and lets the official file run against it once. */
export async function references(folder: string, c: Config, official: Official, program: Program) {
  const to = referencesAt(folder, c)
  mkdirSync(to, { recursive: true })
  const said: string[] = []
  const sim = new Simulator(program, { ms: 600_000, bytes: 4_000_000 })
  try {
    for (const [chapter, parts] of Object.entries(c.chapters)) {
      const file = await gather(chapter + '.tas', official)
      if (!file) throw new Refused(`提交 ${c.commit.slice(0, 7)} 里没有 ${chapter}.tas`)
      const kind: Kind = times(file.lines)['文件计时'] ? '文件计时' : '章节计时'
      const from = parts.map(([start, line]) => ({ start: 'starts/' + start, line }))
      const ref = await refer(sim, file, kind, from, c.commit)
      const v = await judge(sim, ref, file)
      if (v.is !== 'good') throw new Refused(`${chapter} 的官方版自己都没过：${told(v)}`)
      writeFileSync(join(to, chapter + '.json'), JSON.stringify(ref))
      said.push(`  ${chapter}：${ref.frames} 帧，分 ${ref.parts.length} 段，放得完`)
    }
  } finally {
    sim.close()
  }
  return [...said, `写好了 ${to}`]
}
export const told = (v: Verdict) =>
  v.is === 'good'
    ? `没死，放到结尾，${v.frames} 帧`
    : v.is === 'dead'
      ? `死在 ${v.room}，进房后第 ${v.frame} 帧`
      : v.is === 'off'
        ? `文件里写 ${v.written} 帧，放出来是 ${v.frames} 帧`
        : v.is === 'unfinished'
          ? `按键放完了，没到结尾，停在 ${v.room}`
          : `没核成：${v.why}${v.room ? '，' + v.room : ''}`
/** Tries files here, the way the site would. */
export async function trial(
  folder: string,
  c: Config,
  official: Official,
  files: string[],
  program: Program,
) {
  const said: string[] = []
  const all = files.flatMap((f) =>
    statSync(f).isDirectory() ? readdirSync(f).map((name) => join(f, name)) : [f],
  )
  for (const path of all.filter((f) => f.endsWith('.tas'))) {
    const chapter = /^(\d[ABC]?)(?=[_.])/i.exec(basename(path))?.[1].toUpperCase()
    const at = chapter && join(referencesAt(folder, c), chapter + '.json')
    if (!at || !existsSync(at)) continue
    const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
    const file = await gather(path, async (p) => (p === path ? text : official(p)))
    const sim = new Simulator(program)
    const v = await judge(sim, JSON.parse(readFileSync(at, 'utf8')), file!)
    sim.close()
    said.push(`  ${basename(path)}：${told(v)}`)
  }
  return said
}
