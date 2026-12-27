// The English of the explanations: from the list of the folder through a sync to the site, and what is missing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Index, Page } from '../next/api.js'
import type { SentPage } from '../next/desk.js'
import { split } from '../next/core.js'
import { people, users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { build, type Extra } from '../scripts/next-build.js'
import { FILE, lacking, readEnglish } from '../scripts/next-english.js'
import { accountSql, keep, putBack } from '../scripts/next-online.js'
import { describe, load, missing, plan, total, translate, write } from '../scripts/next-sync.js'
import { makeApp } from '../server/http.js'
import { DB, pool } from '../server/store.js'
import { EXTRA, ROOMS, change, folder, world, type Mine } from './next-world.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const empty = () => mkdtempSync(join(tmpdir(), 'atelier-english-'))
const migration = (file: string) => readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8')

test('the list that is written by hand', () => {
  const dir = empty()
  const file = join(dir, FILE)
  eq(readEnglish(file), '没有 英文.json')
  const put = (text: string) => (writeFileSync(file, text), readEnglish(file))
  assert.match(put('{"早 1 帧起跳": "Jumps') as string, /^英文\.json 读不了：/)
  for (const other of ['["a"]', 'null', '"a"']) eq(put(other), '英文.json 不是一份对照表')
  const list = {
    ' 早 1 帧起跳。': ' Jumps 1 frame earlier. ',
    后面照搬官方版: 'Official inputs from there on.',
    空着的: '',
    抄过来的: '抄过来的',
    别的: 3,
    '“坏的”那一行': 'the line “坏的”',
  }
  const is = put('\ufeff' + JSON.stringify(list)) as Map<string, string>
  eq(
    [...is],
    [
      ['早 1 帧起跳', 'Jumps 1 frame earlier.'],
      ['后面接续官方版', 'Official inputs from there on.'],
      ['“坏的”那一行', 'the line “坏的”'],
    ],
  )
})

test('from the list to the site', async (t) => {
  const repo = world()
  const env = await local(55791)
  t.after(() => env.stop())
  const host = env.db.pool
  await people(env.db)
  await host.query(accountSql('secret'))
  const url = env.url.replace(/\/\/.*@/, '//atelier_sync:secret@')
  const mine = pool(url)
  t.after(() => mine.end())

  const line = (chapter: string, room = 0) => ROOMS[chapter][room][1][0]
  const faster = (chapter: string, room = 0) => {
    const was = line(chapter, room)
    return change(repo.at(repo.head, chapter + '.tas')!, [[was, [was.replace(/^\d+/, (n) => `${+n - 1}`)]]], 1) // prettier-ignore
  }
  const ours: Mine = { chapter: '2B', text: faster('2B'), changes: [{ room: 'r-01', frames: 1 }] }
  const lead = {
    ...{ id: '3a-r-02-lead', chapter: '3A', rooms: ['r-02'], frames: 1, at: repo.head, by: [EXTRA.uploader] },
    ...{ how: '人再高一点就接得上', gap: '高度差 0.5 像素', sure: '模拟器里量的。' },
    tried: ['小改了一遍，没有。', '换了个起跳点'],
  }
  const seeds = await repo.record()
  /** A sync with this list, as the command does it. `false`: only looks. */
  const sync = async (list: object | string | undefined, go = true, extra: Partial<Extra> = {}) => {
    const dir = empty()
    await folder(dir, repo, [ours], ['-1f [r-01]: 早 1 帧起跳'])
    if (list) writeFileSync(join(dir, FILE), typeof list === 'string' ? list : JSON.stringify(list))
    const have = await load(mine)
    const texts = { '2b-r-01': { how: '早 1 帧起跳' } }
    const more = { ...EXTRA, texts, leads: [lead], ...extra }
    const rows = await build(dir, more, seeds.chapters, { entries: [], tracks: have.tracks }, repo.textAt)
    const p = plan(rows, have, missing(have, seeds))
    const all = translate(p, rows, have, readEnglish(join(dir, FILE)), true)
    const said = describe(p, rows, have, true)
    if (go) await write(mine, p, rows, have, seeds, true)
    const open = lacking(all, rows.english ?? have.words ?? new Map())
    return { n: total(p, true), words: p.words, said, open, dir }
  }
  const words = async () =>
    Object.fromEntries(
      (await host.query('select zh,en from atelier_next.words order by zh')).rows.map((w) => [w.zh, w.en]),
    )

  const origin = 'http://localhost:5175'
  const app = makeApp(new DB(host), origin, users, repo.fetch)
  let cookie = ''
  const ask = async (path: string, body?: object) => {
    const res = await app.request('/api/next/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', cookie },
      body: body && JSON.stringify(body),
    })
    return { answer: await res.json(), res }
  }
  const page = async <T>(path: string) => (await ask(path)).answer as T
  const listed = async (id: string) => (await page<Index>('index.json')).entries.find((e) => e.id === id)!

  const LIST = {
    '早 1 帧起跳': 'Jump 1 frame earlier',
    人再高一点就接得上: 'It connects if she is a little higher',
    换了个起跳点: 'Jumped from another place',
    没人说过的: 'Nobody said this',
  }
  let old = ''
  await t.test('before the table is there, everything works and stays Chinese', async () => {
    await host.query('drop table atelier_next.words')
    const { n, words: w, open } = await sync(LIST)
    eq([n > 0, w], [true, { add: [], change: [], gone: [] }])
    eq(open[0], '缺英文 2 句', 'counted by the list all the same')
    eq('how_en' in (await listed('2b-r-01')), false)
    old = await keep(mine, empty(), () => {}, 55792)
    await host.query(migration('007-words.sql'))
    const [{ words_tables }] = ((await host.query(migration('007-words.sql'))) as unknown as { rows: { words_tables: string }[] }[]).at(-1)!.rows // prettier-ignore
    eq(words_tables, '1', 'run twice')
  })
  await t.test('the English alone is a change, and only what the site says is kept', async () => {
    const look = await sync(LIST, false)
    eq(look.n, 3)
    assert(look.said.includes('说明的英文：新增 3 句，改 0 句，用不着了 0 句'), look.said.join('\n'))
    eq(await words(), {})
    await sync(LIST)
    const { 没人说过的: _, ...rest } = LIST
    eq(await words(), rest)
    eq((await sync(LIST, false)).n, 0, 'nothing to write the second time')
  })
  await t.test('the pages for programs have both', async () => {
    const e = await listed('2b-r-01')
    eq([e.how, e.how_en], ['早 1 帧起跳', 'Jump 1 frame earlier'])
    const lead3 = await page<Page>('3a-r-02-lead.json')
    const { how, how_en, gap, gap_en, sure, tried, tried_en } = lead3
    eq([how, how_en], [lead.how, 'It connects if she is a little higher'])
    eq([gap, gap_en], [lead.gap, '0.5 px off vertically'], 'put together by itself')
    eq([sure, 'sure_en' in lead3], [lead.sure, false], 'left out when there is none')
    eq([tried, tried_en], [lead.tried, [null, 'Jumped from another place']])
  })
  await t.test('what is missing is named, with where it stands', async () => {
    const { open } = await sync(LIST, false)
    eq(open, [
      '缺英文 2 句',
      '  3a-r-02-lead 怎么量的：模拟器里量的。',
      '  3a-r-02-lead 试过什么：小改了一遍，没有。',
    ])
    const all = { ...LIST, [lead.sure]: 'Measured in the simulator.', [lead.tried[0]]: 'Small changes, nothing.' } // prettier-ignore
    const full = await sync(all)
    eq([full.open, full.words.add.length], [['缺英文 0 句'], 2])
  })
  await t.test('another translation, another sentence, and a list that is being written', async () => {
    const was = await words()
    for (const list of [undefined, '{"早 1 帧', '[]']) {
      const { n, open } = await sync(list)
      eq([n, open], [0, ['缺英文 0 句']])
      eq(await words(), was)
    }
    const { words: w } = await sync({ ...was, '早 1 帧起跳': 'Jump a frame earlier' })
    eq(w, { add: [], change: ['早 1 帧起跳'], gone: [] })
    eq((await listed('2b-r-01')).how_en, 'Jump a frame earlier')
    // One character is different: that is another sentence, and the old one is of no use any more.
    const next = await sync(was, true, { leads: [{ ...lead, how: '人再高两点就接得上' }] })
    eq(next.words.gone, ['人再高一点就接得上'])
    eq(next.open.slice(0, 2), ['缺英文 1 句', '  3a-r-02-lead 怎么省的：人再高两点就接得上'])
    eq('how_en' in (await listed('3a-r-02-lead')), false)
    await sync(was)
  })

  let id = ''
  const HOW = '早几帧就抓住平台'
  const OWN = 'Grabs it sooner'
  await t.test('what a visitor sent in: once it is public, and until it is withdrawn', async () => {
    const res = await app.request('/api/auth/local', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'Kai' }),
    })
    cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') // prettier-ignore
    await host.query("update atelier_desk.state set mode='open'")
    const form = { kind: 'tas', text: faster('4C'), how: HOW, how_en: OWN, by: 'Model X' }
    const sent = await ask('submissions', form)
    eq(sent.res.status, 201, JSON.stringify(sent.answer))
    id = (sent.answer as { id: string }).id
    const list = { ...(await words()), [HOW]: 'Grab the platform a few frames earlier' }
    eq((await sync(list)).n, 0, 'nobody but the two of them sees it yet')
    await host.query("update atelier_desk.submissions set stage='listed',listed=now() where id=$1", [id])
    await host.query('update atelier_next.state set rev=rev+1')
    // Whoever sent it in wrote it in English as well: nobody has to translate it, and nothing takes its place.
    const full = await sync(list, false)
    eq([full.open, full.words.add], [['缺英文 0 句'], []])
    eq((await listed(id)).how_en, OWN)
    // One from before that was asked for.
    await host.query("update atelier_desk.submissions set d=d #- '{entry,how_en}' where id=$1", [id])
    await host.query('update atelier_next.state set rev=rev+1')
    const { open } = await sync((await words()) as object, false)
    eq(open.slice(1), [`  ${id} 怎么省的：${HOW}`])
    eq((await sync(list)).words.add, [HOW])
    eq((await listed(id)).how_en, 'Grab the platform a few frames earlier')
    const seen = await page<SentPage>(`submissions/${id}.json`)
    eq(seen.how, HOW)
  })
  await t.test('a refusal says why in both', async () => {
    const { answer, res } = await ask('submissions', { kind: 'tas', text: faster('4C'), how: '短', how_en: OWN, by: 'Model X' }) // prettier-ignore
    const { details } = (answer as { error: { details: { say: string; say_en: string } } }).error
    eq(res.status, 422)
    eq(details.say, '怎么省的太短了，至少 6 个字。')
    eq(details.say_en, 'How it saves time is too short, at least 6 characters.')
  })
  await t.test('the list to be filled in is all that goes to the output', () => {
    const dir = empty()
    writeFileSync(join(dir, FILE), JSON.stringify(LIST))
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/next.ts', 'english', dir, '--online', '--extra', empty()],
      { encoding: 'utf8', env: { ...process.env, DATABASE_URL: url } },
    )
    eq(status, 0, stderr)
    eq(JSON.parse(stdout), { [lead.sure]: '', [lead.tried[0]]: '', [HOW]: '' })
    assert.match(stderr, /缺英文 3 句。英文\.json 里有 1 句网站上用不着了/)
  })
  await t.test('a backup has the English', async () => {
    const said: string[] = []
    const dir = await keep(mine, empty(), (s) => said.push(s), 55792)
    eq(said.filter((s) => s.includes('✗')), []) // prettier-ignore
    assert(
      said.some((s) => /说明的英文：线上 6，备份 6，恢复后 6/.test(s)),
      said.join('\n'),
    )
    assert(readdirSync(join(dir, 'next')).includes('words.jsonl.gz'))
    const was = await words()
    await mine.query('delete from atelier_next.words')
    await putBack(mine, dir)
    eq(await words(), was)
  })
  await t.test('withdrawn: the next sync takes its English out', async () => {
    await host.query("update atelier_desk.submissions set stage='withdrawn',listed=null where id=$1", [id])
    const { words: w } = await sync({ ...(await words()) })
    eq([w.gone, HOW in (await words())], [[HOW], false])
  })
  await t.test('a backup from before there was English leaves it alone', async () => {
    const was = await words()
    eq(Object.keys(was).length, 5)
    await putBack(mine, old)
    eq(await words(), was)
  })
})
