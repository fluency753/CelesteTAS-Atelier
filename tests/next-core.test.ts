import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  chapterState,
  check,
  clock,
  fastest,
  fingerprints,
  flat,
  gameCheck,
  isWhole,
  mark,
  rooms,
  shared,
  split,
  strange,
  times,
  whichFile,
  type Fingerprint,
  type Update,
  type Version,
} from '../next/core.js'
import { action, book, differs, fromText, match, reach } from '../next/keys.js'
import { here, zone } from '../next/time.js'
import type { Batch, Spot } from '../next/api.js'
import { sameAs } from '../scripts/next-build.js'
import { apply, diff, shape, whole, withOurs } from '../server/next-diff.js'
import { cut, type Track } from '../server/next-routes.js'
import { credited } from '../server/next-view.js'
import { BASELINES, SENDABLE, baseline } from '../next/baselines.js'
import { CHAPTERS, credit, fileRooms, gather, moment } from '../server/next-official.js'
import { at, change, timed, world } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const version = (src: Version['src'], frames: number, more: Partial<Version> = {}): Version => ({
  src,
  kind: '章节计时',
  time: '',
  frames,
  sig: src === 'official' ? 'a' : 'ours',
  real: true,
  base: { sig: 'a' },
  ...more,
})
const official = (frames: number, more = {}) => version('official', frames, more)
const ours = (frames: number, more = {}) => version('atelier', frames, more)

test('the fastest version of a chapter', async (t) => {
  await t.test('ours, when it is faster and passed in the real game', () => {
    const f = fastest([official(100), ours(98)])
    eq([f.best.src, f.behind], ['atelier', false])
  })
  await t.test('the official one as soon as it is faster; ours is kept as history', () => {
    const f = fastest([official(97, { sig: 'b' }), ours(98)])
    eq([f.best.src, f.beaten.length], ['official', 1])
  })
  await t.test('the official one on a tie', () => {
    eq(fastest([official(98), ours(98)]).best.src, 'official')
  })
  await t.test('not one that only passed on the simulator', () => {
    const f = fastest([official(100), ours(95, { real: false }), ours(98)])
    eq([f.best.frames, f.waiting.map((v) => v.frames)], [98, [95]])
  })
  await t.test('never compared across two kinds of timing', () => {
    eq(fastest([official(100), ours(50, { kind: '文件计时' })]).best.src, 'official')
  })
  await t.test('still ours after an official update that is not faster, and marked as behind', () => {
    const f = fastest([official(99, { sig: 'b' }), ours(98)])
    eq([f.best.src, f.behind], ['atelier', true])
  })
})
test('the colour of a chapter', () => {
  const done = { status: 'verified' }
  const lead = { status: 'lead' }
  eq(chapterState([official(100), ours(99)], [done, lead]), 'fast')
  eq(chapterState([official(100)], [lead]), 'lead')
  eq(chapterState([official(100), ours(99, { real: false })], [{ status: 'unverified' }, lead]), 'wait')
  eq(chapterState([official(100)], [{ ...done, sender: 'Kai' }]), 'wait', 'played, but not in our file yet')
  eq(chapterState([official(100)], [{ ...lead, done_by: '1a-r-01' }]), 'none', 'it came true')
  eq(chapterState([official(100), ours(100)], [done]), 'none', 'the official version caught up')
  eq(chapterState([official(100)], []), 'none')
})
test('the result in the real game', () => {
  const tested = { sig: 'a' }
  eq(gameCheck(tested, official(100)), 'yes')
  eq(gameCheck(tested, official(100, { sig: 'b' })), 'not', 'a new official version has not run yet')
  eq(gameCheck({ ...tested, note: 'could not be judged' }, official(100)), 'not')
  eq(gameCheck({ ...tested, failed: true }, official(100)), 'no')
  eq(gameCheck(tested, ours(99)), 'yes')
  eq(gameCheck(tested, ours(99, { real: false })), 'not')
  eq(gameCheck(tested, ours(99, { real: false, failed: true })), 'no')
})
test('what an official update means for a change', () => {
  const change = {
    frames: 3,
    before: [['b', 'old']] as Fingerprint[],
    after: [['b', 'ours']] as Fingerprint[],
  }
  const update = (d: number, rooms: string[]): Update => ({ date: '', who: '', commit: '', d, rooms })
  const now = (h: string): Fingerprint[] => [
    ['a', 'x'],
    ['b', h],
  ]
  eq(mark(change, now('old'), [update(-5, ['a'])]), null, 'another room')
  const same = mark(change, now('ours'), [update(-3, ['b'])])!
  eq([same.kind, same.same], ['has', true], 'the same keys')
  const own = mark(change, now('z'), [update(-3, ['b'])])!
  eq([own.kind, own.same], ['has', undefined], 'saved as much there, another way')
  eq(mark(change, now('z'), [update(0, ['b'])])!.kind, 'moved', 'rewritten without saving')
  eq(mark(change, now('z'), [update(-9, ['a', 'b'])])!.kind, 'moved', 'not only this room')
  const found = { ...update(-3, ['a', 'b']), commit: 'c1' }
  const told = mark({ ...change, taken: 'c1' }, now('z'), [found, update(0, ['b'])])!
  eq([told.kind, told.told, told.update], ['has', true, found], 'somebody looked into it')

  // Two rooms, and the official version did only the first of them.
  const both = {
    frames: 3,
    before: [['a', 'x'], ['b', 'old']] as Fingerprint[], // prettier-ignore
    after: [['a', 'our'], ['b', 'ours']] as Fingerprint[], // prettier-ignore
    taken: 'c2',
  }
  const today = (a: string, b: string): Fingerprint[] => [['a', a], ['b', b]] // prettier-ignore
  const half = { ...update(-1, ['a']), commit: 'c2' }
  const part = mark(both, today('y', 'old'), [half])!
  eq([part.kind, part.rooms, part.update], ['part', ['a'], half])
  eq(mark({ ...both, taken: undefined }, today('y', 'old'), [half])!.kind, 'moved', 'nobody gave it up')
  eq(mark(both, today('y', 'z'), [half, update(-2, ['b'])])!.kind, 'has', 'and later the other one')
  eq(mark(both, today('y', 'old'), [{ ...half, d: -3 }])!.kind, 'has', 'as much in one room as here in two')
})

