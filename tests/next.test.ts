import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  ChapterPage,
  FileList,
  FilePage,
  HistoryPage,
  Index,
  Page,
  Piece,
  RoomMap,
  TextPage,
  Updates,
} from '../next/api.js'
import { flat, frames, split, times } from '../next/core.js'
import { fromText } from '../next/keys.js'
import { unpack } from '../next/route.js'
import { Refused, build, type Extra } from '../scripts/next-build.js'
import { counter } from '../scripts/next-copy.js'
import { fill, keep } from '../scripts/next-online.js'
import {
  Changed,
  describe,
  fileOf,
  keepLeads,
  load,
  missing,
  plan,
  steady,
  total,
  write,
} from '../scripts/next-sync.js'
import { people, users } from '../scripts/fixtures.js'
import { local, migrate } from '../scripts/local.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { CHAPTERS, checkOfficial, type Now } from '../server/next-official.js'
import { pool } from '../server/store.js'
import { EXTRA, ROOMS, at, change, drawn, folder, ownChange, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const A = 'Player A with Model X'
const firstLine = (chapter: string, room: number) => ROOMS[chapter][room][1][0]
const keys = (line: string) => line.split(/,(.*)/)[1]
/** The same keys, some frames shorter. */
const shorter = (line: string, by: number) => [`${parseInt(line) - by},${keys(line)}`]

test('the new site: sync, pages and the official repository', async (t) => {
  const repo = world()
  const env = await local(55691)
  t.after(() => env.stop())
  const db = env.db.pool
  await people(env.db)
  const origin = 'http://localhost:5175'
  const app = makeApp(env.db, origin, users, repo.fetch)
  const call = (path: string, init?: RequestInit) => app.request('/api/next/' + path, init)
  const get = async <T>(path: string) => {
    const res = await call(path)
    eq(res.status, 200, path)
    return (await res.json()) as T
  }
  /** Everything in the old tables, as one number. Without what failed, which is still noted down there. */
  const oldTables = async () => {
    const names = await db.query("select tablename as t from pg_tables where schemaname='atelier' order by 1")
    eq(names.rows.length, 16)
    const kept = names.rows.filter(({ t }) => t !== 'errors')
    const sums = await Promise.all(
      kept.map(({ t }) =>
        db.query(
          `select coalesce(md5(string_agg(x::text,'' order by x::text)),'') as sum from atelier.${t} x`,
        ),
      ),
    )
    return sums.map((r) => r.rows[0].sum).join()
  }
  const untouched = await oldTables()

  /* ---------- a folder with four changes in three chapters ---------- */
  const two = repo.at(repo.head, '2B.tas')!
  const five = repo.at(repo.head, '5S.tas')!
  const [a, b, c] = [0, 1, 2].map((i) => firstLine('2B', i))
  const inA: [string, string[]] = [a, shorter(a, 1)]
  const inB: [string, string[]] = [b, shorter(b, 2)]
  const inC: [string, string[]] = [c, ['1,D', ...shorter(c, 2)]]
  const openFive = repo.at(repo.head, '5A.tas')!.replace('Read,5S,Start,End\n', five)
  const s1 = split(five)[2].trim()
  const mine: Mine[] = [
    {
      chapter: '2B',
      text: change(two, [inA, inB, inC], 4),
      changes: [
        { room: 'r-01', frames: 1, single: 'single/2B_r-01_1f.tas', text: change(two, [inA], 1) },
        { room: 'r-02', frames: 2, single: 'single/2B_r-02_2f.tas', text: change(two, [inB], 2) },
        { room: 'r-03', frames: 1, by: '乙' },
      ],
    },
    {
      chapter: '5A',
      text: change(openFive, [[s1, shorter(s1, 1)]], 1),
      changes: [{ room: 's-01', frames: 1 }],
    },
  ]
  const words = [
    '-3f 2B 0:01.000(1) -> 0:01.000(1)',
    '-1f [r-01]: 早 1 帧起跳',
    '-2f [r-02，3 旗]: 少等 2 帧',
    '-1f 5A 0:01.000(1) -> 0:01.000(1)',
  ]
  const extra: Extra = {
    ...EXTRA,
    texts: {
      '2b-r-03': { how: '早 1 帧落地。' },
      '5a-s-01': { how: '早 1 帧起步', detail: '在被引用的文件里。' },
    },
    notes: { '2b-r-03': { alone: null, checked_with: ['2b-r-01'] } },
    leads: [
      {
        id: '3a-r-02-lead',
        chapter: '3A',
        rooms: ['r-02'],
        frames: 1,
        how: '人再高一点就接得上',
        by: ['Player A with Model X'],
        gap: '高度差 0.5 像素',
        gap_size: 0.5,
        tried: ['小改了一遍，没有。'],
        sure: '编的。',
        at: repo.commits[0].sha,
      },
    ],
  }
  const dir = mkdtempSync(join(tmpdir(), 'atelier-next-'))
  await folder(dir, repo, mine, words, ['2B', '5A'])
  const seeds = await repo.record()
  const seen = mkdtempSync(join(tmpdir(), 'atelier-seen-'))
  const sync = async (more: Partial<Extra> = {}, remove = false, to = db) => {
    const have = await load(to, seen)
    eq(have, await load(to), 'the same with what was read before')
    const official = { ...seeds.chapters, ...Object.fromEntries(have.official) }
    const known = {
      entries: [...have.entries.values()],
      tracks: have.tracks,
      chapters: have.chapters,
      file: fileOf(to),
    }
    const rows = await build(dir, { ...extra, ...more }, official, known, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    return {
      p,
      rows,
      n: total(p, remove),
      lines: describe(p, rows, have, remove),
      keep: () => keepLeads(p, have, 'leads.json'),
      go: () => write(to, p, rows, have, seeds, remove),
    }
  }

  await t.test('nothing to show before the first sync', async () => {
    eq((await call('index.json?quick=1')).status, 503)
    const errors = await db.query('select count(*)::int as n from atelier.errors')
    eq(errors.rows[0].n, 0, 'that is not a failure')
  })
  await t.test('a sync lists first, writes once, and finds nothing the second time', async () => {
    const first = await sync()
    eq(first.p.entries.add, ['2b-r-01', '2b-r-02', '2b-r-03', '5a-s-01', '3a-r-02-lead'])
    assert.match(first.lines[0], /新增 5，改 0/)
    eq((await load(db)).entries.size, 0, 'a plan writes nothing')
    await first.go()
    const again = await sync()
    eq(
      [again.n, again.lines.slice(0, 2)],
      [0, ['优化点：新增 0，改 0，清单里没有了 0', '各章：新增 0，改 0']],
    )
    await migrate(env.db)
    eq((await sync()).n, 0, 'running the migration again changes nothing')
  })
  await t.test(
    'histories that are missing are put in, if they end at the commit the site knows',
    async () => {
      const lost = ['3HC', 'any']
      await db.query('delete from atelier_next.official where chapter=any($1)', [lost])
      const known = (sha: string) => db.query('update atelier_next.state set head=$1', [sha])
      const no = (e: unknown) =>
        e instanceof Refused && /official\.json 记到官方的 \w{7}，库里查到 \w{7}/.test(e.message)
      await known(repo.commits[0].sha)
      await assert.rejects(sync(), no)
      await known(repo.head)
      const next = await sync()
      eq(next.p.official, lost)
      assert.match(next.lines.join('\n'), /官方历史：放进 2 份稿子的/)
      // Somebody opened the site between the list and the writing, and it looked at GitHub.
      await known(repo.commits[0].sha)
      await assert.rejects(next.go(), no)
      eq((await load(db)).official.has('any'), false)
      await known(repo.head)
      await next.go()
      eq((await sync()).n, 0)
    },
  )
  await t.test('a sync refuses a folder that does not add up', async () => {
    const file = join(dir, '2B.tas')
    const text = readFileSync(file, 'utf8')
    const refuse = (what: RegExp, more: Partial<Extra> = {}) =>
      assert.rejects(sync(more), (e) => e instanceof Refused && what.test(e.message))
    writeFileSync(file, text + '\n')
    await refuse(/2B：2B\.tas 的 SHA-256 和清单不一致/)
    writeFileSync(file, text)
    await refuse(/2b-r-03：没有说明/, { texts: { '5a-s-01': extra.texts['5a-s-01'] } })
    await refuse(/不认识的署名：乙/, { who: [['甲会话', 'A']] })
    const [lead] = extra.leads
    await refuse(/“照抄官方”要写成“接续官方版”/, { leads: [{ ...lead, tried: ['后面照抄官方的。'] }] })
    await refuse(/3a-r-02-lead：写着已经做成，见 2b-r-09/, { leads: [{ ...lead, done_by: '2b-r-09' }] })
    const list = readFileSync(join(dir, 'fastest.json'), 'utf8')
    writeFileSync(join(dir, 'fastest.json'), list.replace('"房间":"r-03"', '"房间":"r-02"'))
    await refuse(/r-03 里有一处不同，清单里没有认领它的改动/)
    writeFileSync(join(dir, 'fastest.json'), list.replace('"实机":"通过 2030-01-04"', '"实机":"还没跑"'))
    await refuse(/没有写实机跑得怎么样/)
    writeFileSync(join(dir, 'fastest.json'), list)
    eq((await sync()).n, 0)
  })

  await t.test('two changes in one room are named by the list, and the newest sentences count', async () => {
    const lines = ROOMS['2B'][1][1]
    const [one, last] = [lines[0], lines.at(-1)!]
    assert(one !== last)
    const early: [string, string[]] = [one, shorter(one, 1)]
    const late: [string, string[]] = [last, shorter(last, 1)]
    const both = [
      { room: 'r-02 前一处', frames: 1, single: 'single/2B_r-02_1_1f.tas', text: change(two, [early], 1) },
      { room: 'r-02 后一处', frames: 1, single: 'single/2B_r-02_1f.tas', text: change(two, [late], 1) },
    ]
    const other = mkdtempSync(join(tmpdir(), 'atelier-next-'))
    const say = [
      '-2f 2B 0:01.000(1) -> 0:01.000(1)',
      '-1f [r-02，9 旗]: 先',
      '-1f [r-02 末尾]: 后，再往后照搬',
    ]
    await folder(other, repo, [{ chapter: '2B', text: change(two, [early, late], 2), changes: both }], say)
    // An older file with more in it stays where it was.
    const old = join(other, '旧_9处_各章优化说明汇总.txt')
    writeFileSync(old, say.join('\n').replaceAll('先', '旧的'))
    utimesSync(old, 1e9, 1e9)
    const none = { entries: [], tracks: new Map<string, string>() }
    const rows = await build(other, EXTRA, seeds.chapters, none, repo.textAt)
    eq(
      rows.entries.map((e) => [e.id, e.part, e.flag, e.how]),
      [
        ['2b-r-02-1', '前一处', '9 旗', '先'],
        ['2b-r-02-2', '后一处', undefined, '后，再往后接续官方版'],
      ],
    )
    eq(rows.notes, ['说明用的是 试验_3处_各章优化说明汇总.txt', '2B：收录版的路线还没导出，页面上先只比按键'])
    writeFileSync(join(other, '新_4处_各章优化说明汇总.txt'), [...say, '-7f [r-01]: 没有这一处'].join('\n'))
    utimesSync(join(other, '新_4处_各章优化说明汇总.txt'), 4e9, 4e9)
    assert.match(
      (await build(other, EXTRA, seeds.chapters, none, repo.textAt)).notes[1],
      /没用上：2B r-01 -7f/,
    )
  })

  await t.test('two changes that meet on the same lines: our file says how that room is played', async () => {
    const [r1, r2, r3] = ROOMS['2B'].map(([, lines]) => lines)
    const line = r2[2]
    const [first, last]: [string, string[]][] = [[r1[0], shorter(r1[0], 1)], [r3[0], shorter(r3[0], 1)]] // prettier-ignore
    const one = change(two, [first, [line, shorter(line, 1)]], 2)
    const other = change(two, [[line, ['1,D', ...shorter(line, 2)]], last], 2)
    /** Both at once: the room where they meet is played in a third way. */
    const both = (...more: [string, string[]][]) =>
      change(two, [first, [line, ['1,D,X', ...shorter(line, 3)]], last, ...more], 4)
    const list = (text = both()): Mine[] => [
      {
        chapter: '2B',
        text,
        changes: [
          { room: 'r-01、r-02', frames: 2, single: 'single/2B_r-01_r-02_2f.tas', text: one },
          { room: 'r-02、r-03', frames: 2, single: 'single/2B_r-02_r-03_2f.tas', text: other },
        ],
      },
    ]
    const rows = async (mine: Mine[]) => {
      const at = mkdtempSync(join(tmpdir(), 'atelier-next-'))
      await folder(at, repo, mine, ['-4f 2B 0:01.000(1) -> 0:01.000(1)', '-2f [r-01、r-02]: 先', '-2f [r-02、r-03]: 后']) // prettier-ignore
      const none = { entries: [], tracks: new Map<string, string>() }
      return build(at, EXTRA, seeds.chapters, none, repo.textAt)
    }
    const { entries, chapters, files, notes } = await rows(list())
    const text = (sha: string) => files.find((f) => f.sha === sha)!.body.toString()
    eq(
      entries.map((e) => [e.id, e.how, e.blocks!.map((b) => [b.room, ...b.new]), e.starts]),
      [
        ['2b-r-01-r-02', '先', [['r-01', shorter(r1[0], 1)[0]], ['r-02', shorter(line, 1)[0]]], { 'r-01': 0, 'r-02': 2 }], // prettier-ignore
        ['2b-r-02-r-03', '后', [['r-02', '1,D', shorter(line, 2)[0]], ['r-03', shorter(r3[0], 1)[0]]], { 'r-02': 2, 'r-03': 0 }], // prettier-ignore
      ],
      'each is told the way it was found',
    )
    eq(
      entries.map((e) => text(e.download!.sha)),
      [one, other],
      'and its file is the one that ran',
    )
    const ours = chapters.find((c) => c.id === '2B')!.ours[0]
    eq([text(ours.sha), ours.frames], [both(), entries[0].base!.frames - 4])
    assert.ok(
      notes.includes('2B r-02：有几处改动叠在一起，或者后来的换掉了前面的，收录版里这一间照整章的文件'),
    )
    const no = (mine: Mine[], what: RegExp) =>
      assert.rejects(rows(mine), (e) => e instanceof Refused && what.test(e.message))
    const more: [string, string[]] = [r3[3], ['1,D', ...shorter(r3[3], 1)]]
    await no(list(both(more)), /^2B：r-03 里有一处不同，清单里没有认领它的改动$/)
    const third: Mine['changes'][number] = { room: 'r-02、r-03', frames: 0, each: [['r-02', 1, '早', 'Early'], ['r-03', -1, '等', 'Waits']] } // prettier-ignore
    await no([{ ...list()[0], changes: [...list()[0].changes, third] }], /^2B r-02、r-03：r-02 里有几处改动叠在一起，每一处都要有单处文件$/) // prettier-ignore
  })
  await t.test('a room that is visited twice has the visit in its name', async () => {
    const again = world()
    const visits = ROOMS['9'].map(([r, l], i): [string, string[]] => [['c-00 (0)', 'c-00 (1)', r][i], l])
    again.commit('Twice in one room', { '9.tas': timed(visits) }, at(3))
    const nine = again.at(again.head, '9.tas')!
    const [inA, inB] = visits.map(([, [l]]): [string, string[]] => [l, shorter(l, 1)])
    const single = 'single/9_c-00_0_1f.tas'
    const changes = [
      { room: 'c-00 (0) 末尾', frames: 1, single, text: change(nine, [inA], 1) },
      { room: 'c-00 (1)', frames: 1 }, // the rest of the chapter file is this one
    ]
    const dir = mkdtempSync(join(tmpdir(), 'atelier-next-'))
    const say = [
      '-2f 9 0:01.000(1) -> 0:01.000(1)',
      '-1f [c-00 (0) 末尾]: 第一次进来',
      '-1f [c-00 (1)]: 第二次',
    ]
    await folder(dir, again, [{ chapter: '9', text: change(nine, [inA, inB], 2), changes }], say)
    const texts = { '9-c-00-1': { how: '第二次进来' } }
    const { chapters } = await again.record()
    const none = { entries: [], tracks: new Map<string, string>() }
    const { entries } = await build(dir, { ...EXTRA, texts }, chapters, none, again.textAt)
    eq(
      entries.map((e) => [e.id, e.rooms, e.part, e.how, e.download!.name]),
      [
        ['9-c-00-0', ['c-00 (0)'], '末尾', '第一次进来', '9_c-00_0_1f.tas'],
        ['9-c-00-1', ['c-00 (1)'], undefined, '第二次进来', '9_c-00-1_1f.tas'],
      ],
    )
  })

  /* ---------- what the site answers ---------- */
  await t.test('the list, one place, one chapter', async () => {
    const res = await call('index.json?quick=1')
    eq(
      ['cache-control', 'x-robots-tag', 'link', 'access-control-allow-origin'].map((h) => res.headers.get(h)),
      [
        'public, max-age=0, s-maxage=30, stale-if-error=86400',
        'noindex',
        `<${origin}/join.txt>; rel="help", <${origin}/openapi.json>; rel="service-desc"`,
        '*',
      ],
    )
    const index = (await res.json()) as Index
    eq(
      [index.count, index.entries.map((e) => e.id)],
      [5, ['2b-r-01', '2b-r-02', '2b-r-03', '3a-r-02-lead', '5a-s-01']],
    )
    const { '2B': b2, '1A': a1, '3A': a3 } = index.chapters
    eq(
      [b2.state, b2.faster_by, b2.fastest.from, b2.fastest.game_check],
      ['faster_than_official', 4, 'atelier', 'pass'],
    )
    eq(b2.fastest.by, 'Player A with Model X、Player B')
    eq([a1.state, a1.fastest.by, a1.fastest.date], ['nothing_yet', 'Ada & Bo', at(2)])
    // Entries and our files have one time, the one of the sync that brought them.
    const { batches } = await get<Updates>('updates.json')
    const [{ at: uploaded }] = batches
    assert.match(uploaded, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/)
    assert.ok(Date.now() - Date.parse(uploaded) < 60e3)
    eq([...new Set([...index.entries.map((e) => e.uploaded), b2.fastest.date])], [uploaded])
    eq(
      batches.map((x) => [x.add.map((e) => e.id), x.change, x.gone]),
      [[['2b-r-01', '2b-r-02', '2b-r-03', '3a-r-02-lead', '5a-s-01'], [], []]],
    )
    eq(
      batches[0].files.map((f) => [f.chapter, f.was.frames, f.now.time, f.now.frames]),
      ['2B', '5A'].map((id) => {
        const { official, fastest } = index.chapters[id]
        return [id, official.frames, fastest.time, fastest.frames]
      }),
    )
    const came = new Map(batches[0].add.map((e) => [e.id, e]))
    eq([batches[0].by, came.get('2b-r-02')!.by, came.get('2b-r-02')!.flag], [A, [A], '3 旗'])
    eq(came.get('2b-r-03')!.by, ['Player B'], 'found by somebody else')
    eq(a3.state, 'leads_only')

    const e = await get<Page>('2b-r-02.json')
    eq(
      [e.how, e.part, e.by, e.alone, e.official],
      ['少等 2 帧', undefined, ['Player A with Model X'], true, { state: 'unchanged' }],
    )
    eq(e.flag, '3 旗')
    const [one] = e.changes!
    eq(
      [one.room, one.file, one.old, one.new, one.fits_official_now],
      ['r-02', '2B.tas', [b], shorter(b, 2), true],
    )
    eq(split(two)[one.from - 1].trim(), b, 'the line number is the one in the official file')
    eq(e.download!.replayed, 'game')
    const third = await get<Page>('2b-r-03.json')
    eq([third.alone, third.checked_with, third.download!.replayed], [null, ['2b-r-01'], null])
    const file = await call(new URL(third.download!.url).pathname.replace('/api/next/', ''))
    const body = await file.text()
    eq(body, change(two, [inC], 1), 'put together from the official file and this change alone')
    eq(file.headers.get('content-disposition'), 'attachment; filename="2B_r-03_1f.tas"')
    eq(file.headers.get('x-sha256'), hash(body))
    assert.match(file.headers.get('cache-control')!, /immutable/)

    const inside = await get<Page>('5a-s-01.json')
    eq([inside.changes![0].file, inside.download!.needs], ['5S.tas', []])
    const lead = await get<Page>('3a-r-02-lead.json')
    eq([lead.gap, lead.tried, lead.official_lines!.length], ['高度差 0.5 像素', ['小改了一遍，没有。'], 1])
    const page = await get<ChapterPage>('chapters/1a.json')
    eq(page.steps.map((s) => [s.by, s.change]).at(-1), [
      'Ada & Bo',
      page.steps[1].frames - page.steps[0].frames,
    ])
    eq(
      [page.rooms_without_route, (await get<ChapterPage>('chapters/2b.json')).rooms_without_route],
      [null, []],
    )
    for (const bad of [
      'nope.json',
      '9z-r-01.json',
      'chapters/9c.json',
      'files/000000000000/x.tas',
      'maps/000000000000.json',
    ])
      eq((await call(bad)).status, 404, bad)
  })
  await t.test('two at the same spot stay in the same order, however the database holds them', async () => {
    const brief =
      "update atelier_next.entries set brief=jsonb_set(brief,'{order}',to_jsonb($2::int)) where id=$1"
    const put = async (id: string, order: number) => {
      await db.query(brief, [id, order])
      await db.query('update atelier_next.state set rev=rev+1')
      return (await get<Index>('index.json?quick=1')).entries.slice(0, 2).map((e) => e.id)
    }
    const both =
      "select (brief->>'order')::int as n from atelier_next.entries where id like '2b-r-0_' order by id"
    const [{ n: one }, { n: two }] = (await db.query(both)).rows
    const order = ['2b-r-01', '2b-r-02']
    eq(await put('2b-r-02', one), order)
    // A row that is written anew comes last when all of them are read.
    eq(await put('2b-r-01', one), order)
    eq(await put('2b-r-02', two), order)
  })
  await t.test('a room can be drawn from three small answers', async () => {
    const e = await get<Page>('2b-r-02.json')
    const [place] = e.compare
    eq(
      place.versions.map((v) => v.id),
      ['official', 'new'],
    )
    const map = await get<RoomMap>(`maps/${place.map}.json`)
    eq(
      map.ents.map((x) => x.id),
      ['Spikes#1', 'EventTrigger#2'],
      'areas that only change the music are left out',
    )
    for (const way of place.versions) {
      const text = await get<TextPage>(`text/2b/${way.text}.json`)
      const lines = flat(text.lines, text.reads, text.path)
      const piece = await get<Piece>(`routes/${way.route}.json`)
      const from = lines.findIndex(([l]) => l === '#lvl_r-02') + 1
      const rows = lines.slice(from, from + 6).map(([l]) => l.trim())
      const drawn = unpack(
        piece,
        lines,
        rows,
        rows.map((_, i) => from + i),
      )
      // From the frame after entering the room, the keys are those of the lines as written.
      eq(drawn.keys.typed.slice(0, 20), fromText(rows).typed.slice(1, 21), way.id)
    }
    const other = await get<Page>('5a-s-01.json')
    const ours = other.compare[0].versions.find((v) => v.id === 'new')!
    const text = await get<TextPage>(`text/5a/${ours.text}.json`)
    eq(frames(flat(text.lines, text.reads)).length, frames(flat(split(mine[1].text))).length)
  })
  await t.test('what was found in the chapters is of use in those that play the same rooms', async () => {
    const all = async () =>
      new Map((await get<FileList>('official.json')).files.map((f) => [f.id, f.ours] as const))
    const nothing = { faster_by: 0, run: null, done: [], apart: [], waiting: [], stuck: [], leads: [] }
    const waiting = ['2b-r-01', '2b-r-02']
    let ours = await all()
    eq([ours.get('2B'), ours.get('1SH1')], [undefined, { state: 'nothing_yet', ...nothing }])
    eq(ours.get('2BG'), { state: 'changes_waiting', ...nothing, waiting })
    eq(ours.get('5S'), { state: 'changes_waiting', ...nothing, waiting: ['5a-s-01'] })
    eq(ours.get('3AG'), { state: 'leads_only', ...nothing, leads: ['3a-r-02-lead'] })
    // A whole run plays what its files play.
    eq(ours.get('any'), {
      ...{ state: 'changes_waiting', ...nothing },
      ...{ waiting: ['5a-s-01'], leads: ['3a-r-02-lead'] },
    })
    // The page of each change says the same the other way round, the whole runs first.
    const also = async (id: string) => (await get<Page>(id + '.json')).also_in
    const nowhere = { done: [], stuck: [], waiting: [] }
    eq(await also('2b-r-01'), { ...nowhere, waiting: ['2BG'] })
    eq(await also('5a-s-01'), { ...nowhere, waiting: ['any', '5S'] })
    eq(await also('3a-r-02-lead'), undefined)

    // Somebody plays it from start to finish in the real game, and leaves out what did not work.
    const played = mkdtempSync(join(tmpdir(), 'atelier-played-'))
    const golden = repo.at(repo.head, '202/2BG.tas')!
    const list = {
      放完: at(4),
      官方稿: 'before',
      我们的稿: 'played',
      稿子: [{ 稿: '2BG.tas', 官方: 150, 我们: 148 }],
    }
    const files = {
      'whole.json': JSON.stringify(list),
      'before/2B.tas': two,
      'before/2BG.tas': golden,
      'played/2B.tas': change(two, [inA, inB, inC], 4),
      'played/2B_up.tas': two,
      'played/2BG.tas': golden.replace(
        'Read,../2B,lvl_r-01,lvl_r-03',
        'Read,2B_up,lvl_r-01,lvl_r-02\nRead,2B,lvl_r-02,lvl_r-03',
      ),
    }
    for (const folder of ['before', 'played']) mkdirSync(join(played, folder))
    for (const [name, text] of Object.entries(files)) writeFileSync(join(played, name), text)
    const next = await sync({ whole: join(played, 'whole.json') })
    eq([next.n, next.lines.at(-1)], [78, '别的种类的实机结果：新增 78 份，改 0 份'])
    const stale = await sync({ whole: join(played, 'whole.json') })
    await next.go()
    // What was read before that is not written any more. It is read once more then, and that is written.
    await assert.rejects(stale.go(), Changed)
    let tries = 0
    const disturbed = async () => {
      const again = await sync({ whole: join(played, 'whole.json') })
      if (!tries++) await db.query('update atelier_next.state set rev=rev+1')
      await again.go()
    }
    await steady(disturbed, () => {})
    eq(tries, 2)
    const never = () => Promise.reject(new Changed(String(++tries)))
    await assert.rejects(
      steady(never, () => {}),
      { message: '5' },
    )
    eq((await sync({ whole: join(played, 'whole.json') })).n, 0)
    const run = { time: '0:02.516', frames: 148, date: at(4) }
    const best = { faster_by: 2, run, done: ['2b-r-02'], stuck: ['2b-r-01'] }
    ours = await all()
    eq(ours.get('2BG'), { state: 'faster_than_official', ...nothing, ...best })
    eq((await get<FilePage>('official/2bg.json')).ours, ours.get('2BG'))
    eq(await also('2b-r-02'), { ...nowhere, done: ['2BG'] })
    eq(await also('2b-r-01'), { ...nowhere, stuck: ['2BG'] })
    eq((await get<Index>('index.json')).chapters['2B'].faster_by, 4, 'nothing else changed')

    // What whole.json says itself counts more than the keys. A change is called after its file there, or after its
    // rooms and who found it. Something that it was tried with later, nobody knows yet.
    const say = async (used: string[], not: Record<string, string> = {}, gone: string[] = []) => {
      const 没用上 = [
        ...Object.entries(not).map(([处, 为什么]) => ({ 处, 为什么 })),
        ...gone.map((处) => ({ 处, 为什么: '后来的把这一间换成了别的走法', 换掉了: true })),
      ]
      const 稿子 = [{ ...list.稿子[0], 用上: used.map((处) => ({ 处 })), 没用上 }]
      writeFileSync(join(played, 'whole.json'), JSON.stringify({ ...list, 稿子 }))
      const next = await sync({ whole: join(played, 'whole.json') })
      const { with: got, not: left } = next.rows.others.find((o) => o.id === '2BG')!
      return { next, said: [got, left], notes: next.rows.notes.filter((x) => x.includes('又变了的')) }
    }
    const stuck = '接不上，和这份稿子后面的拍子对不上：全换上死在 r-02'
    const its = '这一间是这份稿子自己写的，走法和单章不一样'
    const hears = async (...a: Parameters<typeof say>) => (await say(...a)).said
    eq(await hears(['2B_r-01'], { '2B_r-02': '6HC：' + stuck }), [['2b-r-01'], ['2b-r-02']])
    eq(await hears([], { '2B_r-02': its }), [[], ['2b-r-01']], 'nothing is said about the other one')
    const later = await say(['2B_r-01', '2B_r-02_9f'])
    eq(later.said, [['2b-r-01', '2b-r-02'], []])
    eq(later.notes, ['整份实机以后又变了的，先照按键认，等下回重放：2B_r-02_9f'])
    // Also one that changes a room of which this file plays only a part, and so with other keys.
    await (await say(['2B_r-02'], { '5A_s-01': stuck, '2B_r-01': stuck })).next.go()
    eq((await all()).get('2BG')!.stuck, ['2b-r-01', '5a-s-01'])
    eq(await also('5a-s-01'), { ...nowhere, waiting: ['any', '5S'], stuck: ['2BG'] })
    // Measured room by room: what each saves in this file. That has to add up, or nothing is written at all.
    const measured = async (明细: object[], more: object = {}) => {
      const 稿子 = [{ ...list.稿子[0], 用上: [{ 处: '2B_r-01' }, { 处: '2B_r-02' }], 明细, ...more }]
      writeFileSync(join(played, 'whole.json'), JSON.stringify({ ...list, 稿子 }))
      return sync({ whole: join(played, 'whole.json') })
    }
    const here = (处: string | null, 帧: number, more = {}) => ({ 处, 房间: 'r-01', 帧, ...more })
    const way = { 说: '照官方 3A 的走法', 英: 'Same inputs as the official 3A' }
    const [before] = (await db.query('select rev from atelier_next.state')).rows
    await assert.rejects(
      measured([here('2B_r-01', 1), here('2B_r-02', 2)]),
      /2BG\.tas：明细加起来是 3 帧，整份快 2 帧/,
    )
    eq((await db.query('select rev from atelier_next.state')).rows, [before])
    const parts = [here('2B_r-01', 1), here('2B_r-02', 0), here(null, 1, way)]
    await (await measured(parts)).go()
    eq((await measured(parts)).n, 0)
    const shares = [
      { id: '2b-r-01', rooms: ['r-01'], frames: 1 },
      { id: '2b-r-02', rooms: ['r-01'], frames: 0 },
      { rooms: ['r-01'], frames: 1, say: way.说, say_en: way.英 },
    ]
    eq((await get<FilePage>('official/2bg.json')).shares, shares)
    const head = (await all()).get('2BG')!
    eq([head.faster_by, head.done, head.places], [2, ['2b-r-01', '2b-r-02'], 2])
    // The list does not have it any more, and its frame is still one of the two.
    const hide = (from: string, to: string) =>
      db.query('update atelier_next.entries set id=$2,brief=jsonb_set(brief,$3,to_jsonb($2::text)) where id=$1', [from, to, '{id}']) // prettier-ignore
    await hide('2b-r-01', '2b-gone')
    await db.query('update atelier_next.state set rev=rev+1')
    const [{ id, ...nameless }, ...others] = shares
    eq([(await get<FilePage>('official/2bg.json')).shares, id], [[nameless, ...others], '2b-r-01'])
    await hide('2b-gone', '2b-r-01')
    // The official one got faster since: then they add up to something else, and the page is like before.
    await db.query(`update atelier_next.official set now=jsonb_set(now,'{frames}','149') where chapter='2BG'`)
    await db.query('update atelier_next.state set rev=rev+1')
    const late = await get<FilePage>('official/2bg.json')
    eq([late.ours!.faster_by, late.shares, late.ours!.places], [1, undefined, undefined])
    await db.query(`update atelier_next.official set now=jsonb_set(now,'{frames}','150') where chapter='2BG'`)
    await db.query('update atelier_next.state set rev=rev+1')
    // Something newer took the place of one in every room: it is not in there, and nothing waits either.
    const past = await say(['2B_r-01'], {}, ['2B_r-02'])
    eq(past.said, [['2b-r-01'], []])
    await past.next.go()
    const is = (await all()).get('2BG')!
    eq([is.done, is.waiting, is.stuck], [['2b-r-01'], [], []])
    eq(await also('2b-r-02'), undefined)
    // Nor when the file has a way of its own there, or is slower with it, though the official keys are the same.
    for (const why of [its, '2B：只省章节计时。这份看文件计时，换上反而慢 20 帧']) {
      const other = await say(['2B_r-01'], { '2B_r-02': why })
      eq(other.said, [['2b-r-01'], []])
      await other.next.go()
      const { done, waiting, stuck } = (await all()).get('2BG')!
      eq([done, waiting, stuck], [['2b-r-01'], [], []], why)
      eq(await also('2b-r-02'), undefined)
    }
    writeFileSync(join(played, 'whole.json'), JSON.stringify(list))
    await (await sync({ whole: join(played, 'whole.json') })).go()
    eq((await all()).get('2BG'), ours.get('2BG'))
    // With the commit it was made from, what was played can be downloaded.
    const whole = { whole: join(played, 'whole.json') }
    const told = async (more: object) => {
      writeFileSync(whole.whole, JSON.stringify({ ...list, ...more }))
      return sync(whole)
    }
    const pack = async (id = '2bg') => (await get<FilePage>(`official/${id}.json`)).zip
    const stored = async () =>
      (await db.query("select sha,chapter from atelier_next.files where name like '%.zip'")).rows
    const lines = (n: number, gone: number) => `整份能下载的压缩包：新增 ${n} 份，拿掉旧的 ${gone} 份`
    eq([await pack(), await stored()], [undefined, []])
    const first = await told({ 官方提交: repo.head })
    eq([first.n, first.lines.includes(lines(1, 0))], [2, true])
    await first.go()
    eq((await told({ 官方提交: repo.head })).n, 0)
    const one = (await pack())!
    eq([one.name, one.files, one.commit, await pack('2bg')], ['2BG 148.zip', 3, repo.head, one])
    eq(await stored(), [{ sha: one.sha256, chapter: '2BG' }])
    const fetched = async (url: string) => {
      const res = await app.request(url.replace(/^https?:\/\/[^/]+/, ''))
      return { res, body: Buffer.from(await res.arrayBuffer()) }
    }
    const got = await fetched(one.url)
    eq([hash(got.body), got.body.length], [one.sha256, one.bytes])
    eq(got.res.headers.get('content-type'), 'application/zip')
    eq(got.res.headers.get('content-disposition'), 'attachment; filename="2BG 148.zip"')
    assert.match(got.res.headers.get('cache-control')!, /immutable/)
    // It is not one of the .tas files, for nobody who asks for those.
    const short = one.sha256.slice(0, 12)
    for (const no of [
      `files/${short}/x.zip`,
      `text/2bg/${short}.json`,
      'official/3ag.zip',
      'official/1a.zip',
    ])
      eq((await call(no)).status, 404, no)
    // Played again on another day: the time on the page is the new one, the .zip stays what it was.
    const day = await told({ 官方提交: repo.head, 放完: at(5) })
    eq([day.n, day.p.zips], [1, { add: [], change: [], gone: [] }])
    await day.go()
    eq([(await get<FilePage>('official/2bg.json')).ours!.run!.date, await pack()], [at(5), one])
    // Something in it is new: only that one is kept, and who has the old address gets it as well.
    writeFileSync(join(played, 'played/2B.tas'), change(two, [inA, inB, inC], 4) + '# more\n')
    const better = await told({ 官方提交: repo.head, 放完: at(5) })
    eq([better.n, better.lines.includes(lines(1, 1))], [3, true])
    await better.go()
    const newer = (await pack())!
    assert.notEqual(newer.sha256, one.sha256)
    eq(await stored(), [{ sha: newer.sha256, chapter: '2BG' }])
    const old = await fetched(one.url)
    eq(hash(old.body), newer.sha256)
    assert.doesNotMatch(old.res.headers.get('cache-control')!, /immutable/)

    // It stays when the list says nothing about it, or cannot be read. New changes do not wait for that.
    eq([(await sync()).n, (await sync({}, true)).p.zips.gone], [0, []])
    const broken = await told({ 官方提交: repo.head, 官方稿: 'gone' })
    eq([broken.n, broken.rows.notes.some((x) => /整份实机的结果先不动.*gone/.test(x))], [0, true])
    eq((await told({ 官方提交: 'f171915' })).n, 0, 'nor when the .zip cannot be made')
    eq((await call('official/2bg.zip')).status, 200)
    await (await told({ 官方提交: repo.head })).go()

    // The official version has caught up. Ours can still be put into that one.
    const official = (frames: number) =>
      db.query("update atelier_next.official set now=now||$1 where chapter='2BG'", [{ frames }])
    await official(148)
    await db.query('update atelier_next.state set rev=rev+1')
    eq((await all()).get('2BG'), {
      ...{ state: 'changes_waiting', ...nothing },
      ...{ waiting: ['2b-r-02'], stuck: ['2b-r-01'] },
    })
    eq([await pack(), (await call('official/2bg.zip')).status], [undefined, 404], 'it is not faster any more')
    // The chapter in it got faster, and the time in the file was not written anew: what it took counts.
    await official(156)
    await db.query('update atelier_next.state set rev=rev+1')
    const took = { time: '0:02.550', frames: 150 }
    eq((await all()).get('2BG'), { state: 'faster_than_official', ...nothing, ...best, official: took })
    // Then somebody writes it, and it is even less than that.
    await official(149)
    await db.query('update atelier_next.state set rev=rev+1')
    eq((await all()).get('2BG'), { state: 'faster_than_official', ...nothing, ...best, faster_by: 1 })
    await official(150)

    // A run that leaves a file in the middle of a room does not play all of that room, nor what comes after.
    const now = async (id: string) =>
      (await db.query('select now from atelier_next.official where chapter=$1', [id])).rows[0].now as Now
    eq((await now('5S')).labels, { end: 1 })
    const [run5, five5] = [await now('any'), await now('5A')]
    const put = (id: string, more: object) =>
      db.query('update atelier_next.official set now=now||$2 where chapter=$1', [id, more])
    await put('any', { parts: [['5A.tas', 'Start', 'Exit']] })
    const room = five5.rooms.findIndex(([r]) => r === 's-01')
    for (const [exit, plays] of [
      [room, false],
      [room + 1, true],
    ] as const) {
      await put('5A', { labels: { start: 0, exit } })
      await db.query('update atelier_next.state set rev=rev+1')
      eq((await all()).get('any')!.waiting, plays ? ['5a-s-01'] : [])
    }
    await put('any', { parts: run5.parts })
    await db.query("update atelier_next.official set now=$1 where chapter='5A'", [five5])
    await db.query('update atelier_next.state set rev=rev+1')
  })
  await t.test('official files are fetched only for commits in the history', async () => {
    repo.asked.length = 0
    eq((await call(`text/2b/${'0'.repeat(40)}.json`)).status, 404)
    eq((await call('text/2b/000000000000.json')).status, 404)
    eq(repo.asked, [], 'an unknown address does not reach GitHub')
    const h = await get<HistoryPage>('history/1a.json')
    eq([h.history.v.length, h.entries, h.commands.includes('read')], [2, [], true])
    const res = await call(`text/1a/${h.history.v[0][3]}.json`)
    assert.match(res.headers.get('cache-control')!, /immutable/)
    repo.down = true
    const failed = await call(`text/1a/${h.history.v[1][3]}.json`)
    eq([failed.status, failed.headers.get('cache-control')], [502, 'private, no-store'])
    repo.down = false
  })
  await t.test('answers with the right revision may be kept, others may not', async () => {
    const { rev } = await get<Index>('index.json?quick=1')
    const kept = async (path: string) => (await call(path)).headers.get('cache-control')
    eq(await kept('2b-r-01.json?rev=' + rev), 'public, max-age=300, s-maxage=86400, stale-if-error=86400')
    eq(await kept('2b-r-01.json?rev=' + (rev - 1)), 'no-store')
  })

  /* ---------- the official repository moves on ---------- */
  const late = (minutes: number) =>
    db.query("update atelier_next.state set checked=now()-$1*interval '1 minute',tried=null", [minutes])
  await t.test('it is looked at once an hour at most', async () => {
    await late(59)
    repo.asked.length = 0
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 0])
    await late(61)
    const { rev } = await get<Index>('index.json?quick=1')
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 1], 'nothing new: one question')
    eq((await get<Index>('index.json?quick=1')).rev, rev)
    eq([await checkOfficial(db, repo.fetch), repo.asked.length], [false, 1])
    await late(61)
    await Promise.all([checkOfficial(db, repo.fetch), checkOfficial(db, repo.fetch)])
    eq(repo.asked.length, 2, 'two visitors at once: one look')
    eq([await checkOfficial(db, repo.fetch, true), repo.asked.length], [false, 3], 'unless it has to be now')
  })
  await t.test('an update of the same room marks the change', async () => {
    // Somebody else saves two frames in r-02 of 2B, by other means, and one in r-01 of 1A.
    const theirs = change(two, [[b, ['1,L', ...shorter(b, 3)]]], 2)
    repo.commit('-2f 2B.tas (0:01.000) from Cy', { '2B.tas': theirs }, at(5), 'Tracker')
    await late(61)
    repo.asked.length = 0
    const index = await get<Index>('index.json')
    eq(
      repo.asked.length,
      4,
      'what is the newest commit, what came since, the file it changed, and who reads that',
    )
    const mark = (id: string) => index.entries.find((e) => e.id === id)!.official
    const own = mark('2b-r-02')
    assert.ok(own.state === 'already_has_it')
    eq([own.same_inputs, own.same_find, own.by, own.date, own.frames], [false, false, 'Cy', at(5), 2])
    eq(mark('2b-r-01').state, 'unchanged')
    const b2 = index.chapters['2B']
    eq([b2.fastest.from, b2.behind, b2.faster_by], ['atelier', true, 2])
    const page = await get<ChapterPage>('chapters/2b.json')
    eq(
      page.updates.map((u) => [u.who, u.d, u.rooms]),
      [['Cy', -2, ['r-02']]],
    )
    eq(page.rooms_without_route, null, 'the new version has no route yet')
    const e = await get<Page>('2b-r-02.json')
    eq([e.changes![0].fits_official_now, e.base.current], [false, false])
    eq(
      e.compare[0].versions.map((v) => [v.id, !!v.route]),
      [
        ['official', false],
        ['base', true],
        ['new', true],
      ],
    )
    // r-03 did not change, but its lines moved down by one.
    const moved = (await get<Page>('2b-r-03.json')).changes![0]
    eq([moved.fits_official_now, split(theirs)[moved.from - 1].trim()], [true, c])
  })
  await t.test('the official version catches up', async () => {
    const now = repo.at(repo.head, '2B.tas')!
    const line = split(now)[2].trim()
    repo.commit('-2f 2B.tas from Di', { '2B.tas': change(now, [[line, shorter(line, 2)]], 2) }, at(6))
    await late(61)
    const b2 = (await get<Index>('index.json')).chapters['2B']
    eq(
      [b2.fastest.from, b2.fastest.by, b2.fastest.game_check, b2.faster_by],
      ['official', 'Di', 'unknown', 0],
    )
    eq([b2.overtaken.length, b2.state], [1, 'nothing_yet'])
  })
  await t.test('one chapter that cannot be read does not hold up the others', async () => {
    const save = (chapter: string) => {
      const text = repo.at(repo.head, chapter + '.tas')!
      const line = split(text)[2].trim()
      return { [chapter + '.tas']: change(text, [[line, shorter(line, 1)]], 1) }
    }
    const was = (await get<Index>('index.json?quick=1')).chapters
    const sha = repo.commit('-1f both', { ...save('4A'), ...save('4C') }, at(7), 'Eve')
    repo.broken = '4A.tas'
    repo.hidden = [sha]
    await late(61)
    const { chapters: now, official_commit } = await get<Index>('index.json')
    eq(
      [now['4A'].official.frames, now['4C'].official.frames].map(
        (n, i) => n - was[['4A', '4C'][i]].official.frames,
      ),
      [0, -1],
    )
    eq(
      [now['4C'].fastest.by, official_commit === sha],
      ['', false],
      'right today, even if no commit explains it',
    )
    repo.broken = ''
    repo.hidden = []
    await db.query('update atelier_next.state set tried=null')
    const { chapters: later } = await get<Index>('index.json')
    eq([later['4A'].official.by, later['4A'].official.frames - was['4A'].official.frames], ['Eve', -1])
  })
  await t.test('GitHub does not answer', async () => {
    repo.down = true
    await late(25 * 60)
    const index = await get<Index>('index.json')
    eq([index.maybe_outdated, index.count], [true, 5])
    const { error } = (await db.query('select error from atelier_next.state')).rows[0]
    eq(error, 'fetch failed')
    repo.down = false
    eq((await get<Index>('index.json')).maybe_outdated, true, 'not asked again within five minutes')
    await db.query('update atelier_next.state set tried=null')
    eq((await get<Index>('index.json')).maybe_outdated, false)
  })
  await t.test('a page asks for a look with a request of its own', async () => {
    await late(61)
    const no = await call('check', { method: 'POST', headers: { origin: 'https://elsewhere.example' } })
    eq(no.status, 403, 'not from another site')
    const res = await call('check', { method: 'POST', headers: { origin } })
    const answer = (await res.json()) as { changed: boolean; checked: string }
    eq(answer.changed, false)
    assert.ok(Date.now() - Date.parse(answer.checked) < 60e3)
  })

  await t.test('the files of the other kinds, and what a whole run is put together from', async () => {
    const { files } = await get<FileList>('official.json')
    const short = (id: string) => files.find((f) => f.id === id)!
    eq(
      files.filter((f) => f.kind !== 'side').map((f) => [f.id, f.kind, f.name, f.chapter, f.trip, f.frames]),
      [
        ['9NMG', 'nmg', '9NMG', '9', undefined, short('9NMG').frames],
        ['1D', 'dashless', '1D', '1A', undefined, short('1D').frames],
        ['1SH1', 'collect', '1SH1', '1A', '2/3', null],
        ['3HC', 'collect', '3HC', '3A', undefined, 300],
        ['5S', 'collect', '5S', '5A', undefined, null],
        ['2BG', 'golden', '2BG', '2B', undefined, 150],
        ['3AG', 'golden', '3AG', '3A', undefined, 200],
        ['any', 'full', 'Any%', undefined, undefined, 900],
        ['prologue', 'other', 'Prologue', undefined, undefined, short('prologue').frames],
      ],
    )
    eq(files.length, CHAPTERS.length + 9)
    eq([short('1SH1').time, short('1SH1').timing, short('1SH1').date], [null, null, null])
    eq([short('3HC').name_zh, short('3HC').by, short('3HC').date], ['3A 心＋磁带', 'Founder', at(1)])
    assert.match(short('any').url, /\/blob\/HEAD\/0%20-%20Any%25\.tas$/)
    assert.match(short('3AG').history, /\/commits\/HEAD\/202\/3AG\.tas$/)
    eq(short('2B').frames, (await get<Index>('index.json?quick=1')).chapters['2B'].official.frames)

    const run = await get<FilePage>('official/any.json')
    eq(run.parts, [
      { id: 'prologue' },
      { id: '3HC', to: 'h-01' },
      { id: '3A', from: 'r-03' },
      { id: '5A' }, // to the map and back: still one piece
      { id: '3AG' },
    ])
    const golden = await get<FilePage>('official/3ag.json')
    eq([golden.reads, golden.parts, golden.steps.length], [['3A'], undefined, 1])
    for (const no of ['official/4hc.json', 'official/1sh1x.json', 'official/ANY.json'])
      eq((await call(no)).status, 404, no)
  })
  await t.test('they follow what they read, and a whole run says who made it faster', async () => {
    const bot = 'celestetas-improvements-tracker[bot]'
    const text = (path: string) => repo.at(repo.head, path)!
    const less = (path: string, n: number) => ({ [path]: change(text(path), [], n) })
    /** Somebody saves some frames in the last room of 3A, and a program writes the times down anew. */
    const save = (n: number, who: string, day: string, whole: number) => {
      const line = split(text('3A.tas')).at(-4)!.trim()
      const title = `-${n}f 3A.tas (0:01.000) from ${who}, who found it after a very long evening`
      repo.commit(
        title,
        { '3A.tas': change(text('3A.tas'), [[line, shorter(line, n)]], n) },
        day + 'T10:00:00Z',
      )
      const times = { ...less('202/3AG.tas', n), ...less('0 - Any%.tas', whole) }
      repo.commit('Updated 2 fullgame files', times, day + 'T11:30:00Z', bot)
    }
    const look = async () => {
      await late(61)
      repo.asked.length = 0
      eq(await checkOfficial(db, repo.fetch), true)
      return repo.asked.slice(2).map((url) => decodeURIComponent(url.split('/').slice(6).join('/')))
    }
    // Everything the golden run reads got two frames faster, and so did the whole run: once for each.
    save(2, 'Zoë_2', '2030-02-01', 4)
    eq(
      (await look()).sort(),
      ['0 - Any%.tas', '202/3AG.tas', '202/3AG.tas', '3A.tas', '3A.tas', '3HC.tas'],
      'what changed at both commits, and once what did not',
    )
    const who = 'Zoë_2, who found it after a very long evening'
    const golden = await get<FilePage>('official/3ag.json')
    eq([golden.frames, golden.change, golden.by, golden.date], [198, -2, who, '2030-02-01T11:30:00Z'])
    const run = await get<FilePage>('official/any.json')
    eq([run.frames, run.change, run.by, run.through], [896, -4, who, ['3A', '3AG']])
    // The run has the room only once, and next to nothing explains the last one.
    save(1, 'Yan', '2030-02-02', 1)
    save(1, 'Xu', '2030-02-03', 7)
    await look()
    const { steps } = await get<FilePage>('official/any.json')
    eq(
      steps.map((s) => [s.frames, s.change, s.by.split(',')[0], s.through]),
      [
        [900, 0, 'Founder', undefined],
        [896, -4, 'Zoë_2', ['3A', '3AG']],
        [895, -1, 'Yan', ['3A', '3AG']],
        [888, -7, '', undefined],
      ],
    )
    eq((await get<Index>('index.json?quick=1')).chapters['3A'].official.by.split(',')[0], 'Xu')
  })
  await t.test('what the official version did since the first batch', async () => {
    const theirs = async () => {
      const { batches, official } = await get<Updates>('updates.json')
      assert.ok(official.every((b) => b.at > batches.at(-1)!.at))
      return official.map((b) => [
        b.at.slice(0, 10),
        b.by.split(',')[0],
        b.files.map((f) => [f.name, f.now.frames - f.was.frames, ...f.rooms].join(' ')),
      ])
    }
    const all = await theirs()
    // Files that read 3A are other ones too then, but nobody touched them. Their times come with the program.
    eq(all.slice(0, 6), [
      ['2030-02-03', '', ['3AG -1', 'Any% -7']],
      ['2030-02-03', 'Xu', ['3A -1 r-03']],
      ['2030-02-02', '', ['3AG -1', 'Any% -1']],
      ['2030-02-02', 'Yan', ['3A -1 r-03']],
      ['2030-02-01', '', ['3AG -2', 'Any% -4']],
      ['2030-02-01', 'Zoë_2', ['3A -2 r-03']],
    ])
    eq(all.at(-1), ['2030-01-02', 'Ada & Bo', ['1A -11 r-02']])
    // The same time with other keys is told, words beside the keys are not.
    const four = repo.at(repo.head, '4C.tas')!
    const line = split(four)[3].trim()
    const other = change(four, [[line, ['1,D', ...shorter(line, 1)]]], 0)
    repo.commit('Words', { '4C.tas': '# Hello\n' + four }, '2030-02-04T10:00:00Z', 'Yan')
    repo.commit('-0f 4C.tas from Yan', { '4C.tas': '# Hello\n' + other }, '2030-02-05T10:00:00Z', 'Bot')
    // Two that must look now, at the same moment, do not write it down twice. One can be done before the other.
    const { rev } = await get<Index>('index.json?quick=1')
    const looks = await Promise.all([1, 2].map(() => checkOfficial(db, repo.fetch, true)))
    assert.ok(looks.includes(true))
    eq((await get<Index>('index.json?quick=1')).rev, rev + 1)
    const [first, ...rest] = await theirs()
    eq([first, rest], [['2030-02-05', 'Yan', ['4C 0 r-01']], all])
  })

  /* ---------- the list moves on ---------- */
  // It was made against the version before the last two updates.
  const older = { ...repo, head: repo.commits[1].sha, at: repo.at, log: repo.log, textAt: repo.textAt }
  await t.test('a lead that came true names the change that did it', async () => {
    const [lead] = extra.leads
    const came = await sync({ leads: [{ ...lead, done_by: '2b-r-01' }] })
    assert.match(came.lines.join('\n'), /~ 3a-r-02-lead：已做成/)
    const { batches } = await get<Updates>('updates.json')
    await came.go()
    const { entries, chapters } = await get<Index>('index.json')
    eq([entries.find((e) => e.id === lead.id)!.done_by, chapters['3A'].state], ['2b-r-01', 'nothing_yet'])
    eq((await get<Page>(lead.id + '.json')).done_by, '2b-r-01')
    const [news, ...rest] = (await get<Updates>('updates.json')).batches
    eq([news.add, news.change.map((e) => [e.id, e.status]), rest], [[], [[lead.id, 'lead']], batches])
    await (await sync()).go()
    eq((await get<Index>('index.json')).chapters['3A'].state, 'leads_only')
  })
  await t.test('leads in a file of their own: new ones, changed ones, and none goes by itself', async () => {
    const file = join(dir, 'leads.json')
    const [lead] = extra.leads
    const put = (list: unknown) => writeFileSync(file, typeof list === 'string' ? list : JSON.stringify(list))
    const own = (more = false) => sync({ leadsIn: file }, more)
    const uploaded = async () =>
      Object.fromEntries((await get<Index>('index.json')).entries.map((e) => [e.id, e.uploaded]))
    // Everything that was in extra.json, in the same words, with the commit only as long as people write it.
    put([{ ...lead, at: lead.at.slice(0, 7), date: '2030-01-01', done_by: null }])
    eq((await own()).n, 0)
    const was = await uploaded()

    // Times on the site are full seconds.
    await db.query("update atelier_next.syncs set time=time-interval '1 minute'")
    await db.query('update atelier_next.state set rev=rev+1')
    const before = await uploaded()
    eq(before[lead.id] < was[lead.id], true)
    const other = { ...lead, id: '4a-r-01-lead', chapter: '4A', rooms: ['r-01'], how: '后面照搬官方版' }
    const closer = { ...lead, gap: '高度差 0.26 像素', gap_size: 0.26 }
    put([closer, other])
    const next = await own(true)
    eq([next.p.entries.add, next.p.entries.change, next.p.entries.gone], [[other.id], [lead.id], []])
    assert.match(next.lines.join('\n'), /^优化点：新增 1，改 1，删掉 0\n  其中线索：新增 1 条，改 1 条\n/)
    assert.match(next.lines.join('\n'), /~ 3a-r-02-lead：还差多少\n/)
    await next.go()
    eq((await own(true)).n, 0)
    const [news] = (await get<Updates>('updates.json')).batches
    eq([news.add, news.change].map((l) => l.map((e) => [e.id, e.status])), [[[other.id, 'lead']], [[lead.id, 'lead']]]) // prettier-ignore
    eq((await get<Page>(other.id + '.json')).how, '后面接续官方版', 'in the words of the site')
    // A changed one has the time of the change. What did not change keeps its own.
    const { [lead.id]: again, [other.id]: first, ...rest } = await uploaded()
    eq([again, first, again > before[lead.id]], [news.at, news.at, true])
    const { [lead.id]: _, ...same } = before
    eq(rest, same)

    // The commit can be one that changed other files. Then it is the version there was at that time.
    const changed = repo.commits.filter((c) => '4A.tas' in c.files).map((c) => c.sha)
    const next4 = repo.commits.findIndex((c) => c.sha === changed[1])
    const before4 = repo.commits[next4 - 1].sha
    eq([changed[0], changed.includes(before4)], [lead.at, false])
    put([closer, { ...other, at: before4 }])
    eq((await own(true)).n, 0)
    put([closer, { ...other, at: repo.commits[next4 + 1].sha }])
    const { rows } = await own(true)
    eq(rows.entries.find((e) => e.id === other.id)!.base.commit, changed[1])

    // One that is not right stays as it is on the site, and nothing else waits for it.
    const third = { ...lead, id: '3a-r-01-lead', rooms: ['r-01'] }
    const wrong: [string, unknown, RegExp, string[]][] = [
      ['cut off', '[{"id": "3a-r-0', /^没放上去的线索：leads\.json 读不了，/, []],
      ['no list', { leads: [] }, /^没放上去的线索：leads\.json 要写成一个列表$/, []],
      [
        'a room',
        [closer, { ...other, rooms: ['r-01', 'r-09'] }, third],
        /4a-r-01-lead：官方文件里找不到 r-09$/,
        [third.id],
      ],
      [
        'a commit',
        [closer, { ...other, at: '1234567' }],
        /4a-r-01-lead：.*没有提交 1234567，4A 最新的一版是 [0-9a-f]{7}$/,
        [],
      ],
      ['came true', [closer, { ...other, done_by: '2b-r-09' }], /4a-r-01-lead：写着已经做成，见 2b-r-09/, []],
      ['a field', [closer, { ...other, how: 5 }], /第 2 条 4a-r-01-lead：how 要写成文字$/, []],
      ['no id', [closer, { ...other, id: undefined }], /第 2 条：id 没有写$/, []],
      [
        'a new one',
        [closer, other, { ...third, frames: '1' }],
        /第 3 条 3a-r-01-lead：frames 要写成整数$/,
        [],
      ],
      ['twice', [closer, other, { ...lead, frames: 9 }], /第 3 条 3a-r-02-lead：前面已经有一条同名的$/, []],
    ]
    for (const [what, list, why, add] of wrong) {
      put(list)
      const some = await own(true)
      some.keep()
      eq([some.p.entries, some.n], [{ add, change: [], gone: [] }, add.length], what)
      eq(
        some.rows.notes.filter((n) => n.startsWith('没放上去')).map((n) => why.test(n)),
        [true],
        what,
      )
    }
    // Fewer than there were: nobody takes them off without having looked.
    put([closer])
    const fewer = await own(true)
    eq(fewer.p.entries.gone, [other.id])
    assert.throws(fewer.keep, /^Error: leads\.json 里少了 1 条线索：4a-r-01-lead。线索不自动删/)
    await (await sync({}, true)).go()
    await (await sync({ leads: [lead] }, true)).go()
    eq((await sync()).n, 0)
  })
  await t.test('one more change: only that is written, and nothing goes by itself', async () => {
    const line = split(two)[3].trim()
    const more: [string, string[]] = [line, shorter(line, 1)]
    mine[0].text = change(two, [inA, inB, inC, more], 5)
    mine[0].changes.push({
      room: 'r-01',
      frames: 1,
      single: 'single/2B_r-01_2_1f.tas',
      text: change(two, [more], 1),
    })
    words.splice(2, 0, '-1f [r-01]: 又早 1 帧')
    await folder(dir, older as typeof repo, mine, words, ['2B', '5A'])
    const next = await sync()
    eq([next.p.entries.add, next.p.entries.gone], [['2b-r-01-2'], []])
    assert.ok(next.lines.some((l) => /~ 2B：收录版 .+ -> 收录版 /.test(l)))
    await next.go()
    eq((await get<Page>('2b-r-01.json')).compare[0].others, ['2b-r-01-2'])
    const fewer = await sync({ leads: [] })
    eq([fewer.p.entries.gone, fewer.n], [['3a-r-02-lead'], 0], 'kept unless asked')
    await (await sync({ leads: [] }, true)).go()
    eq((await call('3a-r-02-lead.json')).status, 404)
    eq((await sync({ leads: [] })).n, 0)
  })
  await t.test('other keys for the same frames: the same place at the same address', async () => {
    const was = await get<Page>('2b-r-02.json')
    const tidy: [string, string[]] = [b, ['1,D', ...shorter(b, 3)]]
    const last: [string, string[]] = [split(two)[3].trim(), shorter(split(two)[3].trim(), 1)]
    mine[0].text = change(two, [inA, tidy, inC, last], 5)
    mine[0].changes[1].text = change(two, [tidy], 2)
    await folder(dir, older as typeof repo, mine, words, ['2B', '5A'])
    const next = await sync({ leads: [] }, true)
    eq([next.p.entries.add, next.p.entries.change, next.p.entries.gone], [[], ['2b-r-02'], []])
    assert.match(next.lines.join('\n'), /~ 2b-r-02：.*按键原来 1 行，现在 2 行/)
    await next.go()
    const is = await get<Page>('2b-r-02.json')
    eq([is.changes![0].new, is.uploaded, is.frames], [tidy[1], was.uploaded, was.frames])
    const [{ at, ...news }, removed, first] = (await get<Updates>('updates.json')).batches
    eq([news.add, news.gone, news.files], [[], [], []], 'as fast as before')
    eq(
      news.change.map((e) => [e.id, e.was, e.frames]),
      [['2b-r-02', 2, 2]],
    )
    eq((await get<Index>('index.json')).chapters['2B'].fastest.date, at, 'a new file, though')
    eq(
      [removed, first].map((x) => [...x.gone, ...x.add].map((e) => e.id)),
      [['3a-r-02-lead'], ['2b-r-01-2']],
    )
    eq(
      first.files.map((f) => f.was.frames - f.now.frames),
      [1],
    )
    eq((await sync({ leads: [] }, true)).n, 0)
  })
  await t.test('the same keys cut into other lines are no news', async () => {
    const { batches } = await get<Updates>('updates.json')
    const stored = (await get<Page>('2b-r-02.json')).changes![0].new
    const cut: [string, string[]] = [b, ['1,D', `1,${keys(b)}`, ...shorter(b, 4)]]
    const last: [string, string[]] = [split(two)[3].trim(), shorter(split(two)[3].trim(), 1)]
    mine[0].text = change(two, [inA, cut, inC, last], 5)
    mine[0].changes[1].text = change(two, [cut], 2)
    await folder(dir, older as typeof repo, mine, words, ['2B', '5A'])
    const next = await sync({ leads: [] }, true)
    assert.match(next.lines.join('\n'), /~ 2b-r-02：下载的文件\n/)
    await next.go()
    eq((await get<Updates>('updates.json')).batches, batches)
    eq((await get<Page>('2b-r-02.json')).changes![0].new, stored)
    eq((await sync({ leads: [] }, true)).n, 0)
  })
  await t.test('ours as it was before, room by room', async () => {
    const list = join(dir, 'routes/index_上一版.json')
    mkdirSync(join(dir, '以前'), { recursive: true })
    const made = older.head.slice(0, 7)
    const was = (name: string, text: string, 上线: string, 换下: string, 改自 = made) => {
      writeFileSync(join(dir, '以前', name), text)
      return drawn(
        dir,
        name.slice(0, 2),
        text,
        {},
        { 版本: '以前的收录版', 文件: '以前\\' + name, 改自, 上线, 换下 },
      )
    }
    const put = (...rows: object[]) => writeFileSync(list, JSON.stringify(rows))
    const other = (line: string): [string, string[]] => [line, ['1,L', ...shorter(line, 2)]]
    // The last one has r-02 as it is now, in other lines. The two before it have a way of their own there.
    const tidy: [string, string[]] = [b, ['1,D', ...shorter(b, 3)]]
    const third = was('2B_3.tas', change(two, [inA, tidy, inC], 4), '2030-01-04 16:34', '2030-01-04 18:00')
    const second = was(
      '2B_2.tas',
      change(two, [other(a), other(b), inC], 3),
      '2030-01-04',
      '2030-01-04 16:34',
    )
    // They come in the order in which they were put on, even if one was still seen for a while after that.
    const first = was('2B_1.tas', change(two, [other(b)], 1), '2030-01-03 09:00', '2030-01-04 20:00')
    // Nobody can look at a room that is the same as the official one now.
    const [plainRoom] = split(mine[1].text).slice(1)
    const five = change(mine[1].text, [other(plainRoom.trim())], 1)
    const useless = was('5A_1.tas', five, '2030-01-04 16:34', '2030-01-04 18:00')
    const same = await get<Page>('2b-r-03.json')
    const { batches } = await get<Updates>('updates.json')

    put(first, third, useless, second)
    const next = await sync({ leads: [] }, true)
    eq(
      next.rows.notes.filter((x) => /没放上去|读不了/.test(x)),
      [],
    )
    eq([next.p.tracks.add.length, next.p.files.add.length, next.p.entries.change], [2, 2, []])
    assert.match(next.lines.join('\n'), /~ 2B：.*改了以前的收录版\n/)
    await next.go()
    eq((await sync({ leads: [] }, true)).n, 0)
    eq((await get<Updates>('updates.json')).batches, batches, 'no news')

    const prev = async (id: string) => {
      const [{ versions }] = (await get<Page>(id + '.json')).compare
      return { ids: versions.map((v) => v.id).slice(0, 4), way: versions.find((v) => v.id === 'prev') }
    }
    const [one, two2] = [await prev('2b-r-01'), await prev('2b-r-02')]
    eq([one.ids, two2.ids], Array(2).fill(['official', 'base', 'new', 'prev']))
    eq([one.way!.name, one.way!.source, one.way!.date], ['上一版', 'atelier', '2030-01-04T21:34:00Z'])
    eq(two2.way!.date, '2030-01-04', 'nobody knows the hour')
    eq(
      [one.way, two2.way].map((v) => v!.text),
      [third, second].map((x) => x.sha256.slice(0, 12)),
    )
    for (const [{ way }, room, keys] of [
      [one, 'r-01', inA[1]],
      [two2, 'r-02', other(b)[1]],
    ] as const) {
      const text = await get<TextPage>(`text/2b/${way!.text}.json`)
      const lines = flat(text.lines, text.reads, text.path)
      const from = lines.findIndex(([l]) => l === '#lvl_' + room) + 1
      eq(
        lines.slice(from, from + keys.length).map(([l]) => l.trim()),
        keys,
      )
      eq((await get<Piece>(`routes/${way!.route}.json`)).timer > 0, true)
      // Of each file only the rooms are kept that somebody can look at.
      const { d } = (await db.query('select d from atelier_next.tracks where sha=$1', [way!.text])).rows[0]
      eq([Object.keys(d.labels), d.rooms], [[room], [room]])
    }
    eq(await get<Page>('2b-r-03.json'), same, 'always played like this')

    // The one before was the official version of that day: that one is on the list under its own name.
    const plain = was('2B_4.tas', change(two, [inA, inC], 2), '2030-01-04 18:00', '2030-01-04 19:00')
    put(first, third, second, plain)
    await (await sync({ leads: [] }, true)).go()
    eq((await prev('2b-r-02')).way, undefined)
    eq((await prev('2b-r-01')).way!.date, '2030-01-04T23:00:00Z')

    // What is wrong with one of them is told, and holds up nothing. No list, or none that can be read: none.
    const notes: string[] = []
    const told = async (...rows: object[]) => {
      put(...rows)
      const { rows: found } = await sync({ leads: [] }, true)
      notes.push(...found.notes.filter((x) => /没放上去|读不了/.test(x)))
      return found.chapters.find((c) => c.id === '2B')!.older?.length ?? 0
    }
    eq(await told({ ...third, 上线: '昨天' }, second), 1)
    eq(await told({ ...third, sha256: 'f'.repeat(64) }, second), 1)
    eq(await told({ ...third, 改自: 'abcdef0' }, second), 1)
    eq(await told({ ...third, 总计时: 1 }), 1, 'its keys can still be compared')
    const route = join(dir, 'routes', third.路线)
    const kept = readFileSync(route, 'utf8')
    writeFileSync(route, kept.replace('celeste-route/2', 'celeste-route/1'))
    eq(await told(third), 1)
    writeFileSync(route, kept)
    writeFileSync(list, '[{')
    const { rows } = await sync({ leads: [] }, true)
    notes.push(...rows.notes.filter((x) => /没放上去|读不了/.test(x)))
    eq(rows.chapters.find((c) => c.id === '2B')!.older, undefined)
    for (const [i, what] of [
      /^没放上去的上一版：以前\\2B_3\.tas：上线要写成/,
      /^没放上去的上一版：以前\\2B_3\.tas：SHA-256 对不上/,
      /^没放上去的上一版：.*abcdef0/,
      /^没放上去的路线：.*计时和 \.tas 对不上/,
      /^没放上去的路线：.*格式是 celeste-route\/1，要用现在的工具重导/,
      /^routes\/index_上一版\.json 读不了，先当没有：/,
    ].entries())
      assert.match(notes[i], what)
    eq(notes.length, 6)

    // Whoever goes on with one of them is told from its rooms, and with one that nothing above is taken from too.
    put(first, third, second, plain)
    const names = (rows: Awaited<ReturnType<typeof sync>>['rows']) =>
      rows.chapters
        .find((c) => c.id === '2B')!
        .older!.map((f) => [f.name, f.rooms.length > 0, f.keys!.length])
    const drawnFrom = names((await sync({ leads: [] }, true)).rows)
    eq(drawnFrom, [['2B_4.tas', true, 3]])
    const aside = (n: number, sum?: string) => {
      const text = change(two, [[a, [`# ${n}`, '1,D', ...shorter(a, 3)]]], 2)
      const name = `2B_${sum ?? hash(text).slice(0, 12)}.tas`
      writeFileSync(join(dir, '以前', name), text)
      utimesSync(join(dir, '以前', name), 1e9 + n, 1e9 + n)
      return name
    }
    const more = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => aside(n))
    const many = await sync({ leads: [] }, true)
    // Not all of them: the newest.
    eq(names(many.rows), [
      ...drawnFrom,
      ...more
        .slice(2)
        .reverse()
        .map((name) => [name, false, 3]),
    ])
    eq(many.p.tracks.add, [])
    await many.go()
    eq((await get<Updates>('updates.json')).batches, batches)
    const { collected } = await get<HistoryPage>('history/2b.json')
    eq(
      collected.map((f) => f.rooms.length),
      Array(9).fill(3),
    )
    eq((await sync({ leads: [] }, true)).n, 0)
    const wrong = aside(10, '0'.repeat(12))
    const { rows: rest } = await sync({ leads: [] }, true)
    assert.ok(rest.notes.includes(`没放上去的旧收录版：${wrong}：SHA-256 对不上`), rest.notes.join('\n'))
    eq(names(rest).length, 8)
    for (const name of [...more, wrong]) rmSync(join(dir, '以前', name))

    rmSync(list)
    const last = await sync({ leads: [] }, true)
    eq([last.p.tracks.gone.length > 0, last.p.files.gone.length > 0], [true, true])
    await last.go()
    eq((await prev('2b-r-01')).way, undefined)
    eq((await call(`text/2b/${one.way!.text}.json`)).status, 404)
    eq((await sync({ leads: [] }, true)).n, 0)
  })
  await t.test('files of other kinds have changes of their own', async () => {
    const lists = [join(dir, '别的种类.json'), join(dir, 'routes/index_别的种类.json')]
    const put = (rows: object[], routes: object[] = []) =>
      [{ 稿子: rows }, routes].forEach((x, i) => writeFileSync(lists[i], JSON.stringify(x)))
    const d = ownChange(dir, repo, '1D', 'd-01', { 用谁的房间图: '1A' })
    const p = ownChange(dir, repo, 'prologue', 'p-01')
    const official = drawn(
      dir,
      '1D',
      d.was,
      {},
      { 提交: repo.log('1D.tas')[0].sha.slice(0, 7), 房间图: '1A' },
    )
    const ours = drawn(dir, '1D', d.text, {}, { 版本: '我们的', 房间图: '1A' })
    const was = await get<Index>('index.json')
    eq(was.other_kinds, [])

    put([d.row, p.row], [official, ours])
    const next = await sync({ leads: [] }, true)
    eq([next.p.entries.add, next.p.chapters.add, next.p.tracks.add.length], [['1d-d-01', 'prologue-p-01'], [], 2]) // prettier-ignore
    await next.go()
    eq((await sync({ leads: [] }, true)).n, 0)

    // The chapters are what they were, and so is every number about them.
    const is = await get<Index>('index.json')
    const same = ({ rev: _, other_kinds: __, ...x }: Index) => ({ ...x, official_checked: '' })
    eq(same(is), same(was))
    eq(
      is.other_kinds.map((e) => [e.id, e.chapter, e.status, e.frames, e.how, e.by, e.official.state]),
      [
        ['1d-d-01', '1D', 'verified', 1, '早 1 帧起跳。后面接续官方版。', ['Player B'], 'unchanged'],
        [
          'prologue-p-01',
          'prologue',
          'verified',
          1,
          '早 1 帧起跳。后面接续官方版。',
          ['Player B'],
          'unchanged',
        ],
      ],
    )
    const [batch] = (await get<Updates>('updates.json')).batches
    eq([batch.add.map((e) => e.id), batch.files.map((f) => f.chapter)], [['1d-d-01', 'prologue-p-01'], ['1D', 'prologue']]) // prettier-ignore

    // Its own page has it, with the whole file, and so has a run that plays it.
    const file = await get<FilePage>('official/1d.json')
    const frames = file.frames! - 1
    eq([file.ours!.state, file.ours!.faster_by, file.ours!.done], ['faster_than_official', 1, ['1d-d-01']])
    eq([file.ours!.run!.frames, file.ours!.run!.date], [frames, batch.at])
    eq([file.file!.name, file.file!.needs], ['1D.tas', []])
    eq(await (await app.request(new URL(file.file!.url).pathname)).text(), d.text)
    eq((await get<FilePage>('official/any.json')).ours!.waiting.includes('prologue-p-01'), true)
    eq((await get<FilePage>('official/3hc.json')).file, undefined)

    const page = await get<Page>('1d-d-01.json')
    eq(page.also_in, undefined, 'it does not say that it is in its own file')
    eq((await get<Page>('prologue-p-01.json')).also_in!.waiting[0], 'any')
    const [change1] = page.changes!
    eq([change1.file, change1.old, change1.new], ['1D.tas', [d.line], d.lines])
    eq([page.download!.name, page.download!.replayed, page.alone], ['1D.tas', 'game', true])
    const [place] = page.compare
    eq(
      place.versions.map((v) => [v.id, !!v.route]),
      [
        ['official', true],
        ['new', true],
      ],
    )
    eq((await get<RoomMap>(`maps/${place.map}.json`)).ents.length, 2, 'drawn in the rooms of the chapter')
    for (const v of place.versions) {
      const text = await get<TextPage>(`text/1d/${v.text}.json`)
      eq(text.lines.join('\n'), v.id === 'new' ? d.text : d.was)
    }
    const other = await get<Page>('prologue-p-01.json')
    eq([other.changes![0].file, other.compare[0].map], ['0 - Prologue.tas', undefined])

    // Played once more with all the others: that is how it went then, unless what came since is faster.
    const list = join(dir, 'whole.json')
    for (const [name, text] of Object.entries({ before: d.was, played: d.text })) {
      mkdirSync(join(dir, name), { recursive: true })
      writeFileSync(join(dir, name, '1D.tas'), text)
    }
    const play = (we: number) => {
      const 稿子 = [{ 稿: '1D.tas', 官方: file.frames, 我们: we }]
      writeFileSync(list, JSON.stringify({ 放完: at(4), 官方稿: 'before', 我们的稿: 'played', 稿子 }))
      return sync({ leads: [], whole: list }, true)
    }
    await (await play(frames)).go()
    const [now] = (await get<FileList>('official.json')).files.filter((f) => f.id === '1D')
    eq([now.ours!.run!.date, now.ours!.done], [at(4), ['1d-d-01']])
    writeFileSync(list, '{')
    const kept = await sync({ leads: [], whole: list }, true)
    const went = { frames, at: at(4), official: file.frames }
    eq([kept.n, kept.rows.chapters.find((c) => c.id === '1D')!.run], [0, went])

    // One that is not right stays as the site has it, with its file and its routes, and nothing else waits for it.
    const pageNow = await get<Page>('1d-d-01.json')
    const stay = async (what: RegExp, ...rows: unknown[]) => {
      put(rows as object[], [official, ours])
      const next = await sync({ leads: [] }, true)
      assert.match(next.rows.notes.join('\n'), what)
      eq(next.n, 0, String(what))
    }
    const kept1 = '1D 自己的改动先不换，网站上留着原来的：'
    const row1 = d.row
    await stay(
      RegExp(`^${kept1}1D 用的是 1A 的房间图，不是 2A$`, 'm'),
      { ...row1, 用谁的房间图: '2A' },
      p.row,
    )
    await stay(RegExp(`^${kept1}收录版还没过实机，先不放$`, 'm'), { ...row1, 核对: { 实机: '没跑' } }, p.row)
    const gone1 = { ...row1.官方, 'SHA-256': 'f'.repeat(64) }
    await stay(RegExp(`^${kept1}清单写的官方版不在官方历史里$`, 'm'), { ...row1, 官方: gone1 }, p.row)
    const two1 = { ...row1.我们, 比官方快几帧: 2 }
    await stay(
      RegExp(`^${kept1}在用的改动加起来是 1 帧，清单写的是 2 帧$`, 'm'),
      { ...row1, 我们: two1 },
      p.row,
    )
    const where = [{ ...row1.改动[0], 房间: 'd-09' }]
    await stay(
      RegExp(`^${kept1}d-01 里有一处不同，清单里没有认领它的改动$`, 'm'),
      { ...row1, 改动: where },
      p.row,
    )
    await stay(RegExp(`^${kept1}这一条的写法不对，`, 'm'), { 稿: '1D' }, p.row)
    await stay(RegExp(`^${kept1}没写是哪一份稿子$`, 'm'), p.row, { ...row1, 稿: undefined })
    await stay(/^9D 自己的改动先不放：官方历史里没有 9D$/m, row1, p.row, { ...row1, 稿: '9D' })
    await stay(/^别的种类\.json 第 3 条：1D 有两条，只看第一条$/m, row1, p.row, row1)
    for (const text of ['[{', '{}', '']) {
      if (text) writeFileSync(lists[0], text)
      else rmSync(lists[0])
      const { n, rows } = await sync({ leads: [] }, true)
      eq([n, rows.notes.filter((x) => x.includes('网站上留着原来的：别的种类.json 读不了')).length], [0, 2])
    }
    // The same for the routes: without a new one the old one stays.
    for (const routes of [[official, { ...ours, 总计时: 1 }], [official], []]) {
      put([row1, p.row], routes)
      const { n, rows } = await sync({ leads: [] }, true)
      eq([n, rows.notes.includes('1D：官方的和我们的两条路线没到齐，网站上有的先留着')], [0, true])
    }
    writeFileSync(lists[1], '[{')
    eq((await sync({ leads: [] }, true)).n, 0)

    // Something new in a chapter goes on while one of them is wrong.
    put([{ 稿: '1D' }, p.row], [official, ours])
    const lead: Extra['leads'][number] = { ...extra.leads[0], id: '3a-r-03-lead', rooms: ['r-03'] }
    const goes = await sync({ leads: [lead] }, true)
    eq([goes.n, goes.p.entries.add], [1, ['3a-r-03-lead']])
    await goes.go()
    eq(
      (await get<Index>('index.json')).other_kinds.map((e) => e.id),
      ['1d-d-01', 'prologue-p-01'],
    )
    eq(await get<Page>('1d-d-01.json'), pageNow)
    for (const v of pageNow.compare[0].versions) {
      eq((await call(`text/1d/${v.text}.json`)).status, 200)
      eq((await call(`routes/${v.route}.json`)).status, 200)
    }
    await (await sync({ leads: [] }, true)).go()

    // Once it is another file the one before is still known, for whoever went on with that. Nobody keeps it in the
    // folder: the site has it.
    const [n1, keys1] = d.line.split(/,(.*)/)
    const newer = change(d.was, [[d.line, ['2,D', `${+n1 - 4},${keys1}`]]], 2)
    writeFileSync(join(dir, row1.我们.文件), newer)
    const [clock2] = Object.values(times(split(newer)))
    const row2 = {
      ...row1,
      改动: [{ ...row1.改动[0], 帧: 2 }],
      我们: {
        ...{ ...row1.我们, 'SHA-256': hash(newer), 比官方快几帧: 2 },
        计时: { ...row1.我们.计时, 时间: clock2!.time, 帧: clock2!.frames },
      },
    }
    put([row2, p.row], [official])
    await (await sync({ leads: [] }, true)).go()
    eq((await sync({ leads: [] }, true)).n, 0)
    const { collected: ever } = await get<HistoryPage>('history/1d.json')
    eq(
      ever.map((f) => [f.sha, f.rooms.length]),
      [newer, d.text].map((text) => [hash(text), 1]),
    )

    // An empty list says that there are none any more.
    put([])
    const last = await sync({ leads: [] }, true)
    eq(last.p.entries.gone.sort(), ['1d-d-01', 'prologue-p-01'])
    await last.go()
    eq((await get<Index>('index.json')).other_kinds, [])
    eq((await sync({ leads: [] }, true)).n, 0)
  })
  await t.test('a label put where it belongs is no news either, but the page has it', async () => {
    const four = repo.at(repo.head, '4B.tas')!
    const [p, x, y] = [split(four)[3].trim(), firstLine('4B', 1), firstLine('4B', 2)]
    const [inP, inX, inY]: [string, string[]][] = [
      [p, shorter(p, 1)],
      [x, ['4,D', ...shorter(x, 5)]],
      [y, shorter(y, 1)],
    ]
    const early = (text: string) => text
    /** The first frames of r-02 are written above its label. */
    const late = (text: string) => text.replace('\n#lvl_r-02\n   4,D\n', '   4,D\n\n#lvl_r-02\n')
    const list = (label: (text: string) => string): Mine => {
      const [both, one] = [label(change(four, [inP, inX], 2)), change(four, [inY], 1)]
      return {
        chapter: '4B',
        text: label(change(four, [inP, inX, inY], 3)),
        changes: [
          { room: 'r-01、r-02', frames: 2, single: 'single/4B_r-01_r-02_2f.tas', text: both },
          { room: 'r-03', frames: 1, single: 'single/4B_r-03_1f.tas', text: one },
        ],
      }
    }
    words.push('-3f 4B 0:01.000(1) -> 0:01.000(1)', '-2f [r-01、r-02]: 早 2 帧', '-1f [r-03]: 早 1 帧')
    mine.push(list(late))
    await folder(dir, older as typeof repo, mine, words, ['2B', '5A'])
    const added = await sync({ leads: [] }, true)
    eq(added.p.entries.add, ['4b-r-01-r-02', '4b-r-03'])
    await added.go()
    const was = await get<Page>('4b-r-01-r-02.json')
    const { batches } = await get<Updates>('updates.json')

    mine.splice(-1, 1, list(early))
    await folder(dir, older as typeof repo, mine, words, ['2B', '5A'])
    const next = await sync({ leads: [] }, true)
    eq([next.p.entries.add, next.p.entries.change, next.p.entries.gone], [[], ['4b-r-01-r-02'], []])
    assert.match(next.lines.join('\n'), /~ 4b-r-01-r-02：.*（按键没变，只挪了房间标签）/)
    await next.go()
    eq((await get<Updates>('updates.json')).batches, batches)
    const is = await get<Page>('4b-r-01-r-02.json')
    const news = (page: Page) => page.changes!.map((c) => c.new)
    const between = split(four)
      .slice(4, 7)
      .map((line) => line.trim())
    eq(news(was), [[...inP[1], ...between, '4,D'], inX[1].slice(1)])
    eq(news(is), [inP[1], inX[1]])
    // It is still the file that was replayed, not one put together here.
    eq([was, is].map((e) => [e.download!.name, e.download!.replayed]), Array(2).fill(['4B_r-01_r-02_2f.tas', 'game'])) // prettier-ignore
    const file = await app.request(new URL(is.download!.url).pathname)
    eq(await file.text(), mine.at(-1)!.changes[0].text)
    eq((await sync({ leads: [] }, true)).n, 0)
  })
  await t.test('the official version makes the same find by other keys: the place stays', async () => {
    const [one, next] = [0, 1].map((i) => firstLine('3B', i))
    const was = repo.at(repo.head, '3B.tas')!
    // It also changes how the next room starts, so the site cannot tell by itself.
    const theirs = change(was, [[one, ['1,L', ...shorter(one, 2)]], [next, [`${parseInt(next)},U`]]], 1) // prettier-ignore
    const sha = repo.commit('-1f 3B.tas from Flo', { '3B.tas': theirs }, at(8), 'Tracker')
    await late(61)
    await get<Index>('index.json')
    const now = { ...older, at: (s: string, p: string) => repo.at(p === '3B.tas' ? sha : s, p) }
    const state = `官方已有：01-08 ${sha.slice(0, 7)} 用另一种按键做出了同样的 1 帧`
    const taken: Mine = { chapter: '3B', text: theirs, changes: [{ room: 'r-01', frames: 1, state }] }
    await folder(dir, now as typeof repo, [...mine, taken], words, ['2B', '5A'])
    const never = await sync({ leads: [] }, true)
    assert.match(never.rows.notes.join('\n'), /3B r-01：清单写着「官方已有.*」，网站上从来没有过它，不放/)
    eq([never.p.entries.add, never.p.entries.gone], [[], []], 'it came and went between two syncs')
    const off = { ...taken, changes: [{ ...taken.changes[0], state: '撤下：实机没过' }] }
    await folder(dir, now as typeof repo, [...mine, off], words, ['2B', '5A'])
    await assert.rejects(sync({ leads: [] }, true), /3B r-01：.*kept 里都没有它/)
    await folder(dir, now as typeof repo, [...mine, taken], words, ['2B', '5A'])
    const file = join(dir, '3B_r-01_1f.tas')
    writeFileSync(file, change(was, [[one, shorter(one, 1)]], 1))
    const about = { id: '3b-r-01', chapter: '3B', frames: 1, how: '早 1 帧起步', by: [A] }
    const kept = [{ ...about, at: repo.commits[0].sha, file }]
    const added = await sync({ leads: [], kept }, true)
    eq([added.p.entries.add, added.p.entries.gone], [['3b-r-01'], []])
    await added.go()
    const { official } = await get<Page>('3b-r-01.json')
    assert.ok(official.state === 'already_has_it')
    eq([official.same_inputs, official.same_find, official.by], [false, true, 'Flo'])
    eq((await sync({ leads: [], kept }, true)).n, 0)

    // Ours has the room in another way, so the route of our file does not show this one. A route of its own does.
    const mark = async () => {
      const { versions } = (await get<Page>('3b-r-01.json')).compare[0]
      return versions.map((v) => [v.id, !!v.route])
    }
    eq((await mark()).slice(0, 3), [['official', false], ['base', false], ['new', false]]) // prettier-ignore
    const list = join(dir, 'routes/index_单处.json')
    const text = readFileSync(file, 'utf8')
    const single = drawn(dir, '3B', text, {}, { 单处: '3B_r-01_1f.tas', 不一样的房间: ['r-01'] })
    writeFileSync(list, JSON.stringify([single, { ...single, sha256: 'f'.repeat(64) }]))
    const more = await sync({ leads: [], kept }, true)
    eq([more.n, more.p.tracks.add], [1, [single.sha256.slice(0, 12)]])
    assert.match(more.rows.notes.join('\n'), /没放上去的路线：tracks\/3B_\w+\.json：没有哪一处的文件是它/)
    await more.go()
    eq((await mark()).slice(0, 3), [['official', false], ['base', false], ['new', true]]) // prettier-ignore
    rmSync(list)
    await (await sync({ leads: [], kept }, true)).go()
  })
  await t.test('a sync reads a long row once, and again only when it has changed', async () => {
    const kept = mkdtempSync(join(tmpdir(), 'atelier-seen-'))
    const read = async () => {
      const own = pool(env.url)
      const each: ReturnType<typeof counter>[] = []
      own.on('connect', (sql) => void each.push(counter(sql)))
      eq(await load(own, kept), await load(db))
      await own.end()
      return each.reduce((n, c) => n + c.bytes(), 0)
    }
    const [all, none] = [await read(), await read()]
    assert(none < all / 3, `${all} bytes, then ${none}`)
    await db.query(
      'update atelier_next.official set history=history||\'{"x":[1.50,"\\u2028号"]}\' where chapter=\'2B\'',
    )
    const one = await read()
    assert(one > none && one < all / 2, `${one} bytes for one row`)
    await db.query("update atelier_next.official set history=history-'x' where chapter='2B'")
    writeFileSync(join(kept, 'atelier_next.official.jsonl.gz'), 'cut off')
    assert((await read()) > one)
    eq(await read(), none)
  })
  await t.test('a new database made out of a backup takes the next sync', async () => {
    const dir = await keep(db, mkdtempSync(join(tmpdir(), 'atelier-')), () => {}, 55694)
    await env.pg.createDatabase('again')
    const again = pool(env.url.replace(/postgres$/, 'again'))
    t.after(() => again.end())
    await fill(again, dir)
    const records = async () => (await again.query('select id from atelier_next.syncs order by id')).rows
    const were = await records()
    assert(were.length > 1)
    const kept = [...(await load(again)).entries.values()].filter((e) => e.status === 'lead')
    eq(kept, [], 'the tests above took it away')
    const next = await sync({}, false, again)
    eq(next.p.entries.add, ['3a-r-02-lead'])
    await next.go()
    eq((await sync({}, false, again)).n, 0)
    eq(await records(), [...were, { id: were.at(-1).id + 1 }])
  })
  await t.test('the old tables were never touched', async () => eq(await oldTables(), untouched))
})
