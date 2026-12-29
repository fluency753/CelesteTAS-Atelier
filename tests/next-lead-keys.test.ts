// A lead that comes with a .tas: what the sync takes, what its page says, and what it leaves alone.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { HistoryPage, Index, Page, Piece, Updates } from '../next/api.js'
import { split } from '../next/core.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build } from '../scripts/next-build.js'
import { describe, fileOf, load, missing, plan, total, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import type { Chapter } from '../server/next-data.js'
import { makeApp } from '../server/http.js'
import { EXTRA, at, change, drawn, folder, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

test('a lead with a file', async (t) => {
  const repo = world()
  const five = [1, 2, 3, 4, 5].map((n): [string, string[]] => ['r-0' + n, [`${20 + n},R`, `${10 + n},R,J`]])
  repo.commit('More rooms', { '6C.tas': timed(five), '8C.tas': timed(five) }, at(1))
  // 5A reads this one. Its own file stays the same, and everything after these lines moves.
  repo.commit('+0f 5S.tas from Ada', { '5S.tas': '# One\n# Two\n' + repo.at(repo.head, '5S.tas') }, at(1), 'Bot') // prettier-ignore
  /** The first line of these rooms some frames shorter, or longer. `saved`: what the timing says about it. */
  const paced = (text: string, by: Record<string, number>, saved = 0) => {
    const lines = split(text)
    const edits = Object.entries(by).map(([room, n]): [string, string[]] => {
      const line = lines[lines.indexOf('#lvl_' + room) + 1].trim()
      return [line, [line.replace(/^\d+/, (was) => String(+was - n))]]
    })
    return change(text, edits, saved)
  }
  const official = (chapter: string) => repo.at(repo.head, chapter + '.tas')!
  const env = await local(55771)
  t.after(() => env.stop())
  const db = env.db.pool
  const app = makeApp(env.db, 'http://localhost:5175', users, repo.fetch)
  const call = (path: string) => app.request('/api/next/' + path)
  const get = async <T>(path: string) => {
    const res = await call(path)
    eq(res.status, 200, path)
    return (await res.json()) as T
  }
  const textAt = async (url: string) => (await app.request(new URL(url).pathname)).text()

  const dir = mkdtempSync(join(tmpdir(), 'atelier-keys-'))
  mkdirSync(join(dir, 'leads'))
  const leadsIn = join(dir, 'leads.json')
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const seeds = await repo.record()
  const sync = async (remove = true) => {
    const have = await load(db)
    const histories = { ...seeds.chapters, ...Object.fromEntries(have.official) }
    const before = { ...have, entries: [...have.entries.values()], file: fileOf(db) }
    const rows = await build(dir, { ...EXTRA, leadsIn }, histories, before, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    return {
      p,
      n: total(p, remove),
      lines: describe(p, rows, have, remove).join('\n'),
      notes: rows.notes.filter((n) => n.startsWith('没放上去')),
      go: () => write(db, p, rows, have, seeds, remove),
    }
  }
  const go = async () => {
    const next = await sync()
    await next.go()
    const again = await sync()
    eq(again.n, 0, 'nothing to write the second time: ' + again.lines)
    return next
  }

  /* ---------- ours of 6C has two changes. One lead goes on from there, one from the official 8C ---------- */
  const [six, eight] = ['6C', '8C'].map(official)
  const one = (room: string) => ({ room, frames: 1, single: `single/6C_${room}_1f.tas`, text: paced(six, { [room]: 1 }, 1) }) // prettier-ignore
  const words = [
    '-3f 6C 0:01.000(1) -> 0:01.000(1)',
    ...[1, 2, 3].map((n) => `-1f [r-0${n}]: 早 ${n} 帧起跳`),
  ]
  const ours = (rooms: string[]): Mine => ({
    chapter: '6C',
    text: paced(six, Object.fromEntries(rooms.map((r) => [r, 1])), rooms.length),
    changes: rooms.map(one),
  })
  const first = ours(['r-01', 'r-02'])
  await folder(dir, repo, [first], words, ['6C', '8C'])
  const lead = {
    ...{ id: '6c-r-04-lead', chapter: '6C', rooms: ['r-04'], frames: 1, how: '早 1 帧出房，后面等掉了' },
    ...{ by: [EXTRA.uploader], gap: '还差 1 帧', at: seeds.chapters['6C'].now.commit },
  }
  // A frame early in r-04, and in r-05 it is waited for.
  const waits = paced(first.text, { 'r-04': 1, 'r-05': -1 })
  const zero = { ...lead, file: '6c-r-04-lead.tas', on: 'ours', plays_through: true }
  const other = {
    ...lead,
    id: '8c-r-02-lead',
    chapter: '8C',
    rooms: ['r-02', 'r-03'],
    how: '人再高一点就过去了',
  }
  const dies = { ...other, file: '8c-r-02-lead.tas', on: 'official', sure: '死在 r-03 的刺上。' }
  const falls = paced(eight, { 'r-02': 3 }) + '# 试到一半\n'
  const put2 = (...list: object[]) => put('leads.json', JSON.stringify(list))

  await t.test('without a file it is what it always was', async () => {
    put2(lead, other)
    await go()
    const page = await get<Page>(lead.id + '.json')
    eq(
      [page.changes, page.download, page.made_on, page.plays_through],
      [undefined, undefined, undefined, undefined],
    )
    eq(
      page.compare.map((r) => [r.room, r.versions.map((v) => v.name)]),
      [['r-04', ['官方版（现在的）']]],
    )
  })
  const records = async () =>
    Object.entries((await get<Index>('index.json')).chapters).map(([id, c]) => [id, c.state, c.faster_by])
  const was = await records()
  put('leads/' + zero.file, waits)
  put('leads/' + dies.file, falls)

  await t.test('its keys, the file, and what it was made from are on its page', async () => {
    put2(zero, dies)
    const next = await go()
    eq([next.p.entries.add, next.p.entries.change.sort(), next.notes], [[], [lead.id, other.id], []])
    assert.match(next.lines, /~ 6c-r-04-lead：.*按键/)
    const page = await get<Page>(lead.id + '.json')
    eq([page.status, page.rooms, page.plays_through, page.frames], ['lead', ['r-04'], true, 1])
    eq([page.made_on!.frames, await textAt(page.made_on!.file)], [178, first.text])
    eq(
      page.changes!.map((c) => [c.room, c.old, c.new]),
      [
        ['r-04', ['24,R'], ['23,R']],
        ['r-05', ['25,R'], ['26,R']],
      ],
    )
    const { download } = page
    eq([await textAt(download!.url), download!.replayed, download!.name], [waits, null, '6c-r-04-lead.tas'])
    assert.match(page.apply!, /^这是线索的按键，没做成，也没核过。/)
    // The room it names, and the one it waits in. What it is held against is ours.
    eq(
      page.compare.map((r) => [r.room, r.against, r.versions.map((v) => [v.id, v.name])]),
      ['r-04', 'r-05'].map((room) => [
        room,
        'on',
        [
          ['official', '官方版（现在的）'],
          ['new', '这条线索'],
          ['on', '收录版'],
        ],
      ]),
    )
    const [, made] = page.compare[0].versions
    const { lines } = await get<{ lines: string[] }>(`text/6c/${made.text}.json`)
    eq(lines.includes('  23,R'), true)
    // Of the other one nobody says that it gets anywhere.
    const page2 = await get<Page>(other.id + '.json')
    eq([page2.made_on, page2.plays_through, page2.sure], [undefined, undefined, dies.sure])
    eq(
      page2.compare.map((r) => [r.room, r.against, r.versions.slice(0, 2).map((v) => v.id)]),
      [
        ['r-02', undefined, ['official', 'new']],
        ['r-03', undefined, ['official', 'y300101']],
      ],
    )
    const [news] = (await get<Updates>('updates.json')).batches
    eq([news.add, news.change.map((e) => e.id).sort()], [[], [lead.id, other.id]])
  })
  await t.test('it counts for nothing: not in the sums, and nobody is told that it is here', async () => {
    eq(await records(), was)
    const { entries } = await get<HistoryPage>('history/6c.json')
    eq(entries.map((e) => e.id).sort(), ['6c-r-01', '6c-r-02'])
  })

  await t.test('its route is drawn, up to where she dies', async () => {
    const list = [
      drawn(dir, '6C', waits, {}, { 线索: lead.id, 不一样的房间: ['r-04', 'r-05'] }),
      // It never got to the end. What is said about its time does not have to be right.
      drawn(dir, '8C', falls, {}, { 线索: other.id, 不一样的房间: dies.rooms, 总计时: 0, 计时种类: '没写' }),
      drawn(dir, '8C', eight, {}, { 线索: other.id, 不一样的房间: dies.rooms }),
    ]
    const edit = (nth: number, more: (track: any) => object) => {
      const file = join(dir, 'routes', list[nth].路线)
      const track = JSON.parse(readFileSync(file, 'utf8'))
      writeFileSync(file, JSON.stringify({ ...track, ...more(track) }))
    }
    // A chapter is over when the game takes the keys away.
    edit(0, ({ 事件, n }) => ({ 事件: [...事件, [n - 1, 'cutscene', 'end']] }))
    /** The second one is over in r-03, some frames after it came in. What follows is what the game did then. */
    const cutAt = (row: number, death: boolean) =>
      edit(1, ({ 房间: [r1, r2, b], 事件, t }) => {
        const n = b[1] + row + 10
        return {
          n,
          段: [{ 行: [0, n - 1] }],
          房间: [r1, r2, [b[0], b[1], n - 1]],
          事件: [...事件.slice(0, 2), ...(death ? [[b[1] + row, 'death', null]] : [])],
          t: t.slice(0, n),
          总计时: 0,
          没放的: -n,
        }
      })
    cutAt(9, true)
    put('routes/index_线索.json', JSON.stringify(list))
    const next = await go()
    eq(next.notes.length, 1, 'the official file is not that of the lead')
    assert.match(
      next.notes[0],
      /^没放上去的线索路线：tracks\/8C_\w+\.json：不是线索 8c-r-02-lead 现在带的那一份$/,
    )
    const routeOf = async (id: string, nth = 0) => {
      const way = (await get<Page>(id + '.json')).compare[nth].versions.find((v) => v.id === 'new')!
      return way.route ? get<Piece>(`routes/${way.route}.json`) : undefined
    }
    const [whole, wait] = [await routeOf(lead.id), await routeOf(lead.id, 1)]
    eq([!!whole, !!wait && wait.over], [true, undefined])
    eq((whole as Piece).over, undefined)
    eq((await routeOf(other.id))!.over, undefined)
    // Its keys in r-03 are the official ones. She comes in another way, and that is what there is to see.
    const over = (await routeOf(other.id, 1)) as Piece
    eq([over.over, over.px.length - 1], ['died', over.timer])
    eq(over.runs.reduce((sum, [n]) => sum + n, 0), over.timer, 'no keys behind that') // prettier-ignore
    eq(over.timer, 9)
    cutAt(9, false)
    put('routes/index_线索.json', JSON.stringify(list.slice(0, 2)))
    await go()
    const stuck = (await routeOf(other.id, 1)) as Piece
    eq([stuck.over, stuck.timer], ['stuck', 18])

    // Without the list, or with one that nobody can read, what the site has stays.
    for (const text of ['[', '[]']) {
      put('routes/index_线索.json', text)
      eq((await sync()).p.tracks.gone, [], text)
    }
    put('routes/index_线索.json', JSON.stringify(list.slice(0, 2)))
  })

  await t.test('one that is not right stays as it was, and nothing else waits for it', async () => {
    const extra = { ...lead, id: '8c-r-01-lead', chapter: '8C', rooms: ['r-01'], how: '再早 1 帧' }
    const wrong: [what: string, more: object, text: string | null, why: RegExp][] = [
      ['no such file', { file: 'nope.tas' }, null, /：没有 leads 文件夹里的 nope\.tas$/],
      ['a path', { file: '../6C.tas' }, null, /file 只写文件名，像 6a-05-lead\.tas$/],
      ['on what', { on: undefined }, null, /on 没有写$/],
      ['on something else', { on: '收录版' }, null, /on 要写 ours 或者 official$/],
      ['the same', {}, first.text, /和收录版（\d+ 帧）一样，一间都没改$/],
      [
        'another chapter',
        { on: 'official' },
        official('4C'),
        /的房间和 \d{4}-\d\d-\d\d 的官方版对不上，少了 r-04、r-05，/,
      ],
      [
        'other rooms',
        {},
        first.text.replace('#lvl_r-05', '#lvl_r-06'),
        /的房间和收录版（178 帧）对不上，少了 r-05，要写整章的$/,
      ],
      ['cut off', {}, first.text.split('#lvl_r-04')[0], /对不上，少了 r-04、r-05，要写整章的$/],
      ['not the room it is about', {}, paced(first.text, { 'r-03': 1 }), /换的是 r-03，线索写的是 r-04$/],
      ['a command', {}, waits.replace('#lvl_r-02', 'console kill\n#lvl_r-02'), /第 \d+ 行“console kill”不能有/], // prettier-ignore
      ['a breakpoint', {}, waits.replace('#lvl_r-02', '***\n#lvl_r-02'), /第 \d+ 行“\*\*\*”不能有/],
      ['words for us', {}, waits + '# 见 survey2.py\n', /第 \d+ 行的注释里有“survey2\.py”，外面的人看不懂/],
      ['not as long', {}, paced(first.text, { 'r-04': 1 }, 1), /总计时不变，可是 .* 里的计时是 \d+，收录版/],
    ]
    for (const [what, more, text, why] of wrong) {
      put('leads/' + zero.file, text ?? waits)
      put2({ ...zero, ...more }, dies, extra)
      const next = await sync()
      eq([next.p.entries, next.notes.length], [{ add: [extra.id], change: [], gone: [] }, 1], what)
      assert.match(next.notes[0], why, what)
      assert.match(next.notes[0], /6c-r-04-lead：/, what)
      // Its file is not one that nobody needs.
      eq([next.p.files.gone, next.p.tracks.gone], [[], []], what)
    }
    put('leads/' + zero.file, waits)
    // Nobody of ours is there to go on from.
    put2({ ...zero, id: extra.id, chapter: '8C' }, zero, dies)
    assert.match((await sync()).notes[0], /8c-r-01-lead：on 写着 ours，可是 8C 没有收录版$/)
    put2(zero, dies)
    eq((await sync()).n, 0)
  })

  await t.test('when ours gets faster, it stays with the file that it was made from', async () => {
    await folder(dir, repo, [ours(['r-01', 'r-02', 'r-03'])], words, ['6C', '8C'])
    // Every file that was ours lies here.
    mkdirSync(join(dir, '以前'))
    put(`以前/6C_${hash(first.text).slice(0, 12)}.tas`, first.text)
    await go()
    const page = await get<Page>(lead.id + '.json')
    eq([page.made_on!.frames, await textAt(page.made_on!.file)], [178, first.text])
    eq(
      page.compare[0].versions.map((v) => [v.id, v.name]),
      [
        ['official', '官方版（现在的）'],
        ['new', '这条线索'],
        ['on', '改自的收录版'],
      ],
    )
    eq(page.changes!.length, 2, 'what is new in ours is no change of this one')
    // Written anew on ours of today, it is held against that one, and the one before is not needed any more.
    const today = paced(ours(['r-01', 'r-02', 'r-03']).text, { 'r-04': 1, 'r-05': -1 })
    put('leads/' + zero.file, today)
    await go()
    const again = await get<Page>(lead.id + '.json')
    eq([again.made_on!.frames, again.changes!.length], [177, 2])
    eq((await load(db)).files.has(hash(waits)), false)
  })
  await t.test('it came true: the page still has what was tried', async () => {
    put2({ ...zero, done_by: '6c-r-03' }, dies)
    await go()
    const page = await get<Page>(lead.id + '.json')
    eq([page.done_by, page.changes!.length], ['6c-r-03', 2])
    // And without a file again.
    put2({ ...lead, done_by: '6c-r-03' }, dies)
    rmSync(join(dir, 'leads', zero.file))
    await go()
    const { changes, compare } = await get<Page>(lead.id + '.json')
    eq([changes, compare.length], [undefined, 1])
  })

  await t.test('ours of a chapter that reads another file: it was made on what it was made on', async () => {
    const [sixes, five] = [ours(['r-01', 'r-02', 'r-03']), official('5A')]
    const room = (by: number): Mine => ({
      chapter: '5A',
      text: paced(five, { 'a-01': by }, by),
      changes: [{ ...{ room: 'a-01', frames: by }, single: `single/5A_a-01_${by}f.tas`, text: paced(five, { 'a-01': by }, by) }], // prettier-ignore
    })
    const both = [...words, '-2f 5A 0:01.000(1) -> 0:01.000(1)', '-1f [a-01]: 早 1 帧起步', '-2f [a-01]: 早 2 帧起步'] // prettier-ignore
    await folder(dir, repo, [sixes, room(1)], both, ['5A', '6C', '8C'])
    const on = { ...lead, id: '5a-z-01-lead', chapter: '5A', rooms: ['z-01'], on: 'ours' }
    put('routes/index_线索.json', '[]')
    put('leads/5a-z-01-lead.tas', paced(room(1).text, { 'z-01': 1 }))
    put2({ ...lead, done_by: '6c-r-03' }, dies, { ...on, at: repo.head, file: '5a-z-01-lead.tas' })
    await go()
    const base = async () => (await load(db)).entries.get('5a-z-01-lead')!.base
    const was = await base()
    eq(was.commit, repo.head)
    // The list of what was ours names the commit before that one, where the file of the chapter was the same.
    await folder(dir, repo, [sixes, room(2)], both, ['5A', '6C', '8C'])
    const name = `5A_${hash(room(1).text).slice(0, 12)}.tas`
    put('以前/' + name, room(1).text)
    const reads = { '5S.tas': split(repo.at(repo.head, '5S.tas')!) }
    const more = {
      文件: '以前\\' + name,
      改自: repo.commits[0].sha,
      上线: '2030-01-04 16:34',
      换下: '2030-01-04 18:00',
    }
    put('routes/index_上一版.json', JSON.stringify([drawn(dir, '5A', room(1).text, reads, more)]))
    const next = await go()
    eq([next.notes, next.p.entries.change], [[], ['5a-a-01']])
    eq(await base(), was)
    const [older] = ((await load(db)).chapters.get('5A') as Chapter).older!
    eq([older.sha, older.base.commit], [hash(room(1).text), repo.head])
  })
})
