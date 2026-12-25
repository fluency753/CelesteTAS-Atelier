import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BASELINES } from '../next/baselines.js'
import { flat, rooms, split } from '../next/core.js'
import { wholeRuns } from '../scripts/next-whole.js'
import type { Entry } from '../server/next-data.js'
import { ROOMS, at, change, timed } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const [one, two, three] = ROOMS['3A'].map(([, lines]) => lines[0])
const less = (line: string, by: number) => `${parseInt(line) - by},${line.split(/,(.*)/)[1]}`
/** Only what is looked at here. */
const entry = (id: string, room: string, old: string, by: number, chapter = '3A', file = chapter + '.tas') =>
  ({
    ...{ id, chapter, status: 'verified', frames: by },
    blocks: [{ room, file, from: 1, to: 1, old: [old], new: [less(old, by)] }],
  }) as unknown as Entry
const entries = [
  entry('first', 'r-01', one, 1),
  entry('second', 'r-02', two, 2),
  entry('later', 'r-03', three, 1),
  entry('later too', 'r-01', ROOMS['3A'][0][1][3], 1),
  { ...entry('lead', 'r-02', two, 2), status: 'lead' } as Entry,
  // Another chapter has a room of that name, and there somebody did the same.
  entry('namesake', 'r-02', two, 2, '2B'),
  // 5A reads this room from a file that counts on its own. Ours has it in 5A.
  entry('elsewhere', 's-01', '9,L', 1, '5A', '5S.tas'),
]

test('which changes were in the files that were played', async (t) => {
  // In the middle of r-02 there is a mark, up to which the golden run reads it.
  const official = timed(ROOMS['3A']).replace(/(#lvl_r-02\n.*\n.*\n)/, '$1#mid\n')
  const ours = change(
    official,
    [one, two].map((l, i): [string, string[]] => [l, [less(l, i + 1)]]),
    3,
  )
  const copy = timed(ROOMS['3A'].slice(0, 2))
  const other = timed([['r-02', [two, '9,L']]])
  const golden = (file: string) => `Read,${file},lvl_r-02,mid\n#lvl_g-01\n  40,R\n`
  const five = '#lvl_s-01\n   9,L\n#lvl_s-02\n'
  const heart = (first: string) => `${first}\n#lvl_h-01\n  40,R\n`
  const files = {
    before: {
      '2B.tas': other,
      '3A.tas': official,
      '3AG.tas': golden('3A'),
      '3SHCG.tas': golden('3A'),
      '5A.tas': 'Read,5S,lvl_s-01,lvl_s-02\n',
      '5S.tas': five,
      '3HC.tas': heart('Read,3A,lvl_r-01,lvl_r-03'),
      // The same keys, written down once more. Nobody has put ours in here.
      '3SH.tas': copy,
      '3SHC.tas': 'Read,3A,lvl_r-01,lvl_r-02\nRead,3SH,lvl_r-02\n',
      '0 - All A Sides.tas': 'Read,3A\n',
      '0 - Any%.tas': 'Read,3HC\nRead,3SH\n',
      '0 - True Ending.tas': 'Read,3HC\nRead,3A\n',
    },
    played: {
      '2B.tas': change(other, [[two, [less(two, 2)]]], 2),
      '3A.tas': ours,
      '3A_up.tas': official,
      '3AG.tas': golden('3A'),
      '3SHCG.tas': golden('3A_up'),
      '5A.tas': '#lvl_s-01\n   8,L\n',
      '5S.tas': five,
      // The first one does not work here.
      '3HC.tas': heart('Read,3A_up,lvl_r-01,lvl_r-02\nRead,3A,lvl_r-02,lvl_r-03'),
      '3SH.tas': copy,
      '3SHC.tas': 'Read,3A,lvl_r-01,lvl_r-02\nRead,3SH,lvl_r-02\n',
      '0 - All A Sides.tas': 'Read,3A\n',
      '0 - Any%.tas': 'Read,3HC\nRead,3SH\n',
      '0 - True Ending.tas': 'Read,3HC\nRead,3A\n',
    },
  }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-whole-'))
  for (const [name, list] of Object.entries(files)) {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(list)) writeFileSync(join(dir, name, file), text)
  }
  const file = join(dir, 'whole.json')
  const put = (more: object) =>
    writeFileSync(
      file,
      JSON.stringify({ 放完: at(4), 官方稿: 'before', 我们的稿: join(dir, 'played'), ...more }),
    )
  const run = (frames: number, official: number) => ({ run: { frames, at: at(4), official } })

  await t.test('all of a room, a part of it, another copy of it, and what was left out', async () => {
    put({
      稿子: [
        { 稿: '3AG.tas', 官方: 200, 我们: 198 },
        { 稿: '3SHCG.tas', 官方: 200, 我们: 199 },
        { 稿: '5S.tas', 官方: 200, 我们: 199 },
        { 稿: '3HC.tas', 官方: 300, 我们: 298 },
        { 稿: '3SHC.tas', 官方: 300, 我们: 299 },
        { 稿: '0 - All A Sides.tas', 官方: 900, 我们: 897 },
        { 稿: '0 - True Ending.tas', 官方: 900, 我们: 895 },
        // As fast as before.
        { 稿: '0 - Any%.tas', 官方: 900, 我们: 900 },
      ],
    })
    const all = await wholeRuns(file, entries)
    eq(all.length, BASELINES.length - 25)
    const said = all.filter((o) => o.run || o.with.length || o.not.length)
    eq(said, [
      { id: '3HC', ...run(298, 300), with: ['second'], not: ['first'] },
      { id: '3SHC', ...run(299, 300), with: ['first'], not: [] },
      { id: '5S', ...run(199, 200), with: [], not: [] },
      { id: '3AG', ...run(198, 200), with: ['second'], not: [] },
      { id: '3SHCG', ...run(199, 200), with: [], not: [] },
      { id: 'any', with: [], not: ['first'] },
      { id: 'true-ending', ...run(895, 900), with: ['second', 'first'].sort(), not: [] },
      { id: 'all-a', ...run(897, 900), with: ['first', 'second'], not: [] },
    ])
  })
  await t.test('one that went on with our file: its lines are not in the official one', async () => {
    put({ 稿子: [{ 稿: '3HC.tas', 官方: 300, 我们: 298 }] })
    const room = rooms(flat(split(ours))).find((r) => r.id === 'r-02')!
    const goesOn = (after: string) =>
      ({
        ...entry('goes on', 'r-02', less(two, 1), 1),
        ...{ on: { sha: '', name: '', keys: [] }, after: [['r-02', after]] },
      }) as unknown as Entry
    const of = async (e: Entry) => (await wholeRuns(file, [e])).find((o) => o.id === '3HC')!.with
    eq(await of(goesOn(room.h)), ['goes on'])
    eq(await of(goesOn('0'.repeat(12))), [], 'not in there yet')
  })
  await t.test('what does not make sense is said', async () => {
    put({ 稿子: [{ 稿: '3XY.tas', 官方: 2, 我们: 1 }] })
    await assert.rejects(wholeRuns(file, entries), /官方仓库里没有 3XY\.tas/)
    put({ 稿子: [], 放完: '2030-01-04 12:00' })
    await assert.rejects(wholeRuns(file, entries), /放完/)
    put({ 稿子: [], 我们的稿: 'gone' })
    await assert.rejects(wholeRuns(file, entries), /没有 .*gone 这个文件夹/)
  })
})
