import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BASELINES } from '../next/baselines.js'
import { flat, rooms, split } from '../next/core.js'
import { packs, zip } from '../scripts/next-pack.js'
import { Refused } from '../scripts/next-build.js'
import { wholeRuns } from '../scripts/next-whole.js'
import type { FileHead, Share } from '../next/api.js'
import type { Brief, Entry, Pack } from '../server/next-data.js'
import { sharesOf } from '../server/next-files.js'
import { ROOMS, at, change, timed } from './next-world.js'

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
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
  // 3SH had a slower way of its own here. Now it does what the official 3A always did.
  entry('as in 3A', 'r-03', less(three, -1), 1, '3SH'),
]

test('which changes were in the files that were played', async (t) => {
  // In the middle of r-02 there is a mark, up to which the golden run reads it.
  const official = timed(ROOMS['3A']).replace(/(#lvl_r-02\n.*\n.*\n)/, '$1#mid\n')
  const ours = change(
    official,
    [one, two].map((l, i): [string, string[]] => [l, [less(l, i + 1)]]),
    3,
  )
  const copy = timed(ROOMS['3A']).replace(three, less(three, -1))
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
      '3SH.tas': change(copy, [[less(three, -1), [three]]], 1),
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
      { id: '3SHC', ...run(299, 300), with: ['first', 'as in 3A'], not: [] },
      { id: '3SHCG', ...run(199, 200), with: [], not: [] },
      { id: '5S', ...run(199, 200), with: [], not: [] },
      { id: '3AG', ...run(198, 200), with: ['second'], not: [] },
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
    // Sent in when all had been played: it only put the room back to how it was before.
    const [e, none] = [goesOn(room.h), () => undefined]
    for (const [time, is] of [
      [at(3), ['goes on']],
      [at(5), []],
    ] as const) {
      const all = await wholeRuns(file, [e], none, none, () => time)
      eq(all.find((o) => o.id === '3HC')!.with, is)
    }
    put({ 稿子: [{ 稿: '3HC.tas', 官方: 300, 我们: 298, 用上: [{ 处: 'it' }] }] })
    const [said] = (
      await wholeRuns(
        file,
        [e],
        () => 'goes on',
        none,
        () => at(5),
      )
    ).filter((o) => o.run)
    eq(said.with, ['goes on'], 'what is said counts more')
  })
  await t.test('where the frames come from, and that they add up', async () => {
    const two = [entry('2s-0-1', '0 (1)', '9,R', 1, '2S'), entry('2s-5', '5', '9,L', 2, '2S')]
    const names = new Map([
      ['2S_0-1_1f', '2s-0-1'],
      ['2S_5_2f', '2s-5'],
    ])
    const lost: string[] = []
    const of = async (...稿子: object[]) => {
      put({ 稿子 })
      const all = await wholeRuns(
        file,
        two,
        (name) => names.get(name),
        (name) => lost.push(name),
      )
      return all.filter((o) => o.run)
    }
    // One of two is in there and saves nothing. And a frame that is nothing of ours.
    const golden = { 稿: '2SHCG.tas', 官方: 9671, 我们: 9670, 用上: [{ 处: '2S_0-1_1f' }, { 处: '2S_5_2f' }] }
    const ours = { 处: '2S_0-1_1f', 房间: '0 (1)、1 (2)', 帧: 1 }
    const idle = { 处: '2S_5_2f', 房间: '5、6', 帧: 0 }
    const [say, say_en] = ['照官方 1SH0 的走法', 'Same inputs as the official 1SH0']
    const theirs = { 处: null, 房间: 's1 (0)', 帧: 1, 说: say, 英: say_en }
    const heart = { 稿: '1HC.tas', 官方: 3920, 我们: 3919, 用上: [], 明细: [theirs] }
    eq(await of({ ...golden, 明细: [ours, idle] }, heart), [
      {
        id: '1HC',
        ...run(3919, 3920),
        with: [],
        not: [],
        shares: [{ rooms: ['s1 (0)'], frames: 1, say, say_en }],
      },
      {
        ...{ id: '2SHCG', ...run(9670, 9671), with: ['2s-0-1', '2s-5'], not: [] },
        shares: [
          { id: '2s-0-1', rooms: ['0 (1)', '1 (2)'], frames: 1 },
          { id: '2s-5', rooms: ['5', '6'], frames: 0 },
        ],
      },
    ])
    // What stands before the first label has no name, and is called 开头 in the list.
    const [early] = await of({ ...heart, 明细: [{ ...theirs, 房间: '开头、s1 (0)' }] })
    eq(early.shares![0].rooms, ['', 's1 (0)'])
    // Without it everything is as it was.
    eq(await of(golden), [{ id: '2SHCG', ...run(9670, 9671), with: ['2s-0-1', '2s-5'], not: [] }])
    // A whole run plays two files that have it. One that got slower counts as well.
    const any = { 稿: '0 - Any%.tas', 官方: 900, 我们: 898 }
    const [both] = await of({
      ...any,
      明细: [
        { ...ours, 帧: 2, 经由: ['2S', '2SHCG'] },
        { ...ours, 经由: ['2AG'] },
        { ...theirs, 帧: -1 },
      ],
    })
    eq(both.with, ['2s-0-1'], 'what saves something is in there')
    eq(both.shares!.map((x) => [x.id, x.frames, x.through]), [['2s-0-1', 3, ['2S', '2SHCG', '2AG']], [undefined, -1, undefined]]) // prettier-ignore
    // Something newer has its room, and in front of that it saved its frame: it is listed, and not in there any more.
    const past = { ...idle, 帧: 1, 换掉了: true }
    const [after] = await of({
      ...{ ...golden, 我们: 9669, 用上: [{ 处: '2S_0-1_1f' }] },
      没用上: [{ 处: '2S_5_2f', 为什么: '后来的把这一间换成了别的走法', 换掉了: true }],
      明细: [ours, past],
    })
    eq([after.with, after.gone], [['2s-0-1'], ['2s-5']])
    eq(after.shares!.map((x) => [x.id, x.frames]), [['2s-0-1', 1], ['2s-5', 1]]) // prettier-ignore
    // It was replaced since. The place stays, or the sum would be wrong.
    eq(lost, [])
    const [gone] = await of({ ...golden, 用上: [], 明细: [{ ...ours, 处: '2S_0_1f' }] })
    eq([gone.shares, lost], [[{ rooms: ['0 (1)', '1 (2)'], frames: 1 }], ['2S_0_1f']])

    const bad = async (why: RegExp, 明细: object[], more = {}) =>
      assert.rejects(of({ ...golden, ...more, 明细 }), (e) => e instanceof Refused && why.test(e.message))
    await bad(/2SHCG\.tas：明细加起来是 3 帧，整份快 1 帧/, [ours, { ...idle, 帧: 2 }])
    await bad(/明细加起来是 0 帧/, [])
    await bad(/s1 \(0\) 没写是哪一处，也没写原因/, [{ ...theirs, 说: undefined }])
    // Not faster, so there is nothing to tell.
    eq(await of({ ...golden, 我们: 9671, 明细: [ours] }), [])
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

/** Taken apart by a program that did not make it. */
function unpacked(body: Buffer) {
  const dir = mkdtempSync(join(tmpdir(), 'atelier-zip-'))
  writeFileSync(join(dir, 'it.zip'), body)
  mkdirSync(join(dir, 'out'))
  if (process.platform === 'win32') execFileSync('tar', ['-xf', join(dir, 'it.zip'), '-C', join(dir, 'out')])
  else execFileSync('python3', ['-m', 'zipfile', '-e', join(dir, 'it.zip'), join(dir, 'out')])
  const names = readdirSync(join(dir, 'out'), { recursive: true, encoding: 'utf8', withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
  const at = (f: string) => f.slice(join(dir, 'out').length + 1).replaceAll('\\', '/')
  return new Map(names.sort().map((f) => [at(f), readFileSync(f, 'utf8')]))
}
test('what was played can be put over the official repository', () => {
  const golden = (up: string, three = '3A') =>
    `Read,${up}${three},lvl_r-01,mid\n#Read,${up}3HC,lvl_h-01\n# Read this, please\nRead , ${up}loadA\n  40,R\n`
  const files = {
    before: {
      '3A.tas': 'Read,3HC\n  18,R\n',
      '3HC.tas': '  40,R\n',
      // Where it lies side by side with the others, nothing is one folder up.
      '3AG.tas': golden(''),
      'LoadA.tas': '   1,O\n',
      '0 - Any%.tas': 'Read,loada\nRead,3A\n',
      '0 - 202 Berries.tas': 'Read,202/3AG\nRead,3HC\n',
    },
    played: {
      '3A.tas': 'Read,3HC\n  17,R\n',
      '3A_3AG.tas': 'Read,3HC\n  16,R\n',
      // Written down with other line ends. The keys are the official ones.
      '3HC.tas': '  40,R\r\n',
      '3AG.tas': golden('', '3A_3AG'),
      'LoadA.tas': '   1,O\n',
      '0 - Any%.tas': 'Read,loada\nRead,3A\n',
      '0 - 202 Berries.tas': 'Read,3AG\nRead,3HC\n',
    },
  }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-pack-'))
  for (const [name, list] of Object.entries(files)) {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(list)) writeFileSync(join(dir, name, file), text)
  }
  const file = join(dir, 'whole.json')
  const commit = '0123456789abcdef0123456789abcdef01234567'
  const put = (more = {}) =>
    writeFileSync(
      file,
      JSON.stringify({ 官方稿: 'before', 我们的稿: 'played', 官方提交: commit, 稿子: [], ...more }),
    )
  put()
  const went = (at: string, ids = ['any', '202', '3AG']) =>
    ids.map((id) => ({ id, run: { frames: 90, official: 100, at }, with: [], not: [] }))
  const none = () => undefined
  const { now, made } = packs(file, went('2030-01-04T12:00:00Z'), none)
  eq(made.map((z) => [z.id, z.name, z.files]), [['3AG', '3AG 90.zip', 2], ['any', 'Any percent 90.zip', 1], ['202', '202 Berries 90.zip', 2]]) // prettier-ignore
  const inside = made.map((z) => unpacked(z.body))
  // Only what is not official, where the official repository has it, and with what it reads one folder up again.
  eq([...inside[0].keys()].sort(), ['202/3AG.tas', '3A_3AG.tas', '说明.txt'])
  eq(inside[0].get('202/3AG.tas'), golden('../', '3A_3AG'))
  eq([...inside[1].keys()].sort(), ['3A.tas', '说明.txt'])
  eq(inside[1].get('3A.tas'), files.played['3A.tas'])
  eq(
    inside[2].get('202/3AG.tas'),
    golden('../', '3A_3AG'),
    'the run itself is what it was: it names the same files',
  )
  const say = inside[0].get('说明.txt')!
  for (const words of [
    '3AG，3A 金草莓',
    '官方：100 帧（0:01.700）',
    '我们：90 帧（0:01.530），快 10 帧',
    '2030-01-04（UTC）',
    `/archive/${commit}.zip`,
    `/tree/${commit}`,
    '打开 202/3AG.tas',
    'Set,Everest.ShowModOptionsInGame,False',
    '我们另加的：3A_3AG.tas',
    '按社区约定请不要提交到人类 TAS 仓库',
    `${sha256(golden('../', '3A_3AG'))}  202/3AG.tas`,
    '3AG, 3A Golden ',
    'Official: 100 frames (0:01.700)',
    'Ours: 90 frames (0:01.530), 10 frames faster',
    'in the real game on 2030-01-04 (UTC)',
    'Copy the 2 .tas files from here over it',
    'Open 202/3AG.tas and play it',
    'added by us: 3A_3AG.tas',
    'not to submit them to the human TAS repository',
  ])
    assert.ok(say.includes(words), words)
  assert.doesNotMatch(say, /这一份没改过|It has not changed/)
  // Every line is there twice, and what is the same in both stands once, at the end.
  const [zh, en] = say.split(/\r\n-+\r\n/)
  assert.doesNotMatch(en, /[\u3000-\u9fff\uff00-\uffef]/)
  eq([zh.includes('SHA-256'), en.split('SHA-256').length], [false, 2])
  assert.doesNotMatch(inside[1].get('说明.txt')!, /ShowModOptions/, 'a whole run has that line itself')
  assert.match(inside[1].get('说明.txt')!, /打开 0 - Any%\.tas，从头放。\r\n.*这一份没改过/)
  assert.match(
    inside[1].get('说明.txt')!,
    /Copy the 1 \.tas file from[^]*Open 0 - Any%\.tas and .*\r\n.*It has not changed/,
  )

  // The same again, byte for byte. On another day the one that is there stays, until something in it is new.
  eq(packs(file, went('2030-01-04T12:00:00Z'), none).made, made)
  const site = (id: string): Pack | undefined => now.get(id)
  const later = packs(file, went('2030-01-05T12:00:00Z'), site)
  eq([later.now, later.made], [now, []])
  writeFileSync(join(dir, 'played', '3A.tas'), 'Read,3HC\n  15,R\n')
  eq(
    packs(file, went('2030-01-05T12:00:00Z'), site).made.map((z) => z.id),
    ['any'],
  )
  put({ 官方提交: commit.replace('0', 'f') })
  eq(packs(file, went('2030-01-05T12:00:00Z'), site).made.length, 3, 'over another commit')

  // No commit to put it over, or something that cannot be.
  put({ 官方提交: undefined })
  eq(packs(file, went('2030-01-05T12:00:00Z'), site), { now: new Map(), made: [] })
  put({ 官方提交: 'f171915' })
  assert.throws(() => packs(file, went('2030-01-05T12:00:00Z'), none), /40 位/)
  put()
  assert.throws(() => packs(file, went('2030-01-05T12:00:00Z', ['3HC']), none), /3HC\.tas 快了/)
  eq(
    packs(file, went('2030-01-05T12:00:00Z', ['1D', 'prologue']), none).made,
    [],
    'these have a file of their own',
  )
  put({ 我们的稿: 'gone' })
  assert.throws(() => packs(file, went('2030-01-05T12:00:00Z'), none), /没有 .*gone 这个文件夹/)
  eq(unpacked(zip([{ path: 'a.tas', body: Buffer.alloc(0) }])), new Map([['a.tas', '']]))
})

test('one whose frames are counted with another one', () => {
  type Keys = Record<string, [before: string, after: string]>
  const brief = (id: string, frames: number, keys: Keys, more: Partial<Brief> = {}) => {
    const side = (i: 0 | 1) => Object.entries(keys).map(([room, both]) => [room, both[i]])
    return { id, frames, rooms: Object.keys(keys), before: side(0), after: side(1), ...more } as Brief
  }
  // All of `big` is what the first two did, one after the other, and one room more.
  const big: Keys = { 'a-03': ['a', 'A'], 'b-06': ['b', 'B2'], 'j-03': ['j', 'J'] }
  const known = [
    brief('big', 9, big),
    brief('early', 3, { 'a-03': ['a', 'A'], 'b-06': ['b', 'B1'] }),
    brief('late', 3, { 'b-06': ['b', 'B2'] }),
    brief('zero', 0, { 'b-06': ['b', 'B2'] }),
    brief('other way', 1, { 'b-06': ['b', 'B3'] }),
    brief('larger', 10, { 'b-06': ['b', 'B2'] }),
    brief('a room more', 3, { 'b-06': ['b', 'B2'], 'c-01': ['c', 'C'] }),
    brief('no file', 3, { 'b-06': ['b', 'B2'] }, { after: undefined }),
    brief('big too', 9, big),
  ]
  const of = (shares: Share[], done: string[] = []) => {
    const faster_by = shares.reduce((n, x) => n + x.frames, 0)
    const found = { run: { frames: 100 }, faster_by, done } as unknown as FileHead['ours']
    return sharesOf(known, { shares, run: { frames: 100, at: '' } }, found)!.map((x) => x.within)
  }
  const row = (id: string, rooms: string[], frames = 0, through?: string[]): Share =>
    ({ id, rooms, frames, ...(through && { through }) }) // prettier-ignore
  const [both, one] = [['a-03', 'b-06'], ['b-06']]
  const all = (through?: string[]) => row('big', both, 9, through)
  eq(of([row('early', both), row('late', one), all()]), ['big', 'big', undefined])
  eq(of([all()], ['late']), [undefined, 'big'], 'in there, and not written down at all')
  // A -0f has none. Other keys are another way. More than that one saves cannot be in it.
  for (const id of ['zero', 'other way', 'larger', 'no file'])
    eq(of([row(id, one), all()]), [undefined, undefined], id)
  eq(of([row('a room more', one), all()]), [undefined, undefined], 'only a part of it is in there')
  eq(of([row('early', both), row('big', one, 9)]), [undefined, undefined], 'not all of its rooms')
  eq(
    of([row('late', one), all(), row('big too', both, 9)]),
    [undefined, undefined, undefined],
    'which of them',
  )
  // Rooms of that name are in other chapters too.
  eq(of([row('late', one, 0, ['9S']), all(['9S', '9G'])]), ['big', undefined])
  eq(of([row('late', one, 0, ['9S']), all(['9G'])]), [undefined, undefined])
})
