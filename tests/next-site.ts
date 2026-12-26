// A made-up site for the tests in a browser: accounts, two changes and a lead, the switch open, and the archive. Nothing in it is real.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clock, split } from '../next/core.js'
import { build, type Extra } from '../scripts/next-build.js'
import { load, missing, plan, write } from '../scripts/next-sync.js'
import { people } from '../scripts/fixtures.js'
import type { DB } from '../server/store.js'
import { archived } from './old-archive.js'
import { EXTRA, OTHERS, ROOMS, at, change, drawn, folder, ownChange, world, type Mine } from './next-world.js'

/** The same keys, some frames shorter. */
const shorter = (line: string, by = 1) => `${parseInt(line) - by},${line.split(/,(.*)/)[1]}`
export async function fill(db: DB) {
  const repo = world()
  const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!
  const longer = official('3HC').replace(/FileTime.*/, `FileTime: ${clock(302)}(302)`)
  repo.commit('+2f 3HC.tas from Ada', { '3HC.tas': longer }, at(3), 'Bot')
  const line = (chapter: string, room = 0) => ROOMS[chapter][room][1][0]
  const faster = (chapter: string, room = 0, by = 1) =>
    change(official(chapter), [[line(chapter, room), [shorter(line(chapter, room), by)]]], by)
  await people(db)
  const two: [string, string[]][] = [
    [line('2B'), [shorter(line('2B'))]],
    [line('2B', 1), [shorter(line('2B', 1), 2)]],
  ]
  const mine: Mine = {
    chapter: '2B',
    text: change(official('2B'), two, 3),
    changes: [
      { room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text: faster('2B') },
      { room: 'r-02', frames: 2, single: 'single/2B_r-02_2f.tas', text: faster('2B', 1, 2) },
    ],
  }
  const place = { id: '3a-r-02-lead', chapter: '3A', rooms: ['r-02'], frames: 1, at: repo.commits[0].sha }
  const about = { how: '人再高一点就接得上', by: [EXTRA.uploader], gap: '高度差 0.5 像素', gap_size: 0.5 }
  const extra: Extra = { ...EXTRA, leads: [{ ...place, ...about, tried: ['小改了一遍，没有。'] }] }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-site-'))
  const words = ['-3f 2B 0:01.000(1) -> 0:01.000(1)', '-1f [r-01]: 早 1 帧起跳', '-2f [r-02]: 少等 2 帧']
  await folder(dir, repo, [mine], words, ['2B', '6C'])
  // Two leads with their keys. One is early and waits for it, the other one dies.
  const [l1, l2, l3] = [line('6C'), line('6C', 1), line('2B', 2)]
  const waits = change(official('6C'), [[l1, [shorter(l1)]], [l2, [shorter(l2, -1)]]], 0) // prettier-ignore
  const dies = change(mine.text, [[l3, ['2,R,J', shorter(l3, 6)]]], 0)
  const { uploader } = EXTRA
  const found = { frames: 1, by: [uploader], at: repo.head, chapter: '6C' }
  const keys = [
    { ...found, id: '6c-r-01-lead', rooms: ['r-01'], how: '早 1 帧出房，在 r-02 等掉', gap: '还差 2 帧', on: 'official', plays_through: true }, // prettier-ignore
    { ...found, id: '2b-r-03-lead', chapter: '2B', rooms: ['r-03'], how: '早起跳，差一点够到', on: 'ours', sure: '死在 r-03 的刺上。' }, // prettier-ignore
  ].map((l) => ({ ...l, file: l.id + '.tas' }))
  mkdirSync(join(dir, 'leads'))
  for (const [i, text] of [waits, dies].entries()) writeFileSync(join(dir, 'leads', keys[i].file), text)
  extra.leadsIn = join(dir, 'leads.json')
  writeFileSync(extra.leadsIn, JSON.stringify([...extra.leads, ...keys]))
  const routes = [
    drawn(dir, '6C', waits, {}, { 线索: keys[0].id, 不一样的房间: ['r-01', 'r-02'] }),
    drawn(dir, '2B', dies, {}, { 线索: keys[1].id, 不一样的房间: ['r-03'] }),
  ]
  {
    const at = join(dir, 'routes', routes[1].路线)
    const track = JSON.parse(readFileSync(at, 'utf8'))
    const [from] = track.房间[2].slice(1)
    const total = +/\((\d+)\)\s*$/.exec(dies)![1]
    const n = from + 40
    const cut = { n, 段: [{ 行: [0, n - 1] }], 房间: [...track.房间.slice(0, 2), ['r-03', from, n - 1]] }
    const over = { 事件: [...track.事件, [n - 1, 'death', null]], t: track.t.slice(0, n) }
    writeFileSync(at, JSON.stringify({ ...track, ...cut, ...over, 总计时: total, 没放的: total - n }))
    routes[1].总计时 = total
  }
  writeFileSync(join(dir, 'routes/index_线索.json'), JSON.stringify(routes))
  // Ours had r-02 in another way before.
  const was = line('2B', 1)
  const older = change(official('2B'), [[was, ['1,L', shorter(was, 2)]]], 1)
  mkdirSync(join(dir, '以前'))
  writeFileSync(join(dir, '以前/2B_1.tas'), older)
  const from = { 文件: '以前\\2B_1.tas', 改自: repo.commits[0].sha, 上线: '2030-01-04 16:34' }
  const past = [drawn(dir, '2B', older, {}, { ...from, 换下: '2030-01-04 18:00' })]
  writeFileSync(join(dir, 'routes/index_上一版.json'), JSON.stringify(past))
  // A frame that only the one without dashes has.
  const own = ownChange(dir, repo, '1D', 'd-01', { 用谁的房间图: '1A' })
  const [was1, now1] = [
    drawn(dir, '1D', own.was, {}, { 提交: repo.commits[0].sha }),
    drawn(dir, '1D', own.text, {}, {}),
  ]
  writeFileSync(join(dir, '别的种类.json'), JSON.stringify({ 稿子: [own.row] }))
  writeFileSync(join(dir, 'routes/index_别的种类.json'), JSON.stringify([was1, now1]))
  // The golden run of 2B, played with ours in it.
  const [run, first] = [OTHERS['0 - Any%.tas'], OTHERS['0 - Prologue.tas']]
  const same = { '2BG.tas': OTHERS['202/2BG.tas'], '0 - Any%.tas': run }
  const played = { ...same, '2B.tas': mine.text, '0 - Prologue.tas': first + '# ours\n' }
  const before = { ...same, '2B.tas': official('2B'), '0 - Prologue.tas': first }
  for (const [name, files] of Object.entries({ before, played })) {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file), text)
  }
  const prologue = +/\((\d+)\)/.exec(first)![1]
  const runs = {
    放完: at(4),
    官方稿: 'before',
    我们的稿: 'played',
    官方提交: repo.head,
    稿子: [
      { 稿: '2BG.tas', 官方: 150, 我们: 147 },
      // These two have a frame that no chapter has: the first one by itself, the other one because it plays it.
      { 稿: '0 - Prologue.tas', 官方: prologue, 我们: prologue - 1 },
      { 稿: '0 - Any%.tas', 官方: 900, 我们: 899 },
    ],
  }
  extra.whole = join(dir, 'whole.json')
  writeFileSync(extra.whole, JSON.stringify(runs))
  const seeds = await repo.record()
  const have = await load(db.pool)
  const rows = await build(dir, extra, seeds.chapters, { entries: [], tracks: new Map() }, repo.textAt)
  await write(db.pool, plan(rows, have, missing(have, seeds)), rows, have, seeds)
  await db.pool.query("update atelier_desk.state set mode='open'")
  await db.pool.query('update atelier_next.state set checked=now()')
  await archived(db.pool)
  /** Our 2B with something more in r-03, which nobody had changed. */
  const last = line('2B', 2)
  const onOurs = change(mine.text, [[last, [shorter(last)]]], 1)
  const onOlder = change(older, [[last, [shorter(last)]]], 1)
  return { repo, faster, onOurs, onOlder, lines: (chapter: string) => split(official(chapter)) }
}
