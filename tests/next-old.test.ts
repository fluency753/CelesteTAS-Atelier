// Routes of older official versions: which ones are cut, for which rooms, and what a sync opens for that.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { Page } from '../next/api.js'
import { split } from '../next/core.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build, type Extra } from '../scripts/next-build.js'
import { describe, load, missing, plan, total, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS } from '../server/next-official.js'
import { EXTRA, ROOMS, at, change, drawn, folder, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

test('old official versions are drawn where a room was played in another way', async (t) => {
  const repo = world()
  const [first, second, third] = ROOMS['4C']
  const as = (key: string, [room, lines]: [string, string[]]): [string, string[]] => [
    room,
    [key, ...lines.slice(1)],
  ]
  // The first room is played in four ways, one of them twice, and one version does not say its time.
  const texts = [
    repo.at(repo.head, '4C.tas')!,
    timed([as('31,L', first), second, third]).replace(/ChapterTime.*\n/, ''),
    timed([as('32,L', first), as('33,L', second), third]),
    timed([as('32,L', first), second, as('34,L', third)]),
    timed([as('35,L', first), second, third]),
  ]
  const commits = [repo.commits[0].sha]
  for (const [i, text] of texts.entries())
    if (i) commits.push(repo.commit(`Version ${i}`, { '4C.tas': text }, at(1 + i)))
  const line = '35,L'
  const text = change(texts[4], [[line, ['34,L']]], 1)
  const mine: Mine[] = [{ chapter: '4C', text, changes: [{ room: 'r-01', frames: 1 }] }]
  const extra = { ...EXTRA, texts: { '4c-r-01': { how: '早 1 帧起跳' } } }
  const words = ['-1f 4C 0:01.000(1) -> 0:01.000(1)', '-1f [r-01]: 早 1 帧起跳']

  const env = await local(55761)
  t.after(() => env.stop())
  const db = env.db.pool
  const app = makeApp(env.db, 'http://localhost:5175', users, repo.fetch)
  let seeds = await repo.record()
  let leads: Extra['leads'] = []
  const dir = mkdtempSync(join(tmpdir(), 'atelier-old-'))
  await folder(dir, repo, mine, words, ['4C'])
  const list = join(dir, 'routes/index_旧版.json')
  const print = (route: string) => hash(readFileSync(join(dir, 'routes', route))).slice(0, 12)
  const old = texts.slice(0, 4).map((text, i) => {
    const row = drawn(dir, '4C', text, {}, { 提交: commits[i], ...(i === 1 && { 计时种类: '没写' }) })
    return { ...row, 路线指纹: print(row.路线) }
  })
  const short = (row: { sha256: string }) => row.sha256.slice(0, 12)
  let asked: string[] = []
  const sync = async (rows: object[] | string) => {
    writeFileSync(list, typeof rows === 'string' ? rows : JSON.stringify(rows))
    const have = await load(db)
    const histories = Object.fromEntries(
      CHAPTERS.map((id) => [id, have.official.get(id) ?? seeds.chapters[id]]),
    )
    asked = []
    const before = { ...have, entries: [...have.entries.values()] }
    const built = await build(dir, { ...extra, leads }, histories, before, (commit, path) => {
      if (path === '4C.tas') asked.push(commit)
      return repo.textAt(commit, path)
    })
    const p = plan(built, have, missing(have, seeds))
    describe(p, built, have, true)
    const go = () => write(db, p, built, have, seeds, true)
    return { rows: built, tracks: p.tracks, notes: built.notes.join('\n'), n: total(p, true), go }
  }
  const labels = async () =>
    Object.fromEntries(
      (await db.query("select sha,d->'labels' as l from atelier_next.tracks")).rows.map((r) => [
        r.sha,
        Object.keys(r.l),
      ]),
    )
  /** The versions of the first room that can be drawn, by their keys. */
  const seen = async () => {
    const res = await app.request('/api/next/4c-r-01.json')
    const [{ versions }] = ((await res.json()) as Page).compare
    return versions.filter((v) => v.id[0] === 'y').map((v) => [v.text.slice(0, 7), !!v.route])
  }

  await (await sync([])).go()
  eq(
    await seen(),
    [3, 1, 0].map((i) => [commits[i].slice(0, 7), false]),
  )

  await t.test('each other way once, from the newest version that has it, and only that room', async () => {
    const next = await sync(old)
    eq(next.tracks, { add: [old[3], old[1], old[0]].map(short), change: [], gone: [] })
    assert.doesNotMatch(next.notes, /旧版/)
    await next.go()
    const all = await labels()
    for (const i of [0, 1, 3]) eq(all[short(old[i])], ['r-01'])
    eq(
      await seen(),
      [3, 1, 0].map((i) => [commits[i].slice(0, 7), true]),
    )
  })
  await t.test('what the site has is not opened again', async () => {
    const away = old.map((row) => join(dir, 'routes', row.路线))
    away.forEach((file) => renameSync(file, file + '.away'))
    const again = await sync(old)
    eq([again.n, again.tracks.gone], [0, []])
    eq(
      asked.filter((sha) => commits.slice(0, 4).includes(sha)),
      [],
    )
    // Without the fingerprint nobody can tell. It is said, and what the site has stays.
    const [{ 路线指纹: _, ...blind }, ...rest] = old
    const blank = await sync([blind, ...rest])
    eq([blank.n, blank.tracks.gone], [0, []])
    assert.match(blank.notes, /^没放上去的旧版路线：缺文件：routes\/tracks\/4C_\w+\.json$/m)
    away.forEach((file) => renameSync(file + '.away', file))
  })
  await t.test('a list that cannot be read takes nothing away', async () => {
    const cut = await sync('[{"章":')
    eq([cut.n, cut.tracks.gone], [0, []])
    assert.match(cut.notes, /index_旧版\.json 读不了/)
  })
  await t.test(
    'one that is not right is left out, and the next one that has the same keys is taken',
    async () => {
      const wrong = [
        { ...old[3], 路线指纹: 'f'.repeat(12) },
        { ...old[2], 总计时: 1 },
        { ...old[1], 计时种类: '章节计时' },
        { ...old[0], 章: '4Z' },
      ]
      await db.query("delete from atelier_next.tracks where d->>'source'='official' and sha<>$1", [
        hash(texts[4]).slice(0, 12),
      ])
      const none = await sync(wrong)
      eq(none.tracks.add, [])
      for (const what of [/没有 4Z 这一章/, /路线指纹对不上/, /计时和 \.tas 对不上/])
        assert.match(none.notes, what)
      const some = await sync([wrong[0], ...old.slice(0, 3)])
      eq(some.tracks.add, [old[2], old[1], old[0]].map(short))
    },
  )
  await t.test('nothing twice: a version that is drawn as a whole has all of its rooms', async () => {
    const index = join(dir, 'routes/index.json')
    const was = readFileSync(index, 'utf8')
    writeFileSync(index, JSON.stringify([...JSON.parse(was), old[2]]))
    const next = await sync(old)
    eq(next.tracks.add, [old[2], old[1], old[0]].map(short))
    await next.go()
    eq((await labels())[short(old[2])], ['r-01', 'r-02', 'r-03'])
    writeFileSync(index, was)
    // Taken out of there and left on the list, only what is of use stays.
    const fewer = await sync(old)
    eq([fewer.tracks.add, fewer.tracks.gone], [[short(old[3])], [short(old[2])]])
    await fewer.go()
    eq((await sync(old)).n, 0)
    eq(
      split(texts[1]).some((l) => /Time/.test(l)),
      false,
    )
  })
  await t.test('a lead that names a room means every visit to it', async () => {
    const [one, two, three] = ROOMS['7C']
    const twice = (a: string, b: string) =>
      timed([[`${one[0]} (0)`, [a, ...one[1]]], two, [`${one[0]} (1)`, [b, ...three[1]]]])
    const was = twice('41,L', '42,L')
    const at7 = repo.commit('Twice in a room', { '7C.tas': was }, at(7))
    repo.commit('Another way in both', { '7C.tas': twice('43,L', '44,L') }, at(8))
    const lead = {
      id: '7c-r-01-lead',
      chapter: '7C',
      rooms: ['r-01'],
      frames: 1,
      at: at7,
      how: '再高一点就接得上',
    }
    leads = [
      { ...lead, by: [EXTRA.uploader], gap: '高度差 0.5 像素', gap_size: 0.5, tried: ['小改了一遍，没有。'] },
    ]
    seeds = await repo.record()
    await db.query("delete from atelier_next.official where chapter='7C'")
    await db.query('update atelier_next.state set head=$1', [repo.head])
    const row = drawn(dir, '7C', was, {}, { 提交: at7 })
    const next = await sync([...old, { ...row, 路线指纹: print(row.路线) }])
    eq(next.tracks.add, [short(row)])
    await next.go()
    eq((await labels())[short(row)], ['r-01 (0)', 'r-01 (1)'])
  })
})
