// A made-up site for the tests in a browser: accounts and changes of the old site, two changes and a lead
// of the new one, the switch open, and the archive. Nothing in it is real.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { clock, split } from '../next/core.js'
import { archive } from '../scripts/next-archive.js'
import { build, type Extra } from '../scripts/next-build.js'
import { load, missing, plan, write } from '../scripts/next-sync.js'
import { seed } from '../scripts/fixtures.js'
import type { DB } from '../server/store.js'
import { EXTRA, OTHERS, ROOMS, at, change, folder, world, type Mine } from './next-world.js'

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
  await db.tx(true, seed)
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
  await folder(dir, repo, [mine], words, ['2B'])
  // The golden run of 2B, played with ours in it.
  const played = { '2B.tas': mine.text, '2BG.tas': OTHERS['202/2BG.tas'] }
  const before = { ...played, '2B.tas': official('2B') }
  for (const [name, files] of Object.entries({ before, played })) {
    mkdirSync(join(dir, name))
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, name, file), text)
  }
  const runs = {
    放完: at(4),
    官方稿: 'before',
    我们的稿: 'played',
    稿子: [{ 稿: '2BG.tas', 官方: 150, 我们: 147 }],
  }
  extra.whole = join(dir, 'whole.json')
  writeFileSync(extra.whole, JSON.stringify(runs))
  const seeds = await repo.record()
  const have = await load(db.pool)
  const rows = await build(dir, extra, seeds.chapters, { entries: [], tracks: new Map() }, repo.textAt)
  await write(db.pool, plan(rows, have, missing(have, seeds)), rows, have, seeds)
  await db.pool.query("update atelier_desk.state set mode='open'")
  await db.pool.query('update atelier_next.state set checked=now()')
  await archive(db.pool, true)
  return { repo, faster, lines: (chapter: string) => split(official(chapter)) }
}