const lines = (text: string) => split(text).map((l, i) => [l, 'x.tas', i + 1] as [string, string, number])
test('rooms of a file', () => {
  const [a, b] = ['#lvl_a\n 5,R,J\n 5,J,R\n\n#lvl_b\n 3,L', '#lvl_a\n10,J,R\n#note\n#lvl_b\n1,L\n2,L'].map(
    (t) => fingerprints(rooms(lines(t))),
  )
  eq(a, b, 'spacing, notes, split lines and the order of keys do not count')
  const twice = rooms(lines('#lvl_a\n1,R\n#lvl_b\n1,L\n#lvl_a\n2,R'))
  eq(
    twice.map((r) => [r.id, r.n]),
    [
      ['a', 1],
      ['b', 1],
      ['a#2', 2],
    ],
  )
  const loop = rooms(lines('#lvl_a\nRepeat 3\n2,R\nRepeat 2\n1,L\nEndRepeat\nEndRepeat'))
  eq(loop[0].n, 12)
  const read = flat(split('#lvl_a\n1,R\nRead,part,from,to\n2,L'), {
    'part.tas': split('9,X\n#from\n#lvl_p\n4,U\n#to\n9,X'),
  })
  eq(
    rooms(read).map((r) => [r.id, r.n, r.file, r.line]),
    [
      ['a', 1, '', 2],
      ['p', 6, 'part.tas', 4],
    ],
  )
})
test('a file in a folder reads the ones next to it and those one folder up', async () => {
  const files: Record<string, string> = {
    '202/1BG.tas': '#lvl_a\n1,R\nRead,../1B,x\nRead,more',
    '1B.tas': '#lvl_a\n9,L\n#x\n2,R\nRead,part',
    'part.tas': '3,U\nRead,1B,y', // goes round in a circle
    '202/more.tas': '4,D',
  }
  const text = (await gather('202/1BG.tas', async (path) => files[path] ?? null))!
  eq(Object.keys(text.reads).sort(), ['1B.tas', '202/more.tas', 'part.tas'])
  eq(
    flat(text.lines, text.reads, '202/1BG.tas').map(([line, file, n]) => [line, file, n]),
    [
      ['#lvl_a', '202/1BG.tas', 1],
      ['1,R', '202/1BG.tas', 2],
      ['#x', '1B.tas', 3],
      ['2,R', '1B.tas', 4],
      ['3,U', 'part.tas', 1],
      ['Read,1B,y', 'part.tas', 2],
      ['4,D', '202/more.tas', 1],
    ],
  )
  const alone = (await gather('202/1BG.tas', async (path) => files[path] ?? null, true))!
  eq(alone, { lines: files['202/1BG.tas'].split('\n'), reads: {} })
})
test('the list of files: every address and every path once, and chapters keep theirs', () => {
  eq(BASELINES.length, 103)
  for (const of of [(b: { id: string }) => b.id.toLowerCase(), (b: { path: string }) => b.path])
    eq(new Set(BASELINES.map(of as (b: object) => string)).size, 103)
  for (const { id } of BASELINES) assert.match(id.toLowerCase(), /^[a-z0-9]+(-[a-z]+)*$/)
  eq(
    BASELINES.filter((b) => b.kind === 'side').map((b) => [b.id, b.path, b.of]),
    CHAPTERS.map((id) => [id, id + '.tas', id]),
  )
  const some = ['3sHc', '1dg', '4cg', '9g', '1sh0g', '4sh1'].map(baseline)
  eq(
    some.map((b) => [b!.id, b!.path, b!.of, b!.trip]),
    [
      ['3SHC', '3SHC.tas', '3A', undefined],
      ['1DG', '202/1DG.tas', '1A', undefined],
      ['4CG', '202/4CG.tas', '4C', undefined],
      ['9G', '202/9G.tas', '9', undefined],
      ['1SH0G', '202/1SH0G.tas', '1A', '1/3'],
      ['4SH1', '4SH1.tas', '4A', '2/2'],
    ],
  )
  // In the folder of the golden runs, without a golden berry.
  eq(
    BASELINES.filter((b) => b.kind === 'collect' && b.path.startsWith('202/')).map((b) => b.id),
    ['1SH0G', '2SHCG', '3SHCG', '4SHCG', '5SHCG', '7SHCG', '8SCG'],
  )
  eq([baseline('any')?.path, baseline('any')?.of], ['0 - Any%.tas', undefined])
})
test('who did it: the name in the title, unless that is where it was taken from', () => {
  const said = (title: string, author = 'Bo') => credit(title, author)
  eq(said('-3f 7S.tas (8:46.677) from Marlin Q.'), 'Marlin Q.')
  eq(said('-2f 2A from Ann, Cy & me'), 'Ann, Cy & Bo')
  eq(said('-9f 5S from tong, improvements for 1.4 from me'), 'tong, improvements for 1.4 from Bo')
  for (const title of ['-3f 7S from any%', 'Removed heart from 3A', 'from comment time to FileTime', 'x'])
    eq(said(title), 'Bo', title)
  eq(said('Updated 7 fullgame files', 'some-tracker[bot]'), '')
  eq(said('-1f 1B.tas from Di', 'some-tracker[bot]'), 'Di')
})
test('a file handed in is compared with the version it was made from', async () => {
  const repo = world()
  const { chapters } = await repo.record()
  const known = CHAPTERS.map((id) => fileRooms(id, chapters[id].now))
  for (const id of CHAPTERS) {
    const { lines: l, reads } = await repo.textAt(repo.head, id + '.tas')
    const now = rooms(flat(l, reads, id + '.tas'))
    eq(whichFile(l, known).id, id)
    const k = check(l.join('\n'), { ...chapters[id].now, rooms: now }, chapters[id].history, reads)
    eq([k.current, k.yours.length, k.saved], [true, 0, 0], id)
  }
  const text = repo.at(repo.head, '1A.tas')!
  const old = repo.at(repo.commits[0].sha, '1A.tas')!
  const now = { ...chapters['1A'].now, rooms: rooms(lines(text)) }
  const line = split(text)[2].trim()
  const mine = check(change(text, [[line, ['1,R', line]]], 2), now, chapters['1A'].history, {})
  eq([mine.current, mine.yours.map((r) => r.id), mine.saved], [true, ['r-01'], 2])
  const late = check(change(old, [[line, ['1,R', line]]], 2), now, chapters['1A'].history, {})
  eq([late.current, late.base!.date, late.yours.map((r) => r.id)], [false, '2030-01-01T12:00:00Z', ['r-01']])
  eq(late.moved, ['r-02'], 'the room the official version changed later')
  for (const bad of ['', 'hello', '1,R\n2,L\n', '#lvl_zz\n 10,R\n'])
    eq(whichFile(split(bad), known), { id: null, near: [] })
  eq(strange(['  10,R', 'EvalLua, x = 1', '#note', 'Read,5S'], ['read']), [[2, 'EvalLua, x = 1']])
})

