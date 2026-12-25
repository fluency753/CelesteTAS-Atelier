// What happens to our changes when the official version catches up: all of one, a part of it, or a whole chapter.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ChapterPage, Index, OurStep, Page, Updates } from '../next/api.js'
import { split } from '../next/core.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused, build, type Extra } from '../scripts/next-build.js'
import { describe, fileOf, load, look, missing, plan, total, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS } from '../server/next-official.js'
import { EXTRA, at, change, folder, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

test('the official version catches up, and nobody has to write anything down', async (t) => {
  const repo = world()
  const rooms = [1, 2, 3, 4, 5].map((n): [string, string[]] => ['r-0' + n, [`${20 + n},R`, `${10 + n},R,J`]])
  repo.commit('More rooms', { '6C.tas': timed(rooms), '8C.tas': timed(rooms) }, at(1))
  /** The first line of these rooms a frame shorter. Another way of it: with one more key held. */
  const faster = (text: string, names: string[], key = '') => {
    const lines = split(text)
    const edits = names.map((room): [string, string[]] => {
      const line = lines[lines.indexOf('#lvl_' + room) + 1].trim()
      return [line, [line.replace(/^\d+/, (n) => String(+n - 1)) + key]]
    })
    return change(text, edits, names.length)
  }
  const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!

  const env = await local(55751)
  t.after(() => env.stop())
  const db = env.db.pool
  const app = makeApp(env.db, 'http://localhost:5175', users, repo.fetch)
  const get = async <T>(path: string) => {
    const res = await app.request('/api/next/' + path)
    eq(res.status, 200, path)
    return (await res.json()) as T
  }
  const seeds = await repo.record()
  const texts = { '4c-r-01': { how: '早 1 帧起跳' }, '6c-r-04': { how: '早 1 帧落地' }, '6c-r-03-r-05': { how: '三间各早 1 帧' } } // prettier-ignore
  const words = [
    '-4f 6C 0:01.000(1) -> 0:01.000(1)',
    '-1f [r-01]: 早 1 帧冲刺',
    '-2f [r-02、r-03]: 两间各早 1 帧',
  ]
  const notes: Extra['notes'] = { '6c-r-04': { alone: false, with: ['6c-r-01'], alone_note: '单套会死' } }
  /** A sync with --remove. `again`: the second one has nothing to write. */
  const sync = async (mine: Mine[], said = words, kept: Extra['kept'] = []) => {
    const dir = mkdtempSync(join(tmpdir(), 'atelier-caught-'))
    await folder(dir, repo, mine, said)
    if ((await load(db)).official.size) await look(db, true, repo.fetch)
    const have = await load(db)
    const histories = Object.fromEntries(
      CHAPTERS.map((id) => [id, have.official.get(id) ?? seeds.chapters[id]]),
    )
    const before = { ...have, entries: [...have.entries.values()], file: fileOf(db) }
    const extra = { ...EXTRA, texts, notes, kept }
    const rows = await build(dir, extra, histories, before, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    const { add, change, gone } = p.entries
    return {
      rows,
      ...{ add, change, gone, files: p.files, p: p.chapters.change, n: total(p, true) },
      lines: describe(p, rows, have, true),
      go: () => write(db, p, rows, have, seeds, true),
    }
  }
  const done = async (mine: Mine[], said = words) => {
    const next = await sync(mine, said)
    await next.go()
    eq((await sync(mine, said)).n, 0, 'nothing to write the second time')
    return next
  }
  const stored = async (id: string) => (await load(db)).entries.get(id)!
  const download = async (page: Page) => (await app.request(new URL(page.download!.url).pathname)).text()

  const [four, six, eight] = ['4C', '6C', '8C'].map(official)
  const both = faster(six, ['r-02', 'r-03'])
  const four1: Mine = { chapter: '4C', text: faster(four, ['r-01']), changes: [{ room: 'r-01', frames: 1 }] }
  const one = { room: 'r-01', frames: 1, single: 'single/6C_r-01_1f.tas', text: faster(six, ['r-01']) }
  const pair = { room: 'r-02、r-03', frames: 2, single: 'single/6C_r-02_r-03_2f.tas', text: both }
  const last = { room: 'r-04', frames: 1 }
  const wide = { room: 'r-01、r-02', frames: 2, single: 'single/8C_r-01_r-02_2f.tas', text: faster(eight, ['r-01', 'r-02']) } // prettier-ignore
  const start: Mine[] = [
    four1,
    { chapter: '6C', text: faster(six, ['r-01', 'r-02', 'r-03', 'r-04']), changes: [one, pair, last] },
    { chapter: '8C', text: wide.text, changes: [wide] },
  ]
  const more = [...words, '-2f 8C 0:01.000(1) -> 0:01.000(1)', '-2f [r-01、r-02]: 两间连着早']
  await (await sync(start, more)).go()
  const ids = ['4c-r-01', '6c-r-01', '6c-r-02-r-03', '6c-r-04', '8c-r-01-r-02']
  eq([...(await load(db)).entries.keys()].sort(), ids)
  eq((await get<Page>('6c-r-04.json')).with, ['6c-r-01'])
  const was = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await stored(id)] as const)))

  // The same frames by other keys, and another start of a room behind it: the site cannot tell by itself.
  const theirs = (text: string, room: string) =>
    change(faster(text, [room], ',U'), [[split(text).at(-3)!.trim(), [split(text).at(-3)!.trim() + ',U']]], 0)
  const sha = repo.commit('-2f from Flo', { '4C.tas': theirs(four, 'r-01'), '6C.tas': theirs(six, 'r-01') }, at(3), 'Bot') // prettier-ignore
  const state = `官方已有：01-03 ${sha.slice(0, 7)} 改了同一间。现在的成稿用官方的写法`
  const six2 = official('6C')
  const pair2 = { ...pair, text: faster(six2, ['r-02', 'r-03']) }
  const next: Mine[] = [
    { chapter: '4C', text: official('4C'), changes: [{ room: 'r-01', frames: 1, state }] },
    {
      chapter: '6C',
      text: faster(six2, ['r-02', 'r-03', 'r-04']),
      changes: [{ room: 'r-01', frames: 1, state }, pair2, last],
    },
    start[2],
  ]
  await t.test('all of it: the place stays as it was, whether the chapter has others or not', async () => {
    const { add, gone, lines } = await done(next, more)
    eq([add, gone], [[], []])
    assert.match(lines.join('\n'), /~ 6c-r-01：.*官方已有/)
    for (const id of ['4c-r-01', '6c-r-01']) {
      const { taken, ...same } = await stored(id)
      eq([taken, same], [sha, was[id]])
      const page = await get<Page>(id + '.json')
      assert(page.official.state === 'already_has_it')
      eq([page.official.same_find, page.official.commit, page.frames], [true, sha, 1])
      eq(page.merged!.state, 'before')
      eq(hash(await download(page)), was[id].download!.sha)
    }
    eq((await get<Index>('index.json')).chapters['4C'].faster_by, 0)
    // What needed it does not need anything any more.
    const { with: needs, alone, alone_note } = await stored('6c-r-04')
    eq([needs, alone, alone_note], [[], null, undefined])
  })
  await t.test('the same as if somebody had written it down', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'atelier-caught-'))
    const kept = ['4c-r-01', '6c-r-01'].map((id) => {
      const file = join(dir, was[id].download!.name)
      writeFileSync(file, id[0] === '4' ? four1.text : one.text)
      const { chapter, frames, how, by, base } = was[id]
      return { id, chapter, frames, how, by, at: base.commit, file }
    })
    eq((await sync(next, more, kept)).n, 0)
  })
  await t.test('one that never was on the site holds nothing up', async () => {
    const [first, second, third] = next
    const odd = { room: 'r-05', frames: 1, state }
    const { n, rows } = await sync([first, { ...second, changes: [...second.changes, odd] }, third], more)
    eq(n, 0)
    assert.match(rows.notes.join('\n'), /^6C r-05：清单写着「官方已有.*」，网站上从来没有过它，不放$/m)
  })

  // Of the two rooms of a change the official version does one, by the very same keys.
  const sha2 = repo.commit('-1f from Ada', { '6C.tas': faster(six2, ['r-02']) }, at(4), 'Bot')
  const six3 = official('6C')
  const half: Mine[] = [
    next[0],
    {
      chapter: '6C',
      text: faster(six3, ['r-03', 'r-04']),
      changes: [next[1].changes[0], { ...pair, frames: 1, text: faster(six3, ['r-03']) }, last],
    },
    start[2],
  ]
  await t.test('a part of it, and the rest is still in use: only the rest counts', async () => {
    const { add, gone, lines } = await done(half, more)
    eq([add, gone], [[], []])
    assert.match(lines.join('\n'), /~ 6c-r-02-r-03：.*官方追上了一部分/)
    const page = await get<Page>('6c-r-02-r-03.json')
    eq([page.rooms, page.frames, page.how, page.official.state], [['r-03'], 1, '两间各早 1 帧', 'unchanged'])
    eq(page.merged!.state, 'now')
    eq(page.caught_up, { was_frames: 2, rooms: ['r-02'], commit: sha2, date: at(4), by: 'Ada', frames: 1 })
    eq((await get<Index>('index.json')).chapters['6C'].faster_by, 2)
    const [batch] = (await get<Updates>('updates.json')).batches.filter((b) => b.change.length)
    eq(batch.change.map((e) => [e.id, e.was, e.frames]), [['6c-r-02-r-03', 2, 1]]) // prettier-ignore
  })
  await t.test('and it stays known when the official version goes on elsewhere', async () => {
    const line = split(six3).at(-3)!.trim()
    repo.commit('Another end', { '6C.tas': change(six3, [[line, [line + ',X']]], 0) }, at(5), 'Bot')
    const [first, second, third] = half
    const changes = second.changes.map((c) => (c.frames === 1 && c.single ? { ...c, text: faster(official('6C'), ['r-03']) } : c)) // prettier-ignore
    const text = faster(official('6C'), ['r-03', 'r-04'])
    await done([first, { chapter: '6C', text, changes }, third], more)
    eq((await get<Page>('6c-r-02-r-03.json')).caught_up!.commit, sha2)
    half[1] = { chapter: '6C', text, changes }
  })

  // The other one is given up as a whole, though the official version has only the first of its rooms.
  const sha3 = repo.commit('-1f 8C.tas from Ada', { '8C.tas': faster(eight, ['r-01'], ',U') }, at(6), 'Bot')
  const given = `官方已有：01-06 ${sha3.slice(0, 7)} 改了同一间。现在的成稿用官方的写法`
  await t.test('a part of it, and the list gave up the rest: it says which part', async () => {
    const eight2: Mine = { chapter: '8C', text: official('8C'), changes: [{ room: 'r-01、r-02', frames: 2, state: given }] } // prettier-ignore
    const { add, gone } = await done([half[0], half[1], eight2], more)
    eq([add, gone], [[], []])
    const { taken, ...same } = await stored('8c-r-01-r-02')
    eq([taken, same], [sha3, was['8c-r-01-r-02']])
    const page = await get<Page>('8c-r-01-r-02.json')
    assert(page.official.state === 'partly_has_it')
    eq(
      [page.official.rooms, page.official.frames, page.rooms, page.frames],
      [['r-01'], 1, ['r-01', 'r-02'], 2],
    )
    eq(page.official.same_find, false)
    eq(hash(await download(page)), was['8c-r-01-r-02'].download!.sha)
    const { chapters } = await get<Index>('index.json')
    eq([chapters['8C'].faster_by, chapters['8C'].state], [0, 'nothing_yet'])

    // Every file of ours has a line, whatever became of it, and can still be had. Where the official version came to
    // the very same keys, ours is still the same file.
    const lines = async (id: string) => (await get<ChapterPage>(`chapters/${id}.json`)).versions
    const said = (list: OurStep[]) =>
      list.map((v) => [
        v.frames,
        v.change,
        v.by,
        v.onto?.commit,
        v.places.map((e) => [e.id, e.was, e.frames]),
      ])
    const first = six.match(/\((\d+)\)/)!
    const [finder, all] = ['Player A with Model X', await lines('6c')]
    eq(said(all), [
      [+first[1] - 4, -4, finder, undefined, [['6c-r-01', undefined, 1], ['6c-r-02-r-03', undefined, 2], ['6c-r-04', undefined, 1]]], // prettier-ignore
      [+first[1] - 4, 0, finder, sha, []],
      [+first[1] - 4, 0, finder, all[2].onto!.commit, []],
    ])
    assert(all.every((v, i) => /^2.*Z$/.test(v.date) && (!i || v.date >= all[i - 1].date)))
    eq((await lines('4c')).length, 1, 'nothing of it is ours any more, but it was')
    eq((await lines('8c')).length, 1)
    eq((await lines('1b')).length, 0)
    for (const v of all) {
      const res = await app.request(new URL(v.file).pathname)
      eq([res.status, (await res.text()).match(/\((\d+)\)/)![1]], [200, String(v.frames)])
    }

    // One change in the place of two begins with what both saved.
    const wide = ['r-03', 'r-04', 'r-05']
    const text = faster(official('6C'), wide)
    const longer: Mine = {
      ...{ chapter: '6C', text },
      changes: [half[1].changes[0], { room: wide.join('、'), frames: 3, text: faster(official('6C'), wide) }],
    }
    const { gone: lost } = await done([half[0], longer, eight2], more)
    eq(lost, ['6c-r-02-r-03', '6c-r-04'])
    const [last] = said((await lines('6c')).slice(-1))
    eq(last.slice(1, 4), [-1, finder, undefined])
    eq(
      (last[4] as unknown[][]).map((e) => e.slice(1)),
      [[2, 3]],
    )

    // One from before there was such a list begins with the next file. Until then there is nothing to say.
    await db.query("update atelier_next.chapters set d=d-'versions'")
    eq((await sync([half[0], longer, eight2], more)).p, [])
    // Without its file it is not guessed at, and nothing is written.
    await db.query("update atelier_next.files set body='x' where sha=$1", [was['8c-r-01-r-02'].download!.sha])
    await assert.rejects(
      sync([half[0], longer, eight2], more),
      (e) => e instanceof Refused && /^8c-r-01-r-02：官方已有，.*没有它的文件$/.test(e.message),
    )
  })
})
