// What stands before the first label of a file, the wait at the very start, is a room without a name. A change can be
// there too: how the lists name it, and what the pages and the addresses call it.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { FilePage, Index, Page, Updates } from '../next/api.js'
import { clock, frames, flat, split } from '../next/core.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build } from '../scripts/next-build.js'
import { waiting } from '../scripts/next-desk.js'
import { describe, fileOf, load, missing, plan, total, write } from '../scripts/next-sync.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { EXTRA, at, change, folder, ownChange, timed, world, type Mine } from './next-world.js'
import { put } from './rows.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

test('a change before the first label', async (t) => {
  const repo = world()
  const four = [1, 2, 3, 4].map((n): [string, string[]] => ['r-0' + n, [`${20 + n},R`, `${10 + n},R,J`]])
  /** With a wait of its own at the start. */
  const led = (text: string) => {
    const all = `console load 6\n   5\n\n#Start\n  30\n\n${text}`
    const n = frames(flat(split(all.replace(/.*Time: .*/g, '')))).length
    return all.replace(/(\w+Time): .*/, `$1: ${clock(n)}(${n})`)
  }
  repo.commit('A wait at the start', { '6C.tas': led(timed(four)), '8C.tas': led(timed(four)) }, at(1))
  repo.commit(
    'Here too',
    { '202/2BG.tas': repo.at(repo.head, '202/2BG.tas')! + '#lvl_g-01\n  40,R\n' },
    at(2),
  )
  const env = await local(55851)
  t.after(() => env.stop())
  const db = env.db.pool
  await people(env.db)
  await db.query("insert into atelier_desk.names(name,account) values ('Player A','Kai'),('Player B','Mira')")
  await db.query("update atelier_desk.state set mode='open'")
  const app = makeApp(env.db, 'http://localhost:5175', users, repo.fetch)
  const get = async <T>(path: string) => {
    const res = await app.request('/api/next/' + path)
    eq(res.status, 200, path)
    return (await res.json()) as T
  }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-head-'))
  mkdirSync(join(dir, 'leads'))
  const leadsIn = join(dir, 'leads.json')
  const note = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const list = (name: string, what: unknown) => note(name, JSON.stringify(what))
  const seeds = await repo.record()
  const sync = async () => {
    const have = await load(db)
    const histories = { ...seeds.chapters, ...Object.fromEntries(have.official) }
    const before = { ...have, entries: [...have.entries.values()], file: fileOf(db) }
    const rows = await build(dir, { ...EXTRA, leadsIn }, histories, before, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    return {
      ...{ p, rows, n: total(p, true), lines: describe(p, rows, have, true).join('\n') },
      go: () => write(db, p, rows, have, seeds, true),
    }
  }
  const go = async () => {
    const next = await sync()
    await next.go()
    eq((await sync()).n, 0, 'nothing to write the second time')
    return next
  }

  const six = repo.at(repo.head, '6C.tas')!
  const early = change(six, [['30', ['28']], ['21,R', ['20,R']]], 3) // prettier-ignore
  const ID = '6c-r-01'
  const words = [
    '-3f 6C 0:01.000(1) -> 0:01.000(1)',
    '-3f [开头、r-01]: 开头少等 2 帧，早 1 帧起跳',
    '-0f 8C 0:01.000(1) -> 0:01.000(1)',
  ]
  const both = (room: string, single = 'single/6C_r-01_3f.tas'): Mine => ({
    ...{ chapter: '6C', text: early },
    changes: [{ room, frames: 3, ...(single && { single, text: early }) }],
  })

  await t.test('in a chapter: the list calls it 开头 or leaves it empty, and that is the same', async () => {
    await folder(dir, repo, [both('开头、r-01')], words, ['6C'])
    const next = await go()
    eq(next.p.entries.add, [ID])
    assert.match(next.lines, /\+ 6c-r-01：6C 开头、r-01 {2}-3f {2}开头少等 2 帧/)
    await folder(dir, repo, [both('、r-01')], words, ['6C'])
    eq((await sync()).n, 0)
    // At the beginning of r-01 is somewhere else: nobody says anything of the wait.
    await folder(dir, repo, [both('r-01 开头', '')], words, ['6C'])
    await assert.rejects(sync(), /6C：开头 里有一处不同，清单里没有认领它的改动$/)
    await folder(dir, repo, [both('开头、r-01')], words, ['6C'])
  })
  await t.test('its page: an empty name, as in the keys, and nothing to draw', async () => {
    const page = await get<Page>(ID + '.json')
    eq([page.rooms, page.changes!.map((c) => [c.room, c.old, c.new])], [
      ['', 'r-01'],
      [
        ['', ['30'], ['28']],
        ['r-01', ['21,R'], ['20,R']],
      ],
    ]) // prettier-ignore
    eq(page.compare.map((r) => [r.room, r.never, r.versions.slice(0, 2).map((v) => !!v.route)]), [
      ['', true, [false, false]],
      ['r-01', false, [true, true]],
    ]) // prettier-ignore
    const [now] = (await get<Updates>('updates.json')).batches
    eq(now.add[0].rooms, ['', 'r-01'])
  })
  await t.test('a -0f that is a frame early at the start', async () => {
    const eight = repo.at(repo.head, '8C.tas')!
    const text = change(eight, [['30', ['29']], ['21,R', ['22,R']]], 0) // prettier-ignore
    const each: Mine['changes'][number]['each'] = [
      ['开头', 1, '少等 1 帧', 'Waits 1f less'],
      ['r-01', -1, '等圆刺', 'Waits for the spinners'],
    ]
    const level: Mine = { chapter: '8C', text, changes: [{ room: '开头、r-01', frames: 0, each }] } // without a file of its own
    await folder(dir, repo, [both('开头、r-01'), level], words, ['6C'])
    eq((await go()).p.entries.add, ['8c-opening-r-01'])
    const page = await get<Page>('8c-opening-r-01.json')
    eq(page.by_room!.map((x) => [x.room, x.frames]), [['', 1], ['r-01', -1]]) // prettier-ignore
    eq(page.short, '-1f [开头] 少等 1 帧\n+1f [r-01] 等圆刺')
    eq(page.short_en, '-1f [opening] Waits 1f less\n+1f [r-01] Waits for the spinners')
  })
  await t.test('a lead about it', async () => {
    const lead = {
      id: '8c-opening-lead',
      chapter: '8C',
      rooms: ['开头'],
      frames: 1,
      how: '开头还能少等',
      by: ['乙'],
    }
    list('leads.json', [{ ...lead, gap: '差 1 帧', at: seeds.chapters['8C'].now.commit }])
    eq((await go()).p.entries.add, [lead.id])
    eq((await get<Page>(lead.id + '.json')).rooms, [''])
  })

  await t.test('in a file of another kind, alone or with a room', async () => {
    const d = ownChange(dir, repo, '2BG', 'g-01')
    const official = repo.at(repo.head, '202/2BG.tas')!
    const row = (text: string, 改动: object, 比官方快几帧: number) => {
      note('别的种类/2BG.tas', text)
      const 帧 = d.row.官方.计时.帧 - 比官方快几帧
      return {
        ...d.row,
        我们: {
          ...d.row.我们,
          计时: { ...d.row.官方.计时, 时间: clock(帧), 帧 },
          'SHA-256': hash(text),
          比官方快几帧,
        },
        改动: [{ ...d.row.改动[0], 帧: 比官方快几帧, ...改动 }],
      }
    }
    const wait = change(official, [['60', ['59']]], 1)
    list('别的种类.json', { 稿子: [row(wait, { 房间: '开头' }, 1)] })
    eq((await go()).p.entries.add, ['2bg-opening'])
    eq((await get<Page>('2bg-opening.json')).download!.name, '2BG.tas')
    // It takes in a room and saves more: the same place, at the same address.
    const more = change(wait, [['40,R', ['38,R']]], 2)
    list('别的种类.json', { 稿子: [row(more, { 房间: '开头、g-01' }, 3)] })
    list('讲解.json', { '2BG_、g-01': { frames: 3, zh: '开头不等了。', en: 'No wait at the start.' } })
    const next = await go()
    eq([next.p.entries.add, next.p.entries.change], [[], ['2bg-opening']])
    eq(
      next.rows.notes.filter((n) => n.startsWith('短说明')),
      [],
    )
    const page = await get<Page>('2bg-opening.json')
    eq([page.rooms, page.frames, page.short], [['', 'g-01'], 3, '开头不等了。'])
    eq((await get<FilePage>('official/2bg.json')).ours!.done, ['2bg-opening'])
    // One that is played on its own has a file, and the address goes by that.
    const single = '别的种类/单处/2BG_开头_g-01_3f.tas'
    mkdirSync(join(dir, '别的种类/单处'), { recursive: true })
    note(single, more)
    list('别的种类.json', { 稿子: [row(more, { 房间: '开头、g-01', 单处文件: single }, 3)] })
    eq((await sync()).p.entries.add, [])
    await db.query("delete from atelier_next.entries where chapter='2BG'")
    eq((await sync()).p.entries.add, ['2bg-opening-g-01'])
    note(single.replace('开头_g-01_', '开头_'), more)
    list('别的种类.json', {
      稿子: [row(more, { 房间: '开头、g-01', 单处文件: '别的种类/单处/2BG_开头_3f.tas' }, 3)],
    })
    eq((await sync()).p.entries.add, ['2bg-opening'])
  })
  await t.test('a visitor sends one in: whoever takes the files out reads 开头', async () => {
    const text = change(early, [['28', ['27']]], 1)
    const data = { kind: 'tas', text, how: '再少等 1 帧', how_en: 'Waits 1f less', by: 'Player C' }
    const secret = uid('s')
    const expires = new Date(Date.now() + 86400e3).toISOString()
    await put(env.db, 'tokens', { id: hash(secret), owner: 'Noel', method: 'password', expires })
    const cookie = `atelier=${secret}; atelier_signed=1`
    const headers = { origin: 'http://localhost:5175', 'content-type': 'application/json', cookie }
    const res = await app.request('/api/next/submissions', {
      method: 'POST',
      headers,
      body: JSON.stringify(data),
    })
    eq(res.status, 201, await res.clone().text())
    await db.query("update atelier_desk.submissions set stage='listed',listed=now()")
    await db.query('update atelier_next.state set rev=rev+1')
    const [e] = (await get<Index>('index.json')).entries.filter((e) => e.sender)
    eq([e.rooms, e.frames], [[''], 1])
    assert.match(e.id, /^6c-opening-u/)
    const out = mkdtempSync(join(tmpdir(), 'atelier-out-'))
    const said = (await waiting(db, join(out, 'new'))).join('\n')
    assert.match(said, /6C 开头，-1f/)
  })
})