test('which of ours a file was made from, when the first official versions had hardly a room', async () => {
  const name = '9S.tas'
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'].map((r) => 'm-' + r)
  const all = (less: Record<string, number>) =>
    timed(ids.map((r, i): [string, string[]] => [r, [`${20 + i},R`, `${30 + i - (less[r] ?? 0)},L`]]))
  const repo = world()
  repo.commit('Begun', { [name]: timed([['m-a', ['20,R', '30,L']]]) }, at(2))
  repo.commit('All of it', { [name]: all({}) }, at(3))
  const { now, history } = (await repo.record()).chapters['9S']
  const own = all({ 'm-b': 1, 'm-c': 1, 'm-d': 1, 'm-e': 1 })
  const keys = (text: string) => fingerprints(rooms(flat(split(text))))
  const { time, frames } = times(split(own))['章节计时']!
  const ours = { sha: 'x', name, time, frames, timing: now.kind, commit: now.commit, rooms: keys(own) }
  const today = { ...now, rooms: rooms(flat(split(all({})))) }
  // It has the only room of the first version as that had it, and two others than ours.
  const made = (less: Record<string, number>) => check(all(less), today, history, {}, [ours])
  const on = made({ 'm-b': 1, 'm-c': 2, 'm-d': 2, 'm-e': 1 })
  eq([on.from?.sha, on.yours.map((r) => r.id)], ['x', ['m-c', 'm-d']])
  // With a single change of ours it was made from the official one, as before.
  const off = made({ 'm-b': 1 })
  eq([off.from, off.base?.commit, off.yours.map((r) => r.id)], [undefined, now.commit, ['m-b']])
})
test('a file that is read back by the one it reads', () => {
  const file = (a: number, b: number) => split(`#lvl_a\n  ${a},R\n   5,J\n\n#lvl_b\n  ${b},L\n\nRead,9,End\n`)
  const [official, ours, theirs] = [file(20, 30), file(18, 30), file(18, 27)]
  const reads = { '9.tas': split('#Begin\nRead,9S,lvl_a,lvl_b\n#End\n   7,D\n'), '9S.tas': official }
  const f = { name: '9S.tas', lines: official, reads }
  const on = withOurs(f, ours)
  const blocks = diff(on, theirs)
  eq(blocks.map((b) => [b.room, b.file, b.old, b.new]), [['b', '9S.tas', ['30,L'], ['27,L']]]) // prettier-ignore
  eq(shape(on, blocks).rooms, ['b'])
  eq(apply(on, blocks).lines.map((l) => l.trim()), theirs.map((l) => l.trim())) // prettier-ignore
  eq(withOurs({ ...f, reads: {} }, ours).reads, {})
})
test('one label twice in a row', () => {
  const ids = (text: string) => rooms(flat(split(text))).map((r) => [r.id, r.n])
  eq(ids('#lvl_a\n#lvl_a\n  5,R\n'), [['a', 5]])
  eq(ids('#lvl_a\n# wait\n\n#lvl_a\n  5,R\n'), [['a', 5]])
  eq(ids('#lvl_a\n  2\n#lvl_a\n  5,R\n'), [['a', 2], ['a#2', 5]]) // prettier-ignore
  eq(ids('#lvl_a\n  0\n#lvl_a\n  5,R\n'), [['a', 0], ['a#2', 5]], 'two, though nobody waits') // prettier-ignore
})
test('which file it is, without its name', async () => {
  const repo = world()
  const parts = (keys: string, n: number) =>
    ['a', 'b', 'c', 'd', 'e'].map((r, i): [string, string[]] => [
      r + '-00',
      [`${n + i},${keys}`, `${n + 9 - i},R,J`, '3,U'],
    ])
  const main = timed(parts('R', 20))
  // The same labels with other keys, and a golden run that reads all but one room of the first.
  const golden =
    'console load 4\n#Start\n  36\n\nRead,../4A,lvl_a-00,lvl_c-00\n#lvl_c-00\n  33,R,K\n\n' +
    `Read,../4A,lvl_d-00\nFileTime: ${clock(300)}(300)\n`
  const files = { '4A.tas': main, '4SH0.tas': timed(parts('L', 50)), '202/4AG.tas': golden }
  repo.commit('More', files, at(3))
  const { chapters } = await repo.record()
  const known = SENDABLE.filter((id) => chapters[id]).map((id) => fileRooms(id, chapters[id].now))
  const which = (text: string, name?: string) => whichFile(split(text), known, name)
  for (const id of ['4A', '4SH0', '4AG', '3A', '3HC', '3AG', '2BG', '1D', '9NMG', '5S', '5A'])
    eq(which(repo.at(repo.head, baseline(id)!.path)!, 'x.tas').id, id)
  // One room played another way is still the same file, whatever it is called.
  eq(which(main.replace(' 21,R', ' 19,R'), '4SH0.tas').id, '4A')
  // With everything written out that it reads.
  const { lines: own, reads } = await repo.textAt(repo.head, '202/4AG.tas')
  const open = flat(own, reads, '202/4AG.tas').map((l) => l[0])
  eq(whichFile(open, known).id, '4AG')
  // Ours plays rooms of that other file in a way of its own, and so does whoever has them from there.
  const better = (text: string) =>
    ['21', '22', '23'].reduce((t, n) => t.replace(`${n},R`, `${+n - 9},R`), text)
  const rooms4A = rooms(flat(split(better(main))))
  const with4A = known.map((f) => (f.id === '4A' ? { ...f, ours: fingerprints(rooms4A.slice(1, 4)) } : f))
  eq(whichFile(split(better(open.join('\n'))), with4A).id, '4AG')
  // Every room another way: only the labels are left, and several files have those.
  const other = timed(parts('D', 70))
  eq([which(other).id, [...which(other).near].sort()], [null, ['4A', '4SH0']])
  eq(which(other, '4sh0.TAS').near[0], '4SH0', 'then what it is called comes first')
  // A whole run is none of them.
  eq(isWhole(split(repo.at(repo.head, '0 - Any%.tas')!)), true)
  for (const { path } of known) eq(isWhole(split(repo.at(repo.head, path)!)), false, path)
})

