// A change that saves nothing in the end, a -0f: it leaves a room earlier, and something that comes round every few
// frames takes that away again. What the sync takes, what the pages are told, and what it does not count for.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ChapterPage, FileList, FilePage, Index, Page, PersonPage, Updates } from '../next/api.js'
import { split } from '../next/core.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Refused, build } from '../scripts/next-build.js'
import { describe, fileOf, load, missing, plan, total, write } from '../scripts/next-sync.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { EXTRA, at, change, folder, ownChange, timed, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

test('a change that saves nothing in the end', async (t) => {
  const repo = world()
  const five = [1, 2, 3, 4, 5].map((n): [string, string[]] => ['r-0' + n, [`${20 + n},R`, `${10 + n},R,J`]])
  repo.commit('More rooms', { '6C.tas': timed(five), '8C.tas': timed(five) }, at(1))
  /** The first line of these rooms some frames shorter, or longer. `saved`: what the timing says about it. */
  const paced = (text: string, by: Record<string, number>, saved = 0) => {
    const lines = split(text)
    const edits = Object.entries(by).map(([room, n]): [string, string[]] => {
      const line = lines[lines.indexOf('#lvl_' + room) + 1].trim()
      return [line, [line.replace(/^\d+/, (was) => String(+was - n))]]
    })
    return change(text, edits, saved)
  }
  const [six, eight] = ['6C', '8C'].map((id) => repo.at(repo.head, id + '.tas')!)
  const env = await local(55841)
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

  const dir = mkdtempSync(join(tmpdir(), 'atelier-level-'))
  mkdirSync(join(dir, 'leads'))
  const leadsIn = join(dir, 'leads.json')
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const seeds = await repo.record()
  const sync = async () => {
    const have = await load(db)
    const histories = { ...seeds.chapters, ...Object.fromEntries(have.official) }
    const before = { ...have, entries: [...have.entries.values()], file: fileOf(db) }
    const whole = join(dir, 'whole.json')
    const rows = await build(dir, { ...EXTRA, leadsIn, whole }, histories, before, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    return {
      p,
      n: total(p, true),
      lines: describe(p, rows, have, true).join('\n'),
      notes: rows.notes.filter((n) => n.startsWith('没放上去')),
      go: () => write(db, p, rows, have, seeds, true),
    }
  }
  const go = async () => {
    const next = await sync()
    await next.go()
    const again = await sync()
    eq(again.n, 0, 'nothing to write the second time: ' + again.lines)
    return next
  }

  const words = [
    '-2f 6C 0:01.000(1) -> 0:01.000(1)',
    '-1f [r-01]: 早 1 帧起跳',
    '-1f [r-02]: 少等 1 帧',
    '-0f [r-04、r-05]: 早 1 帧出房，在下一间等回去',
    '-3f [r-03、r-04、r-05]: 三帧一起省',
    '-0f 8C 0:01.000(1) -> 0:01.000(1)',
    '-0f [r-01、r-02]: 早 2 帧起跳',
  ]
  const one = (room: string) => ({ room, frames: 1, single: `single/6C_${room}_1f.tas`, text: paced(six, { [room]: 1 }, 1) }) // prettier-ignore
  const first: Mine = {
    chapter: '6C',
    text: paced(six, { 'r-01': 1, 'r-02': 1 }, 2),
    changes: [one('r-01'), one('r-02')],
  }
  // A frame early in r-04, and in r-05 it is waited for.
  const waits = paced(first.text, { 'r-04': 1, 'r-05': -1 })
  type Each = NonNullable<Mine['changes'][number]['each']>[number]
  const early: Each = ['r-04', 1, '早 1 帧  出房', 'Leaves 1f earlier']
  const later: Each = ['r-05', -1, '等 r-05 的圆刺周期', 'Waits for the spinner cycle in r-05']
  const level: Mine['changes'][number] = {
    ...{ room: 'r-04、r-05', frames: 0, single: 'single/6C_r-04_r-05_0f.tas', text: waits, by: '乙' },
    ...{ under: first.text, each: [early, later] },
  }
  const second = (more: Partial<typeof level> = {}): Mine => ({
    ...{ chapter: '6C', text: waits },
    changes: [...first.changes, { ...level, ...more }],
  })
  const lead = {
    ...{ id: '6c-r-04-lead', chapter: '6C', rooms: ['r-04'], frames: 3, how: '早 1 帧出房，后面等掉了' },
    ...{ by: [EXTRA.uploader], gap: '还差 2 帧凑满 3 帧', at: seeds.chapters['6C'].now.commit },
    ...{ file: '6c-r-04-lead.tas', on: 'ours', plays_through: true },
  }
  const leads = (...list: object[]) => put('leads.json', JSON.stringify(list))
  put('leads/' + lead.file, waits)
  const ID = '6c-r-04-r-05'

  /** Everything that is counted somewhere. */
  const numbers = async () => {
    const { chapters } = await get<Index>('index.json')
    const { files } = await get<FileList>('official.json')
    const who = await Promise.all(['Kai', 'Mira'].map((n) => app.request(`/api/next/people/${n}.json`)))
    const scores = (await Promise.all(who.map((r) => r.json()))) as Partial<PersonPage>[]
    return {
      chapters: Object.entries(chapters).map(([id, c]) => [id, c.state, c.faster_by, c.fastest.frames]),
      files: files.map((f) => [f.id, f.ours?.state, f.ours?.faster_by]),
      people: scores.map((s) => [s.saved ?? 0, s.adopted ?? 0]),
    }
  }
  await folder(dir, repo, [first], words, ['6C'])
  leads(lead)
  await go()
  const was = await numbers()
  const before = { page: await get<Page>('6c-r-01.json'), lead: await get<Page>(lead.id + '.json') }

  await t.test('the list has to say where it is earlier, where that is lost, and by what', async () => {
    const wrong: [what: string, more: Partial<typeof level>, why: RegExp][] = [
      ['nothing', { each: undefined }, /6C r-04、r-05：写的是 0 帧，没有写“分帧”/],
      ['an empty one', { each: [] }, /没有写“分帧”/],
      ['not even', { each: [['r-04', 2, '早', 'Early'], later] }, /写的是 0 帧，“分帧”加起来却是 1 帧$/],
      ['no such room', { each: [early, ['r-09', -1, '等', 'Waits']] }, /“分帧”里的 r-09 这一章没有$/],
      ['another room', { each: [early, ['r-03', -1, '等', 'Waits']] }, /“分帧”里写的是 r-03、r-04，和“房间”不一样$/], // prettier-ignore
      [
        'no frames',
        { each: [['r-04', 0, '早', 'Early'], later] },
        /“分帧”里 r-04 的帧数要是不等于 0 的整数$/,
      ],
      ['no words', { each: [early, ['r-05', -1]] }, /“分帧”里 r-05 的“说”“英”要都写$/],
      ['no English', { each: [['r-04', 1, '早', ' '], later] }, /“分帧”里 r-04 的“说”“英”要都写$/],
      ['faster', { text: paced(first.text, { 'r-04': 1, 'r-05': -1 }, 1) }, /单处文件的计时却和收录版（178 帧）不一样$/], // prettier-ignore
    ]
    for (const [what, more, why] of wrong) {
      await folder(dir, repo, [second(more)], words, ['6C'])
      await assert.rejects(sync(), (e) => e instanceof Refused || why.test((e as Error).message), what)
      await assert.rejects(sync(), why, what)
    }
  })

  await t.test('it is one of what is done, with its own page, and counts nowhere', async () => {
    await folder(dir, repo, [second()], words, ['6C'])
    // Every file that was ours lies here.
    mkdirSync(join(dir, '以前'))
    put(`以前/6C_${hash(first.text).slice(0, 12)}.tas`, first.text)
    const next = await go()
    eq([next.p.entries.add, next.p.entries.change, next.notes.length], [[ID], [], 1])
    assert.match(next.notes[0], /6c-r-04-lead\.tas 和收录版（178 帧）一样，一间都没改$/)
    assert.match(next.lines, /\+ 6c-r-04-r-05：6C r-04、r-05 {2}-0f（r-04 -1f，r-05 \+1f） {2}早 1 帧出房/)
    eq(await numbers(), was)
    const by_room = [
      { room: 'r-04', frames: 1, say: '早 1 帧 出房', say_en: early[3] },
      { room: 'r-05', frames: -1, say: later[2], say_en: later[3] },
    ]
    const head = (await get<Index>('index.json')).entries.find((e) => e.id === ID)!
    eq([head.frames, head.status, head.by, head.by_room], [0, 'verified', ['Player B'], by_room])
    const page = await get<Page>(ID + '.json')
    eq([page.by_room, page.how], [by_room, '早 1 帧出房，在下一间等回去'])
    eq(page.short, '-1f [r-04] 早 1 帧 出房\n+1f [r-05] 等 r-05 的圆刺周期')
    eq(page.short_en, '-1f [r-04] Leaves 1f earlier\n+1f [r-05] Waits for the spinner cycle in r-05')
    eq([page.merged!.state, page.made_on!.frames, page.download!.frames], ['now', 178, 178])
    eq([page.alone, page.alone_note, page.download!.replayed], [true, undefined, 'game'])
    eq(await (await app.request(new URL(page.download!.url).pathname)).text(), waits)
    eq(
      page.changes!.map((c) => [c.room, c.old, c.new]),
      [
        ['r-04', ['24,R'], ['23,R']],
        ['r-05', ['25,R'], ['26,R']],
      ],
    )
    eq(
      page.compare.map((r) => [r.room, r.against]),
      [
        ['r-04', 'on'],
        ['r-05', 'on'],
      ],
    )
    // The one who found it has one more that is done.
    const { done, saved, adopted } = await get<PersonPage>('people/Mira.json')
    eq([done, saved, adopted], [1, 0, 0])
  })
  await t.test('the batch it came with is told, with the time that the file had', async () => {
    const { batches } = await get<Updates>('updates.json')
    const [now, old] = batches
    const frames = [
      { room: 'r-04', frames: 1 },
      { room: 'r-05', frames: -1 },
    ]
    eq(
      now.add.map((e) => [e.id, e.frames, e.by_room]),
      [[ID, 0, frames]],
    )
    const time = now.files[0].now
    eq([now.files, time.frames], [[{ chapter: '6C', was: time, now: time }], 178])
    eq(old.files[0].now, time, 'what came before still ends where this one begins')
    const { versions } = await get<ChapterPage>('chapters/6c.json')
    const last = versions.at(-1)!
    eq([versions.length, last.change, last.by], [2, 0, 'Player B'])
    eq(
      last.places.map((e) => [e.id, e.frames, e.by_room, e.was]),
      [[ID, 0, frames, undefined]],
    )
  })
  await t.test('the lead stays as it was, and says where its frames are', async () => {
    const same = ({ made_on, changes, uploaded, compare }: Page) => [
      made_on,
      changes,
      uploaded,
      compare.length,
    ]
    eq(same(await get<Page>(lead.id + '.json')), same(before.lead))
    leads({ ...lead, zero_by: '6c-r-01' })
    const not = await sync()
    eq([not.n, not.notes.length], [0, 1])
    assert.match(not.notes[0], /已经以 -0f 并进去，见 6c-r-01，可是没有这一处，或者它不是 -0f$/)
    leads({ ...lead, zero_by: ID })
    const next = await go()
    eq([next.notes, next.p.entries.change], [[], [lead.id]])
    const page = await get<Page>(lead.id + '.json')
    // Ours has the very same keys by now. It is still told against the one before.
    eq([page.zero_by, page.status, page.made_on, page.changes], [ID, 'lead', before.lead.made_on, before.lead.changes]) // prettier-ignore
    eq((await get<Index>('index.json')).entries.find((e) => e.id === lead.id)!.zero_by, ID)
    const [news] = (await get<Updates>('updates.json')).batches
    eq([news.add, news.change.map((e) => e.id), news.files], [[], [lead.id], []])
  })
  await t.test('it needs no other explanation, and takes no other short one', async () => {
    const files = [words.filter((w) => !w.startsWith('-0f [r-04')), { [ID]: { frames: 0, zh: '另一句', en: 'Another one' } }] as const // prettier-ignore
    rmSync(join(dir, `试验_${words.length}处_各章优化说明汇总.txt`))
    await folder(dir, repo, [second()], [...files[0]], ['6C'])
    put('讲解.json', JSON.stringify(files[1]))
    const have = await load(db)
    const before = { ...have, entries: [...have.entries.values()], file: fileOf(db) }
    const rows = await build(dir, { ...EXTRA, leadsIn }, Object.fromEntries(have.official), before, repo.textAt) // prettier-ignore
    const e = rows.entries.find((e) => e.id === ID)!
    eq([e.how, e.short!.split('\n').length], ['', 2])
    eq(rows.notes.filter((n) => n.startsWith('短说明')), ['短说明 6c-r-04-r-05 没用上：0 帧的用“分帧”里写的']) // prettier-ignore
    rmSync(join(dir, '讲解.json'))
    await folder(dir, repo, [second()], words, ['6C'])
    eq((await sync()).n, 0)
  })
  await t.test('others in the same file are told what they were', async () => {
    const told = ({ compare: _, ...page }: Page) => page
    eq(told(await get<Page>('6c-r-01.json')), told(before.page))
  })

  await t.test(
    'a chapter with nothing else: the official one still counts, and how it went is known',
    async () => {
      const text = paced(eight, { 'r-01': 2, 'r-02': -2 })
      const only: Mine = {
        ...{ chapter: '8C', text },
        changes: [{ ...{ room: 'r-01、r-02', frames: 0, single: 'single/8C_r-01_r-02_0f.tas', text }, each: [['r-01', 2, '早 2 帧', '2f earlier'], ['r-02', -2, '等闪电', 'Waits for the lightning']] }], // prettier-ignore
      }
      const was = await get<ChapterPage>('chapters/8c.json')
      await folder(dir, repo, [second(), only], words, ['6C', '8C'])
      const next = await go()
      eq(next.p.entries.add, ['8c-r-01-r-02'])
      const now = await get<ChapterPage>('chapters/8c.json')
      eq([now.fastest, now.faster_by, now.state], [was.fastest, 0, was.state])
      eq([now.fastest.game_check, now.overtaken.map((f) => [f.frames, f.level])], ['pass', [[180, true]]])
      const page = await get<Page>('8c-r-01-r-02.json')
      eq([page.alone, page.made_on, page.by_room![1].say], [true, undefined, '等闪电'])
      const [{ files }] = (await get<Updates>('updates.json')).batches
      eq(
        files.map((f) => [f.chapter, f.was.frames, f.now.frames]),
        [['8C', 180, 180]],
      )
    },
  )
  await t.test('in files of other kinds: of a chapter, and one of their own', async () => {
    const d = ownChange(dir, repo, '1D', 'd-01', { 用谁的房间图: '1A' })
    const text = change(d.was, [[d.line, [`1,D`, d.line.replace(/^\d+/, (n) => String(+n - 1))]]], 0)
    put('别的种类/1D.tas', text)
    const row = (more: object) => ({
      ...d.row,
      我们: { ...d.row.官方, 文件名: '1D.tas', 文件: '别的种类/1D.tas', 'SHA-256': hash(text), 比官方快几帧: 0 }, // prettier-ignore
      改动: [{ ...d.row.改动[0], 说明: undefined, 帧: 0, 分帧: [1, -1].map((帧) => ({ 房间: 'd-01', 帧, 说: '等', 英: 'Waits' })), ...more }], // prettier-ignore
    })
    put('别的种类.json', JSON.stringify({ 稿子: [row({ 分帧: undefined })] }))
    const not = await sync()
    eq(not.n, 0, 'nothing else waits for it')
    put('别的种类.json', JSON.stringify({ 稿子: [row({})] }))
    eq((await go()).p.entries.add, ['1d-d-01'])
    const { ours } = await get<FilePage>('official/1d.json')
    eq([ours!.faster_by, ours!.run, ours!.done, ours!.apart], [0, null, ['1d-d-01'], []])
    eq(ours!.state, 'nothing_yet')
  })

  await t.test('another official way through its rooms in the same time is not the same find', async () => {
    repo.commit('-0f 6C.tas from Ada', { '6C.tas': paced(six, { 'r-04': 2, 'r-05': -2 }) }, at(6), 'Bot')
    await db.query("update atelier_next.state set checked=now()-interval '2 hours',tried=null")
    await app.request('/api/next/check', { method: 'POST' })
    const { official } = await get<Page>(ID + '.json')
    eq(official.state, 'base_changed')
  })
  await t.test('with the frames that were missing it is the same place, and was a -0f before', async () => {
    const all = { 'r-03': 1, 'r-04': 1, 'r-05': 1 }
    const full: Mine = {
      chapter: '6C',
      text: paced(first.text, all, 3),
      changes: [...first.changes, { room: 'r-03、r-04、r-05', frames: 3, single: 'single/6C_3f.tas', text: paced(first.text, all, 3), by: '乙', under: first.text }], // prettier-ignore
    }
    const then = world()
    then.commits = repo.commits.slice(0, -1)
    await folder(dir, then, [full], words, ['6C'])
    leads({ ...lead, done_by: ID })
    const next = await go()
    eq(next.p.entries.change.includes(ID), true)
    const page = await get<Page>(ID + '.json')
    eq([page.frames, page.by_room, page.short], [3, undefined, undefined])
    const { versions } = await get<ChapterPage>('chapters/6c.json')
    eq(versions.at(-1)!.places.map((e) => [e.id, e.frames, e.was]), [[ID, 3, 0]]) // prettier-ignore
    eq((await get<PersonPage>('people/Mira.json')).saved, 3)
  })
})
