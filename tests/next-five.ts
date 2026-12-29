// Two made-up files for the tests of what counts for another file: 5S with four rooms, and 5A, which plays three of them.
import { clock, flat, frames, split } from '../next/core.js'
import { pad } from '../next/keys.js'
import { checkOfficial } from '../server/next-official.js'
import type { DB } from '../server/store.js'
import { at, change, tas, type Repo } from './next-world.js'

const lines = (n: number) => [`${20 + n},R`, `${30 + n},R,J`, `${40 + n},L`]
const long = (text: string, reads: Record<string, string[]> = {}) => frames(flat(split(text), reads)).length
const timed = (text: string, reads?: Record<string, string[]>) => {
  const n = long(text, reads)
  return `${text}FileTime: ${clock(n)}(${n})\n`
}
export const FIVE_S = timed(
  tas(
    [1, 2, 3, 4].map((n) => ['s-0' + n, lines(n)]),
    0,
  ).replace(/ChapterTime.*\n/, ''),
)
const around = (middle: string) =>
  `#Start\n#lvl_a-01\n${pad('50,R')}\n\n${middle}\n#lvl_z-01\n${pad('60,R')}\n\n`
export const FIVE_A = timed(around('Read,5S,lvl_s-01,lvl_s-04\n'), { '5S.tas': split(FIVE_S) })
/** 5S with these rooms so many frames shorter each. */
export const shorter = (rooms: number[], by = 1) =>
  change(
    FIVE_S,
    rooms.map((n) => [`${20 + n},R`, [`${20 + n - by},R`]]),
    rooms.length * by,
  )
/** 5A with the three rooms the way they are in this 5S, written out. */
export function asFiveA(text: string) {
  const all = split(text)
  const [from, to] = ['#lvl_s-01', '#lvl_s-04'].map((l) => all.indexOf(l))
  return timed(around(all.slice(from, to).join('\n')))
}
/** The official repository has them from now on, and the site knows. */
export async function fives(db: DB, repo: Repo) {
  repo.commit('5S and 5A', { '5S.tas': FIVE_S, '5A.tas': FIVE_A }, at(4), 'Founder')
  await checkOfficial(db.pool, repo.fetch, true)
}