test('times are kept in UTC and shown by the clock of the reader', () => {
  eq(moment('2030-01-05T15:12:17-07:00'), '2030-01-05T22:12:17Z')
  // Without an offset it is what a clock in the eastern US said: in winter, in summer, around the change.
  eq(moment('2030-01-05T16:04:11'), '2030-01-05T21:04:11Z')
  eq(moment('2030-07-01T00:30:00'), '2030-07-01T04:30:00Z')
  eq(moment('2030-03-10T01:59:59'), '2030-03-10T06:59:59Z')
  eq(moment('2030-03-10T03:00:00'), '2030-03-10T07:00:00Z')
  eq(moment('2030-11-03T02:00:00'), '2030-11-03T07:00:00Z')
  const { TZ } = process.env
  const at = '2030-01-05T04:30:07Z'
  for (const [place, day, time, away] of [
    ['America/New_York', '2030-01-04', '23:30:07', 'UTC−5'],
    ['Asia/Shanghai', '2030-01-05', '12:30:07', 'UTC+8'],
    ['Asia/Kathmandu', '2030-01-05', '10:15:07', 'UTC+5:45'],
    ['UTC', '2030-01-05', '04:30:07', 'UTC+0'],
  ]) {
    process.env.TZ = place
    eq(here(at), [day, time], place)
    assert.ok(zone(new Date(at)).endsWith(away), zone(new Date(at)))
  }
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
})

