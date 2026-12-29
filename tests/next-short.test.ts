// The short explanations of our own changes: from the list of the folder through a sync to the site, and what is wrong
// with the list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Index, Page, Updates } from '../next/api.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build } from '../scripts/next-build.js'
import { SHORT, lackShort, shorten } from '../scripts/next-short.js'
import { describe, load, missing, plan, total, write } from '../scripts/next-sync.js'
import { makeApp } from '../server/http.js'
import type { Entry } from '../server/next-data.js'
import { EXTRA, ROOMS, change, folder, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-short-'))
const ONE = { frames: 1, zh: '落地就跳，不多等 1 帧。', en: 'Jump as you land.', date: '2030-01-05' }

test('the list that is written by hand', () => {
  const dir = empty()
  const entry = (id: string, more: Partial<Entry> = {}) =>
    ({ id, frames: 1, status: 'verified', how: '落地', by: ['A with X'], ...more }) as Entry
  const all = () => [
    entry('2b-r-01'),
    entry('2b-r-02', { frames: 2, short: '旧的', short_en: 'Old' }),
    entry('2b-r-03', { by: ['B with X'] }),
    entry('3a-r-02-lead', { status: 'lead' }),
    entry('4a-r-01-u1-1', { split: { of: '4a-r-01-u1', nth: 1, all: 2 } }),
  ]
  const called = new Map([['2B_r01_1f', '2b-r-01'], ['2B_r02_2f', '2b-r-02']]) // prettier-ignore
  const run = (list: unknown, was: Entry[] = []) => {
    writeFileSync(join(dir, SHORT), typeof list === 'string' ? list : '\ufeff' + JSON.stringify(list))
    const entries = all()
    const notes = shorten(dir, entries, called, was, (id) => id === '5a-r-01-u2')
    return { entries, notes, short: entries.map((e) => [e.short, e.short_en]).filter(([zh]) => zh) }
  }
  // By the id, or by the name of the file. Nothing in the list: nothing is said any more.
  const two = run({ '2b-r-01': ONE, '2B_r02_2f': { ...ONE, frames: 2, zh: ' 照搬官方版，\n早 2 帧 ' } })
  eq(
    [two.notes, two.short],
    [
      [],
      [
        [ONE.zh, ONE.en],
        ['接续官方版， 早 2 帧', ONE.en],
      ],
    ],
  )
  eq(run({}).short, [])
  eq(lackShort(two.entries, 'A with Y'), ['缺短说明 0 条'])
  eq(lackShort(all(), 'A with Y'), ['缺短说明 1 条', '  2b-r-01'], 'others write their own')
  // Both ways at once: the later one.
  const later = { ...ONE, zh: '晚写的', date: '2030-01-06' }
  eq(run({ '2B_r01_1f': later, '2b-r-01': ONE }).short, [['晚写的', ONE.en]])
  eq(run({ '2b-r-01': ONE, '2B_r01_1f': later }).short, [['晚写的', ONE.en]])
  // The words of somebody else, with where they are from.
  const said = { by: 'socks', src: 'https://discord.com/channels/1/2/3' }
  eq(run({ '2b-r-01': { ...ONE, ...said } }).entries[0].short_by, { name: 'socks', url: said.src })
  eq(run({ '2b-r-01': { ...ONE, by: null, src: null } }).entries[0].short_by, undefined)
  // Each of these is left out by itself, and named.
  const odd = run({
    '2b-r-01': { ...ONE, en: undefined },
    '2B_r01_1f': { ...ONE, frames: '1', zh: ' ' },
    '2b-r-02': ONE,
    '2b-r-03': { ...ONE, by: 'socks', src: 'javascript:alert(1)' },
    '3a-r-02-lead': ONE,
    '4a-r-01-u1-1': ONE,
    '5a-r-01-u2': ONE,
    '9z': ONE,
    a: null,
  })
  eq(odd.short, [])
  eq(odd.notes, [
    '短说明 2b-r-01 没用上：英文没写对',
    '短说明 2B_r01_1f 没用上：帧数、中文没写对',
    '短说明 2b-r-02 没用上：说的是快 1 帧，现在是 2 帧，要重写',
    '短说明 2b-r-03 没用上：写了是 socks 的话，没有消息链接',
    '短说明 3a-r-02-lead 没用上：是线索',
    '短说明 4a-r-01-u1-1 没用上：是别人交的',
    '短说明 5a-r-01-u2 没用上：是别人交的',
    '短说明 9z 没用上：没有这一条',
    '短说明 a 没用上：没有这一条',
  ])
  eq(run({ '2b-r-01': { ...ONE, zh: 'Jump' } }).notes, ['短说明 2b-r-01 没用上：中文里没有汉字'])
  eq(run({ '2b-r-01': { ...ONE, en: ONE.zh } }).notes, ['短说明 2b-r-01 没用上：英文大半是汉字'])
  // Somebody is writing it: what the site has stays, where it is still about the same frames.
  const was = [
    entry('2b-r-01', { short: '有的', short_en: 'Kept' }),
    entry('2b-r-03', { frames: 3, short: 'x' }),
  ]
  const cut = run('{"2b-r-01": {"zh', was)
  eq(cut.short.slice(0, 1), [['有的', 'Kept']])
  eq([cut.entries[2].short, cut.notes.length], [undefined, 1])
  assert.match(cut.notes[0], /^讲解\.json 读不了：.*。网站上的短说明先不动$/)
  eq(run('[]', was).notes, ['讲解.json 不是一份对照表。网站上的短说明先不动'])
  const none = all()
  eq([shorten(empty(), none, called, was, () => false), none[0].short], [[], '有的'])
})

test('from the list to the site', async (t) => {
  const repo = world()
  const env = await local(55821)
  t.after(() => env.stop())
  const db = env.db.pool
  await people(env.db)
  const line = ROOMS['2B'][0][1][0]
  const text = (by: number) => change(repo.at(repo.head, '2B.tas')!, [[line, [line.replace(/^\d+/, (n) => String(+n - by))]]], by) // prettier-ignore
  const seeds = await repo.record()
  const sync = async (list?: unknown, by = 1) => {
    const dir = empty()
    const ours: Mine = { chapter: '2B', text: text(by), changes: [{ room: 'r-01', frames: by }] }
    await folder(dir, repo, [ours], [`-${by}f [r-01]: 早 ${by} 帧起跳`])
    if (list) writeFileSync(join(dir, SHORT), typeof list === 'string' ? list : JSON.stringify(list))
    const have = await load(db)
    const known = { entries: [...have.entries.values()], tracks: have.tracks, chapters: have.chapters }
    const extra = { ...EXTRA, texts: { '2b-r-01': { how: `早 ${by} 帧起跳` } } }
    const rows = await build(dir, extra, seeds.chapters, known, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    const said = describe(p, rows, have)
    await write(db, p, rows, have, seeds)
    return { n: total(p), said, notes: rows.notes.filter((s) => s.includes('短说明')) }
  }
  const app = makeApp(env.db, 'http://localhost:5174', users, repo.fetch)
  const get = async <T>(path: string) => (await (await app.request('/api/next/' + path)).json()) as T
  const both = async () => {
    const e = (await get<Index>('index.json?quick=1')).entries.find((e) => e.id === '2b-r-01')!
    const page = await get<Page>('2b-r-01.json')
    eq([page.short, page.short_en, page.short_by, page.how], [e.short, e.short_en, e.short_by, e.how])
    return [e.short, e.short_en, e.short_by, e.how]
  }
  const batches = async () => (await get<Updates>('updates.json')).batches.length

  await sync()
  eq(await both(), [undefined, undefined, undefined, '早 1 帧起跳'])
  const news = await batches()
  const { n, said, notes } = await sync({ '2b-r-01': ONE })
  eq([n, notes, said.filter((s) => s.startsWith('  ~'))], [1, [], ['  ~ 2b-r-01：短说明']])
  eq(await both(), [ONE.zh, ONE.en, undefined, '早 1 帧起跳'], 'the other one is what it was')
  eq(await batches(), news, 'nobody found anything new')
  eq((await sync({ '2b-r-01': ONE })).n, 0)
  eq([(await sync('{')).n, (await sync()).n], [0, 0])
  // It saves more now, in another way. What was said about the old one goes at once.
  const more = await sync({ '2b-r-01': ONE }, 2)
  eq(more.notes, ['短说明 2b-r-01 没用上：说的是快 1 帧，现在是 2 帧，要重写'])
  eq(await both(), [undefined, undefined, undefined, '早 2 帧起跳'])
  const said2 = { ...ONE, frames: 2, by: 'socks', src: 'https://discord.com/channels/1/2/3' }
  await sync({ '2b-r-01': said2 }, 2)
  eq(await both(), [ONE.zh, ONE.en, { name: 'socks', url: said2.src }, '早 2 帧起跳'])
  await sync({}, 2)
  eq((await both())[0], undefined)
})
