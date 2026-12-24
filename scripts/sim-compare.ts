// Holds server/sim-input.ts against the Python it follows, frame by frame, on real files.
//
//   npx tsx scripts/sim-compare.ts <clone of Celeste-TAS-Finder> <clone of CelesteTAS> [folder of .tas]...
//
// Without a folder it goes through the official files. Files in a folder are taken for the chapter their
// name starts with, and read the parts they need from the official clone.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { split, type Reads } from '../next/core.js'
import { readsOf } from '../server/next-official.js'
import { flatten, frames, inputs, stick } from '../server/sim-input.js'

const [finder, official, ...folders] = process.argv.slice(2).map((p) => resolve(p))
if (!official) throw Error('sim-compare <Celeste-TAS-Finder> <CelesteTAS> [folder]...')
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
const tas = (folder: string) => readdirSync(folder).filter((f) => /\.tas$/i.test(f))
const text = (path: string) => split(readFileSync(path, 'utf8'))
const parts = readFileSync(join(finder, 'chapters.txt'), 'utf8')
  .split('\n')
  .map((l) => l.trim().split(/\s+/))
  .filter((l) => l.length > 5 && l[0][0] !== '#')
  .map(([, file, , line]) => ({ file, line: +line }))

/** The file next to the official ones it reads, the way the game would find them. */
function reads(lines: string[], seen: Reads = {}): Reads {
  for (const name of readsOf(lines)) {
    if (name in seen) continue
    seen[name] = text(join(official, name))
    reads(seen[name], seen)
  }
  return seen
}
const heard = (l: string) => l.trim() && !/^#(?!lvl_)/.test(l.trim())
/** Where a part of the chapter starts in another file: after the same lines as in the official one. */
function startIn(flat: string[], whole: string[], line: number) {
  if (whole.slice(0, line - 1).join('\n') === flat.slice(0, line - 1).join('\n')) return line
  const before = whole
    .slice(0, line - 1)
    .filter(heard)
    .slice(-8)
    .map((l) => l.trim())
    .join('|')
  const at: number[] = []
  const last: string[] = []
  flat.forEach((l, i) => {
    if (!heard(l)) return
    last.push(l.trim())
    if (last.slice(-8).join('|') === before) at.push(i + 1)
  })
  if (at.length !== 1) return undefined
  // Blank lines and comments between it and the first input do not count.
  return at[0] + 1
}

type Job = { file: string; path: string; line: number; mode: string }
const jobs: Job[] = []
const mine: { inputs: string[]; whole: boolean }[] = []
const skipped: string[] = []
const room = mkdtempSync(join(tmpdir(), 'sim-compare-'))
for (const [n, folder] of [official, ...folders].entries()) {
  const names = n ? tas(folder) : [...new Set(parts.map((p) => p.file))]
  const here = join(room, String(n))
  spawnSync(python, ['-c', `import os;os.makedirs(${JSON.stringify(here)})`])
  for (const name of tas(official))
    if (/^\dS\.tas$/.test(name)) copyFileSync(join(official, name), join(here, name))
  for (const name of names) {
    const chapter = /^(\d[ABC]?)(?=[_.])/i.exec(name)?.[1].toUpperCase()
    const of = parts.filter((p) => p.file === chapter + '.tas')
    if (!of.length) continue
    copyFileSync(join(folder, name), join(here, name))
    const lines = text(join(folder, name))
    const flat = flatten(lines, reads(lines))
    const base = text(join(official, chapter + '.tas'))
    const whole = flatten(base, reads(base))
    for (const p of of) {
      const line = startIn(flat, whole, p.line)
      if (!line) {
        skipped.push(`${name} from official line ${p.line}`)
        continue
      }
      const set = flat.slice(0, line - 1).filter((l) => /^\s*Analog(ue)?Mode\b/i.test(l))
      jobs.push({
        file: `${n ? basename(folder) + '/' : ''}${name}`,
        path: join(here, name),
        line,
        mode: /(\w+)\s*$/.exec(set.at(-1) ?? 'Ignore')![1],
      })
      mine.push(inputs(frames(flat, line)))
    }
  }
}
/** Every angle to a thousandth, in every way the stick can be written. */
const angles = Array.from({ length: 4 * 9000 }, (_, i) => [((i * 37) % 360_001) / 1000, i % 4] as const)
const MODES = ['Ignore', 'Circle', 'Square', 'Precise'] as const
const asked = JSON.stringify({ jobs, angles: angles.map(([a, m]) => [a, m % 2 ? 0.7 : 1, MODES[m]]) })
const theirs = spawnSync(
  python,
  [
    '-c',
    `import json,sys
sys.path.insert(0, sys.argv[1])
import tas, tasfile
q = json.load(sys.stdin)
print(json.dumps(dict(jobs=[tasfile.convert(j['path'], j['line'], j['mode'].capitalize()) for j in q['jobs']],
  angles=[tas.stick_token(a, m, mode) for a, m, mode in q['angles']])))`,
    join(finder, 'finder'),
  ],
  { input: asked, encoding: 'utf8', maxBuffer: 1 << 30 },
)
if (theirs.status) throw Error(theirs.stderr)
const answer = JSON.parse(theirs.stdout) as { jobs: string[][]; angles: string[] }
rmSync(room, { recursive: true, force: true })

const count = (list: string[]) => list.reduce((sum, l) => sum + +l.split(',', 1)[0], 0)
let wrong = 0
let all = 0
jobs.forEach((j, i) => {
  const [a, b] = [mine[i].inputs, answer.jobs[i]]
  all += count(b)
  const at = b.findIndex((l, k) => l !== a[k])
  if (at < 0 && a.length === b.length) return
  wrong++
  console.log(`✗ ${j.file} line ${j.line}: segment ${at}, here ${a[at]}, there ${b[at]}`)
})
const odd = angles.filter(([a, m], i) => 'A:' + stick(a, m % 2 ? 0.7 : 1, MODES[m]) !== answer.angles[i])
for (const [a, m] of odd.slice(0, 5)) console.log(`✗ F,${a} in ${MODES[m]}`)
for (const s of skipped) console.log(`? ${s}: not found, not compared`)
console.log(
  `${jobs.length} parts of ${new Set(jobs.map((j) => j.file)).size} files, ${all} frames, ${wrong} different`,
)
console.log(`${angles.length} angles, ${odd.length} different`)
if (wrong || odd.length) process.exitCode = 1