test('a place is recognised by where it is, whatever is pressed there now', () => {
  const spot = (rooms: string, frames: number, keys: string, part?: string) => ({
    rooms: rooms.split(' '),
    part,
    frames,
    after: rooms.split(' ').map((r): Fingerprint => [r, keys]),
  })
  const before = [
    { id: 'one', ...spot('a', 1, 'k1') },
    { id: 'two-1', ...spot('b', 2, 'k2', '前一处') },
    { id: 'two-2', ...spot('b', 1, 'k3', '后一处') },
    { id: 'wide', ...spot('c d', 1, 'k4') },
  ]
  eq(sameAs([spot('a', 1, 'n1')], before), ['one'], 'other keys')
  eq(sameAs([spot('a', 3, 'n1')], before), ['one'], 'better keys')
  eq(sameAs([spot('b', 1, 'n3', '后一处'), spot('b', 2, 'n2', '前一处')], before), ['two-2', 'two-1'])
  eq(
    sameAs([spot('b', 1, 'n3')], before),
    ['two-2'],
    'the other one in the room is gone, and so is the label',
  )
  eq(sameAs([spot('d', 1, 'n4')], before), ['wide'], 'one of its two rooms is enough')
  eq(sameAs([spot('c', 1, 'n4'), spot('d', 1, 'n5')], before), [undefined, undefined], 'which of the two?')
  eq(sameAs([spot('c d e', 3, 'n4')], before), ['wide'], 'it took in one more room')
  eq(sameAs([spot('a c d', 3, 'n4')], before), [undefined], 'it took in two of them')
  eq(sameAs([spot('d e', 3, 'n4')], before), [undefined], 'one of its rooms is left out')
  eq(sameAs([spot('d', 0, 'n4')], before), ['wide'], 'the official version has the other room by now')
  eq(sameAs([spot('a', 1, 'n1'), spot('a', 1, 'k1')], before), [undefined, 'one'], 'the same keys come first')
  eq(sameAs([spot('a', 1, 'k1', '前一处'), spot('a', 1, 'n1', '后一处')], before), ['one', undefined])
  eq(sameAs([spot('e', 1, 'k1')], before), [undefined], 'another room')
})

