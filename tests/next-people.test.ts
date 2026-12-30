// Whose work is whose: what is counted for somebody, over all versions of our files. Everything is made up.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Brief, Chapter } from '../server/next-data.js'
import { NOBODY, peopleIn, personsOf, scores, type People } from '../server/next-people.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const p: People = {
  signs: new Map([
    ['Ada', 'ada-1'],
    ['Bo', 'bo'],
  ]),
  // The second was replaced by a better one and is no longer in the list.
  sent: new Map([
    ['v-1', 'cy'],
    ['v-gone', 'cy'],
  ]),
  proxied: new Set(),
  open: new Set(),
}
const entry = (id: string, frames: number, by: string[], more: Partial<Brief> = {}) =>
  ({ id, chapter: '1A', rooms: ['r-01'], order: 0, frames, status: 'verified', how: '', by, before: [], ...more }) as Partial<Brief> as Brief // prettier-ignore
const time = { baseline: '1A', at: '' }
const version = (by: string[], places: object[]) => ({ ...time, by, places })
/** 1A: ours has 100 frames less, 2A: the official one is as fast by now. */
const chapter = (frames: number, versions: object[]) =>
  ({ ours: [{ game: true, frames, sent: ['v-1'] }], versions }) as unknown as Chapter
const LIST = [
  entry('a', 3, ['Ada with Model X']),
  entry('both', 2, ['Bo with Model Y', 'Ada with Model Z']),
  entry('taken', 4, ['Ada with Model X'], { taken: 'abc' }),
  entry('late', 5, ['Ada with Model X'], { chapter: '2A' }),
  entry('has', 6, ['Ada with Model X']),
  // Whatever a visitor writes there, it is theirs.
  entry('v-1', 1, ['Ada with Model X'], { sender: 'p_1' }),
  entry('someone', 7, ['Dee']),
  entry('wait', 8, ['Bo'], { status: 'unverified' }),
  entry('idea', 9, ['Bo'], { status: 'lead' }),
  entry('true', 9, ['Bo'], { status: 'lead', done_by: 'a' }),
]
const VERSIONS = [
  version(['Ada with Model X'], [{ id: 'a', frames: 3 }]),
  // It was 3 before: 2 are new. The visitor's was replaced since. Two found the third, and each has all of it.
  version(
    ['Ada with Model X', 'Cy', 'Bo with Model Y'],
    [
      { id: 'a', frames: 5, was: 3 },
      { id: 'v-gone', frames: 4, by: ['Ada with Model X'] },
      { id: 'both', frames: 2 },
    ],
  ),
  // Nothing new, and one that got worse to make room for another.
  version(['Bo'], [{ id: 'a', frames: 5, was: 5 }, { id: 'both', frames: 1, was: 2 }]), // prettier-ignore
  // Gone from the list, but the file had one name.
  version(['Bo with Model Y'], [{ id: 'old', frames: 10 }]),
]
const all = (people: People) =>
  scores({
    entries: LIST.filter((e) => e.id !== 'has'),
    own: LIST.filter((e) => e.id === 'has'),
    chapters: new Map([
      ['1A', chapter(900, VERSIONS)],
      ['2A', chapter(500, [version(['Ada with Model X'], [{ id: 'late', frames: 5 }])])],
    ]),
    today: new Map([
      ['1A', { frames: 1000 }],
      ['2A', { frames: 500 }],
    ]) as never,
    people,
    at: { upload: (id: string) => (id === 'both' ? '2' : '1') } as never,
    state: async (e) => (e.id === 'has' ? 'already_has_it' : 'fits'),
  })

test('the person before "with", and for what was sent in the account that sent it', () => {
  eq(personsOf(p, LIST[0]), ['ada-1'])
  eq(personsOf(p, LIST[1]), ['bo', 'ada-1'])
  eq(personsOf(p, LIST[5]), ['cy'])
  eq(personsOf(p, LIST[6]), [], 'nobody knows who that is')
  eq(personsOf(p, entry('new', 1, ['Ada'], { sender: 'p_2' })), [], 'an account that is gone')
  eq(personsOf(p, entry('x', 1, ['Ada with Model X', 'Ada'])), ['ada-1'], 'once')
  eq(personsOf(NOBODY, LIST[0]), [])
})
test('the names in a file of ours', () => {
  const byId = new Map(LIST.map((e) => [e.id, e]))
  eq(peopleIn(p, VERSIONS[1] as never, byId), {
    'Ada with Model X': 'ada-1',
    'Bo with Model Y': 'bo',
  })
  eq(peopleIn(p, VERSIONS[0] as never, byId), { 'Ada with Model X': 'ada-1' })
  const visitors = version(['Ada with Model X'], [{ id: 'v-gone', frames: 4 }])
  eq(peopleIn(p, visitors as never, byId), { 'Ada with Model X': 'cy' }, 'only what a visitor sent')
})
test('what everybody brought', async () => {
  const out = await all(p)
  eq([...out.keys()].sort(), ['ada-1', 'bo', 'cy'])
  const numbers = (name: string) => {
    const { entries, ...n } = out.get(name)!
    return { ...n, entries: entries.map((e) => e.id) }
  }
  eq(numbers('ada-1'), {
    saved: 3 + 2 + 2 + 5,
    adopted: 3 + 2, // not what the official version has, nor the chapter where ours is no faster
    done: 5,
    waiting: 0,
    ...{ leads: 0, leads_done: 0 },
    entries: ['both', 'a', 'has', 'late', 'taken'],
  })
  eq(numbers('bo'), {
    ...{ saved: 2 + 10, adopted: 2, done: 1 },
    ...{ waiting: 1, leads: 2, leads_done: 1 },
    entries: ['both', 'idea', 'true', 'wait'],
  })
  eq(numbers('cy'), {
    ...{ saved: 4, adopted: 1, done: 1, waiting: 0, leads: 0, leads_done: 0 },
    entries: ['v-1'],
  })
  eq((await all(NOBODY)).size, 0)
})