test('the lines a change replaces', () => {
  const main = '#lvl_a\n1,R\n2,L\n3,U\n\nRead,part,Start,End\n#lvl_z\n7,R\n8,L\nChapterTime: 0:00.357(21)'
  const files = {
    name: 'x.tas',
    lines: split(main),
    reads: { 'part.tas': split('#Start\n#lvl_p\n4,D\n5,R\n#End') },
  }
  const one = main.replace('2,L', '1,L,J').replace('(21)', '(20)').replace('0:00.357', '0:00.340')
  const [b, ...none] = diff(files, split(one))
  eq([b.room, b.file, b.from, b.to, b.old, b.new, none], ['a', 'x.tas', 3, 3, ['2,L'], ['1,L,J'], []])
  eq(apply(files, [b]).lines[2], '   1,L,J')
  eq(whole(files, [b], 21, 20).join('\n'), one.replace('1,L,J', '   1,L,J'))
  // A change inside a file that is read: our file has it opened, the block names the right file.
  const open = main.replace('Read,part,Start,End', '#Start\n#lvl_p\n4,D\n3,R\n#End')
  const inside = diff(files, split(open))
  eq(
    inside.map((x) => [x.room, x.file, x.from, x.old, x.new]),
    [['p', 'part.tas', 4, ['5,R'], ['3,R']]],
  )
  assert.match(whole(files, inside, 21, 19).join('\n'), /#lvl_p\n4,D\n {3}3,R/)
  // It can also keep the Read for the part before, and open only the rest.
  const two = { ...files, reads: { 'part.tas': split('#Start\n#lvl_p\n4,D\n5,R\n#lvl_q\n6,U\n#End') } }
  const rest = main.replace('Read,part,Start,End', 'Read,part,Start,lvl_q\n\n#lvl_q\n5,U\n#End')
  eq(
    diff(two, split(rest)).map((x) => [x.room, x.file, x.from, x.old, x.new]),
    [['q', 'part.tas', 6, ['6,U'], ['5,U']]],
  )
  // Or for the part behind. The label of that room is then there twice, before the Read and inside it.
  const first = main.replace('Read,part,Start,End', '#lvl_p\n4,D\n3,R\n2\n\n#lvl_q\nRead,part,lvl_q,End')
  eq(
    diff(two, split(first)).map((x) => [x.room, x.file, x.from, x.old, x.new]),
    [['p', 'part.tas', 4, ['5,R'], ['3,R', '2']]],
  )
  assert.throws(() => apply(files, [{ ...b, from: 4, to: 4 }]), /BLOCK_DOES_NOT_FIT/)

  // A room can begin in one file and go on in the middle of another, where no label of a room stands. All its new keys
  // go where it begins and its lines in the other file go, all but the one the Read looks for.
  const half = {
    name: 'gold/x.tas',
    lines: split('#lvl_a\n1,R\n2,L\nRead,../part,Here,lvl_z\n#lvl_z\n7,R\nChapterTime: 0:00.357(21)'),
    reads: { 'part.tas': split('#lvl_a\n1,R\n5,J\n#Here\n4,D\n5,R\n#lvl_q\n2,U\n#lvl_z\n9,U') },
  }
  const alone = split('#lvl_a\n1,R\n1,L\n3,D\n5,R,J\n#lvl_q\n2,U\n#lvl_z\n7,R\nChapterTime: 0:00.340(20)')
  const torn = diff(half, alone)
  eq(
    torn.map((x) => [x.room, x.file, x.from, x.to, x.new]),
    [
      ['a', 'gold/x.tas', 3, 3, ['1,L', '3,D', '5,R,J']],
      ['a', 'part.tas', 5, 6, []],
    ],
  )
  eq(shared(torn, half.name), ['part.tas'])
  // Also where all of it is in the file that is read, and not where it is in its own.
  eq(shared(inside, files.name), ['part.tas'])
  eq(shared([b], files.name), [])
  const keysOf = (f: typeof half) => fingerprints(rooms(flat(f.lines, f.reads, f.name)))
  eq(keysOf(apply(half, torn) as typeof half), fingerprints(rooms(flat(alone))))
  // The file to download has it all, also when the official one stands in a folder of its own.
  eq(fingerprints(rooms(flat(whole(half, torn, 21, 20)))), fingerprints(rooms(flat(alone))))
  // The same when it begins in the file that is read and goes on in this one.
  const back = {
    ...half,
    lines: split('Read,../part,lvl_a,Here\n4,L\n3,U\n#lvl_z\n7,R\nChapterTime: 0:00.357(21)'),
  }
  const mine = split('#lvl_a\n1,R\n4,J\n3,L\n2,U\n#lvl_z\n7,R\nChapterTime: 0:00.340(20)')
  eq(keysOf(apply(back, diff(back, mine)) as typeof half), fingerprints(rooms(flat(mine))))
  eq(fingerprints(rooms(flat(whole(back, diff(back, mine), 21, 20)))), fingerprints(rooms(flat(mine))))

  // Lines that are only added come with the line before them, or the one after them right behind a label.
  const add = (from: string, to: string) =>
    diff(files, split(main.replace(from, to))).map((x) => [x.from, x.to, x.old, x.new])
  eq(add('2,L', '2,L\n1,J'), [[3, 3, ['2,L'], ['2,L', '1,J']]])
  eq(add('3,U', '3,U\nUnsafe'), [[4, 4, ['3,U'], ['3,U', 'Unsafe']]])
  eq(add('1,R', '1,J\n1,R'), [[2, 2, ['1,R'], ['1,J', '1,R']]])
  // Whatever is added or taken away inside the rooms, the blocks give the same keys again.
  const small = split('#lvl_a\n5,R\n3,J\n\n#lvl_b\n7,L\n\n2\n#lvl_c\n4,R\n\nChapterTime: 0:00.357(21)')
  const f = { name: 'x.tas', lines: small, reads: {} }
  const prints = (lines: string[]) => fingerprints(rooms(flat(lines, {}, 'x.tas')))
  for (let i = 1; i < small.length; i++)
    for (let j = i; j < small.length; j++)
      for (const [x, y] of [
        ['1,R,J', '9'],
        ['Unsafe', ''],
        ['# words', '1,U'],
      ])
        // prettier-ignore
        for (const less of [0, 1]) {
          if (less && /lvl|Time/.test(small[j])) continue
          const mine = [...small.slice(0, i), x, ...small.slice(i, j), y, ...small.slice(j + less)]
          eq(prints(apply(f, diff(f, mine)).lines), prints(mine), JSON.stringify(mine))
        }
})

test('a route is cut at the doors, and each piece knows its lines', () => {
  const text = '#lvl_a\n4,R\n2,R,J\n#lvl_b\n3,L\n3,L,X\n#lvl_c\n12,U'
  const l = lines(text)
  const row = (c: string) => c.repeat(18)
  const track = {
    n: 18,
    tas展开后行数: 24,
    段: [{ 行: [0, 17] }],
    房间: [
      ['a', 0, 6],
      ['b', 7, 17],
    ],
    行号: [
      [0, 0],
      [9, 7],
    ],
    // Two frames the pause command adds: they belong to no line.
    插入: [[7, 2]],
    事件: [[5, 'room', 'b']],
    t: row('1'),
    px: [100, ...Array(17).fill(1)],
    py: [50, ...Array(17).fill(0)],
    sx: Array(18).fill(0.25),
    sy: Array(18).fill(0),
    vx: Array(18).fill(60),
    vy: Array(18).fill(0),
    st: [
      [0, 'Normal'],
      [8, 'Dash'],
    ],
    d: row('1'),
    g: row('1'),
    f: row('1'),
    boxes: [[8, 11, -4, -11, 8, 9, -4, -11]],
    bx: [[0, 0]],
    pn: { j: row('0'), jk: [[4, '地面跳']], s: [[0, 110]] },
    mv: {
      b: {
        'Block#3': {
          s: [
            [0, 5, 5],
            [9, 6, 5],
          ],
          e: 12,
        },
      },
    },
  } as unknown as Track
  const { visits, labels, without } = cut(track, l, new Map())
  eq(
    visits.map((v) => [v.name, v.body.px.length, v.body.px[0]]),
    [
      ['a', 6, 100],
      ['b', 11, 107],
    ],
    'a visit ends on the frame the next room begins',
  )
  eq(visits[1].body.st, [
    [1, 'Normal'],
    [10, 'Dash'],
  ])
  eq(visits[1].body.mv['Block#3'], [
    [0, 5, 5],
    [2, 6, 5],
  ])
  eq(visits[1].body.gone, { 'Block#3': 5 })
  eq(visits[1].body.runs[0], [1, -1], 'a frame nobody pressed')
  eq(labels, { a: 0, b: 1, c: 1 })
  eq(without, [], 'eight frames are not worth a note')
  const long = lines(text.replace('12,U', '40,U'))
  const more = cut({ ...track, tas展开后行数: 52, 行号: [[0, 0]] } as Track, long, new Map())
  eq(more.without, [], 'the end of a room that was begun does not count either')
  assert.throws(() => cut({ ...track, tas展开后行数: 5 } as Track, l, new Map()), /ROUTE_DOES_NOT_FIT/)
})

test('keys in words, and how two versions line up', () => {
  eq(action('R,D,X'), '右下，冲刺1')
  eq(action('F,45.5,0.7,J'), '摇杆 45.5 度，跳1')
  eq(action('AL,G'), '只管冲刺方向：左，抓1')
  eq(action(''), '不按')
  const a = fromText(['3,R', '2,R,J', '4,L'])
  const b = fromText(['3,R', '1,R,J', '4,L'])
  eq([a.count, a.rows[1]], [10, { text: '2,R,J', start: 3, end: 5 }])
  eq([...match(a.keys, b.keys).b], [0, 1, 2, 3, 5, 6, 7, 8])
  eq([...match(a.keys, b.keys).a], [0, 1, 2, 3, -1, 4, 5, 6, 7])
})

test('which lines differ: keys, and commands between them', () => {
  /** Those of both sides that are not on the other one. */
  const both = (x: string[], y: string[]) => {
    const [a, b] = [fromText(x), fromText(y)]
    const m = match(a.keys, b.keys)
    const only = (rows: string[], is: boolean[]) => rows.filter((_, i) => is[i])
    return [only(x, differs(a, b, [m.a, m.b])), only(y, differs(b, a, [m.b, m.a]))]
  }
  const wait = (n: number) => ['5,R', `SkipInput,${n}`, '2,L']
  eq(both(wait(3), wait(6)), [['SkipInput,3'], ['SkipInput,6']], 'the keys around them are the same')
  eq(both(wait(3), ['5,R', 'skipinput, 3', '2,L']), [[], []], 'only written in another way')
  eq(both(wait(3), ['5,R', '2,L']), [['SkipInput,3'], []], 'one side does not have it')
  eq(both(wait(3), ['5,R', '2,L', 'SkipInput,3']), [['SkipInput,3'], ['SkipInput,3']], 'at another place')
  eq(both(['5,R', '# here', '', '***', '2,L'], ['5,R', '2,L']), [[], []], 'these do nothing')
  eq(both(['5,R', '1', '2,L'], ['5,R', '0', '2,L']), [['1'], ['0']], 'no wait any more')
  eq(both(['5,R', '0', '2,L'], ['5,R', '0', '2,L']), [[], []], 'nor was there one')
  // The keys before or after it are others. It is the same one still, wherever its frame is by now.
  eq(both(['Set,A,1', ...wait(3)], ['Set,A,1', '4,R', 'SkipInput,3', '2,L']), [['5,R'], ['4,R']])
  eq(both(['5,R', 'Set,A,1', '9,U', '2,L'], ['5,R', 'Set,A,1', '9,D', '2,L']), [['9,U'], ['9,D']])
  eq(both(['1,U', 'Set,A,1', '1,U'], ['1,D', 'Set,A,1', '1,D']), [
    ['1,U', '1,U'],
    ['1,D', '1,D'],
  ])
  eq(
    both(['Set,A,1', 'Set,A,2', '2,L'], ['Set,A,2', 'Set,A,1', '2,L']),
    [['Set,A,2'], ['Set,A,1']],
    'the order counts',
  )
  // Every one there stands for one here.
  eq(both(['5,R', 'Set,A,1', 'Set,A,1'], ['5,R', 'Set,A,1']), [['Set,A,1'], []])
})

test('what she never got to is neither the same nor different', () => {
  /** The same lines, of which only the first frames were pressed. */
  const dies = (lines: string[], frames: number) => {
    const { b, put } = book(lines)
    for (const [i, line] of lines.entries()) {
      const [n, ...keys] = line.split(',')
      if (!(+n > 0) || !frames) continue
      put(i, Math.min(+n, frames), keys.join(','))
      frames -= Math.min(+n, frames)
    }
    return b
  }
  /** What is different on both sides, and how many lines there are at the end that she never got to. */
  const both = (x: string[], y: string[], frames: number, turned = false) => {
    const sides = turned ? [dies(y, frames), fromText(x)] : [fromText(x), dies(y, frames)]
    const [a, b] = sides
    const till = reach(a, b, turned ? [true, false] : [false, true])
    const m = match(a.keys.slice(0, till.frames[0]), b.keys.slice(0, till.frames[1]))
    const out = [
      [a, differs(a, b, [m.a, m.b], till.rows), till.rows[0]] as const,
      [b, differs(b, a, [m.b, m.a], [till.rows[1], till.rows[0]]), till.rows[1]] as const,
    ].map(([s, is, n]) => [s.rows.flatMap((r, i) => (is[i] ? [r.text] : [])), s.rows.length - n])
    return turned ? out.reverse() : out
  }
  const ours = ['5,R', '3,J', '10,L', '# there', '2,X', '9']
  const lead = ['4,R', ...ours.slice(1)]
  for (const turned of [false, true]) {
    const here = (...a: [string[], string[], number]) => both(...a, turned)
    const only = [[['5,R'], 3], [['4,R'], 3]] // prettier-ignore
    eq(
      here(ours, lead, 13),
      only,
      'the line on which she dies is the same in both, the comment is not one of them',
    )
    eq(here(ours, lead, 17), only, 'at the end of a line')
    eq(here(ours, lead, 24), [[['5,R'], 0], [['4,R'], 0]], 'on the last line') // prettier-ignore
    eq(here(ours, lead, 5), [[['5,R'], 4], [['4,R'], 4]]) // prettier-ignore
    eq(here(ours, ['4,R', '2,J', ...ours.slice(2)], 5), [[['5,R', '3,J'], 4], [['4,R', '2,J'], 4]]) // prettier-ignore
    // The lead has other keys after that too, and nobody knows what they do.
    eq(here(ours, ['4,R', '3,J', '10,L', '4,X', '7'], 13), [[['5,R'], 3], [['4,R'], 2]]) // prettier-ignore
    eq(here([...ours, 'Set,A,1', '1'], [...lead, 'Set,A,1', '1'], 13), [[['5,R'], 5], [['4,R'], 5]], 'a command') // prettier-ignore
  }
  const [a, b] = [fromText(ours), fromText(lead)]
  eq(reach(a, b, [false, false]), { rows: [6, 6], frames: [29, 28] }, 'both get out of the room')
})

test('the times of what came in follow on from each other in the order in which it is told', () => {
  const time = (frames: number) => ({ time: clock(frames), frames })
  const spot = (id: string, frames: number, chapter = '6A'): Spot => ({
    id,
    chapter,
    rooms: ['r-01'],
    frames,
    status: 'verified',
    by: ['Ada'],
  })
  const batch = (day: number, add: Spot[], files: [string, number, number][] = []): Batch => ({
    ...{ at: at(day), by: 'Ada', add, change: [], gone: [] },
    files: files.map(([chapter, was, now]) => ({ chapter, was: time(was), now: time(now) })),
  })
  const from = (day: number, e: Spot): Batch => ({ ...batch(day, [e]), by: 'Lin', sent: true })
  const [first, second, third] = [spot('first', 1), spot('second', 1), spot('third', 2)]
  const [ours, both] = [spot('ours', 3), spot('both', 2)]
  /** What is told of a chapter, the newest first. */
  const line = (list: Batch[], chapter = '6A') =>
    list.flatMap((b) => {
      const f = b.files.find((f) => f.chapter === chapter)
      if (f) eq([f.was, f.now], [time(f.was.frames), time(f.now.frames)])
      return f ? [[b.add.map((e) => e.id).join(' '), f.was.frames, f.now.frames]] : []
    })
  const told = (syncs: Batch[], sent: Batch[]) => {
    const before = structuredClone([syncs, sent])
    const list = credited(syncs, sent)
    eq([syncs, sent], before, 'nothing that was read is changed')
    eq(
      list.map((b) => b.at),
      list
        .map((b) => b.at)
        .sort()
        .reverse(),
    )
    return list
  }

  // The one that was sent in first got into our file last.
  const start = batch(1, [ours], [['6A', 100, 97], ['5A', 50, 48]]) // prettier-ignore
  const late = [batch(6, [first], [['6A', 96, 95]]), batch(5, [second], [['6A', 97, 96]]), start]
  const sent = [from(3, second), from(2, first)]
  const list = told(late, sent)
  eq(line(list), [['second', 96, 95], ['first', 97, 96], ['ours', 100, 97]]) // prettier-ignore
  eq(line(list, '5A'), [['ours', 50, 48]])
  eq(list.map((b) => [b.at, b.by]), [[at(3), 'Lin'], [at(2), 'Lin'], [at(1), 'Ada']]) // prettier-ignore
  // One of ours from the time between them stands between them.
  const more = batch(4, [both], [['6A', 97, 95]])
  const now = [batch(6, [first], [['6A', 94, 93]]), batch(5, [second], [['6A', 95, 94]]), more, start]
  eq(line(told(now, [from(5, second), from(2, first)])), [
    ['second', 94, 93],
    ['both', 96, 94],
    ['first', 97, 96],
    ['ours', 100, 97],
  ])
  // Two of them and one of ours came in with one sync, and one that is not in there yet has no times.
  const once = [batch(6, [first, both, third], [['6A', 97, 92]]), start]
  eq(line(told(once, [from(5, spot('waits', 1)), from(4, third), from(3, first)])), [
    ['both', 94, 92],
    ['third', 96, 94],
    ['first', 97, 96],
    ['ours', 100, 97],
  ])

  // Our file got slower: something in it did not hold.
  const slower = [batch(3, [first], [['6A', 98, 97]]), batch(2, [], [['6A', 97, 98]]), start]
  eq(line(told(slower, [])), [['first', 98, 97], ['', 97, 98], ['ours', 100, 97]]) // prettier-ignore
  // The official version was faster for a while. That is where the line has a gap.
  const beaten = [batch(6, [first, both], [['6A', 90, 87]]), start]
  eq(line(told(beaten, [from(2, first)])), [['both', 89, 87], ['first', 90, 89], ['ours', 100, 97]]) // prettier-ignore
  const alone = [batch(6, [first], [['6A', 90, 89]]), batch(5, [], [['5A', 48, 47]]), start]
  eq(line(told(alone, [from(3, first)])), [['first', 90, 89], ['ours', 100, 97]]) // prettier-ignore
  eq(line(told(alone, [from(3, first)]), '5A'), [['', 48, 47], ['ours', 50, 48]]) // prettier-ignore
})
