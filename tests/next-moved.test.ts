// A file about collecting whose rooms a chapter plays as well: the command that has it count for that chapter, and what
// its sender and the reviewers see of that. Everything is made up.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { Index, Page } from '../next/api.js'
import { split, times, type Kind, type Timing } from '../next/core.js'
import type { Mine, Refusal, Review, SentPage } from '../next/desk.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { Away, Refused } from '../scripts/next-build.js'
import { NOT_YET, count, desk, move, waiting } from '../scripts/next-desk.js'
import { hash } from '../server/core.js'
import { withTime } from '../server/next-verdict.js'
import { makeApp } from '../server/http.js'
import { FIVE_A, FIVE_S, asFiveA, fives, shorter } from './next-five.js'
import { fill } from './next-site.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const ORIGIN = 'http://localhost:5180'
const env = await local(55811)
after(() => env.stop())
const db = env.db.pool
const { repo } = await fill(env.db)
await fives(env.db, repo)
const app = makeApp(env.db, ORIGIN, users, repo.fetch)

const jars = new Map<string, string>()
async function get(who: string, path: string, body?: object, method = body ? 'POST' : 'GET') {
  return app.request(path[0] === '/' ? path : '/api/next/' + path, {
    method,
    headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: jars.get(who) ?? '' },
    body: body && JSON.stringify(body),
  })
}
async function ask<T>(who: string, path: string, body?: object, method?: string) {
  const res = await get(who, path, body, method)
  const text = await res.text()
  assert.ok(res.ok, `${path}: ${res.status} ${text.slice(0, 300)}`)
  return JSON.parse(text) as T
}
/** Refused, and with what words. */
async function no(who: string, path: string, body?: object, method?: string) {
  const res = await get(who, path, body, method)
  const { error } = (await res.json()) as Refusal
  return [res.status, error.details.say] as const
}
before(async () => {
  for (const id of ['Lin', 'Kai', 'Admin']) {
    const res = await get(id, '/api/auth/local', { id })
    jars.set(id, res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')) // prettier-ignore
  }
})
const HOW = { how: '走上面，早 1 帧。还搬来两处', how_en: 'Takes the top. Two more were there', by: 'Lin' }
/** Sends it in, and the simulator lets it through as what it is. */
async function send(text: string, more: object = {}) {
  await db.query('delete from atelier.quotas')
  const form = { kind: 'tas', text, ...HOW, video: 'https://example.com/v', ...more }
  const { id } = await ask<{ id: string }>('Lin', 'submissions', form)
  const event = [{ at: '2030-01-05T00:00:00Z', what: 'passed', sim: 'cloud-1' }]
  await db.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [id, JSON.stringify(event)]) // prettier-ignore
  return id
}
const row = async (id: string) =>
  (await db.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
const to = (id: string, theirs: string, file = asFiveA(theirs), more: object = {}) => ({
  ...{ id, chapter: '5A', file: Buffer.from(file), sha: hash(theirs).slice(0, 12) },
  ...more,
})
const all = async () =>
  (await db.query('select xmin::text,s::text from atelier_desk.submissions s order by id')).rows
/** Nothing changes, and these are the words. */
async function refused(m: ReturnType<typeof to>, say: RegExp, is: typeof Refused = Refused) {
  const was = await all()
  for (const write of [false, true])
    await assert.rejects(move(db, m, write, repo.fetch), (e: Error) => {
      assert.match(e.message, say)
      eq(e.constructor, is)
      return true
    })
  eq(await all(), was)
}
/** The same place of what was sent, over there. */
const next = (id: string, room = 's-02') => `5a-${room}-${id.split('-').at(-1)}`

test('it counts for the chapter, and everything its sender said stays', async () => {
  const theirs = shorter([2, 3])
  const id = await send(theirs)
  const was = await row(id)
  const m = to(id, theirs)
  // First only what would come of it.
  const before = await all()
  const said = await move(db, m, false, repo.fetch)
  eq(await all(), before)
  eq(said, [
    `  ${id}：5S s-02、s-03，-2f，Lin 交的，SHA-256 ${hash(theirs).slice(0, 12)}`,
    `    换成 5A s-02、s-03，-2f，照官方版改，SHA-256 ${hash(m.file).slice(0, 12)}`,
    `会换成：${next(id)}`,
    NOT_YET,
  ])
  eq((await move(db, m, true, repo.fetch)).slice(2), [`换好了：${next(id)}`])

  const is = await row(next(id))
  eq([is.owner, is.agent, is.kind, is.stage, is.chapter, is.rev, is.sent], [was.owner, was.agent, 'tas', 'waiting', '5A', 1, was.sent]) // prettier-ignore
  const { entry, ...rest } = is.d
  eq([entry.id, entry.chapter, entry.rooms, entry.frames, entry.on], [next(id), '5A', ['s-02', 's-03'], 2, undefined]) // prettier-ignore
  eq([entry.how, entry.how_en, entry.by], [HOW.how, HOW.how_en, ['Lin']])
  eq([rest.sender, rest.video, rest.lines], ['Lin', 'https://example.com/v', m.file.toString().split('\n').length]) // prettier-ignore
  eq(is.sha, hash(m.file))
  // What the simulator said was about the other file.
  const from = { id, chapter: '5S', sha: hash(theirs) }
  eq(is.log, [was.log[0], { at: is.log[1].at, what: 'moved', from }])
  const old = await row(id)
  eq([old.stage, old.rev, old.d, old.sha, old.body], ['withdrawn', 2, was.d, was.sha, was.body])
  eq(old.log.at(-1), { at: old.log.at(-1).at, what: 'moved', to: next(id) })

  // Whoever runs it in the real game has it once, by the new number, as soon as the simulator let it in as 5A.
  assert.match((await desk(db))[1], /^待审 1，退回 0，撤回 0$/)
  const dir = join(mkdtempSync(join(tmpdir(), 'atelier-moved-')), 'x')
  eq(await waiting(db, dir), ['没有待实机的文件。'])
  const passed = [{ at: '2030-01-05T00:00:00Z', what: 'passed', sim: 'nine-1' }]
  await db.query('update atelier_desk.submissions set log=log||$2::jsonb where id=$1', [next(id), JSON.stringify(passed)]) // prettier-ignore
  await waiting(db, dir)
  const [one, ...others] = JSON.parse(readFileSync(join(dir, '清单.json'), 'utf8'))
  eq([one.编号, one.章, one.换自, others.length], [next(id), '5A', { 编号: id, 章: '5S', 'SHA-256': hash(theirs) }, 0]) // prettier-ignore
  assert.ok(readFileSync(join(dir, '清单.txt'), 'utf8').includes(`编号：${next(id)}，交的是 5S，${id}\n`))

  await refused(m, new RegExp(`^${id} 已经换过了$`))
  await refused({ ...m, id: next(id) }, /已经换过了$/)
})

test('what its sender, a reviewer and everybody else see', async () => {
  const theirs = shorter([1, 2])
  const id = await send(theirs)
  const now = next(id, 's-01')
  await move(db, to(id, theirs), true, repo.fetch)
  const { items } = await ask<Mine>('Lin', 'submissions.json')
  eq(items.filter((e) => [id, now].includes(e.id)).map((e) => [e.id, e.stage, e.chapter, e.reason, e.simulated]), [[now, 'waiting', '5A', undefined, undefined]]) // prettier-ignore
  const url = `${ORIGIN}/api/next/submissions/${id}/sent.tas`
  const file = async (who: string, one: string) => {
    const res = await get(who, `submissions/${one}/file.tas`)
    return [res.status, res.ok && (await res.text())]
  }
  for (const who of ['Lin', 'Admin']) {
    for (const one of [id, now]) {
      const page = await ask<SentPage>(who, `submissions/${one}.json`)
      eq([page.id, page.chapter, page.moved_from], [now, '5A', { id, chapter: '5S', url }])
      eq([page.text, page.file!.sha256], [asFiveA(theirs), hash(asFiveA(theirs))])
    }
    eq([await file(who, id), await file(who, now)], [[200, theirs], [200, asFiveA(theirs)]]) // prettier-ignore
  }
  for (const who of ['Kai', ''])
    for (const one of [id, now]) {
      const status = who ? 404 : 401
      eq([(await get(who, `submissions/${one}.json`)).status, (await file(who, one))[0]], [status, status])
      eq((await get(who, one + '.json')).status, 404)
    }
  const { waiting } = await ask<Review>('Admin', 'review.json')
  eq(
    waiting.filter((e) => [id, now].includes(e.id)).map((e) => e.id),
    [now],
  )
  const list = await ask<Index>('', 'index.json?quick=1')
  eq([list.moved, JSON.stringify(list).includes(now)], [undefined, false])

  // The old number takes nothing more, and the same file does not come in twice.
  const form = { kind: 'tas', text: shorter([1, 2], 2), ...HOW, rev: 2 }
  eq(await no('Lin', 'submissions/' + id, form, 'PUT'), [409, `这一份换成 ${now}了，改那一份。`])
  const again = await get('Lin', 'submissions', { kind: 'tas', text: theirs, ...HOW })
  const { error } = (await again.json()) as Refusal
  eq([again.status, error.code, error.details.ids], [409, 'ALREADY_SENT', [now]])

  // Once it is public the old address leads there.
  await db.query(`update atelier_desk.submissions set log=log||'[{"what":"passed","sim":"nine-1","at":"2030-01-05T00:00:00Z"}]' where id=$1`, [now]) // prettier-ignore
  const c = { id: now, rooms: ['s-01'], frames: 1, into: 'official', on: 'official' }
  eq((await count(db, c, true, repo.fetch)).at(-1), '写好了。')
  eq((await ask<Index>('', 'index.json?quick=1')).moved, { [id]: now })
  const res = await get('', id + '.json')
  eq([res.status, res.headers.get('location')], [302, `/api/next/${now}.json`])
  const page = await ask<Page>('', now + '.json')
  eq([page.chapter, page.rooms, page.frames, page.person], ['5A', ['s-01'], 1, 'Lin'])
  assert.ok(!JSON.stringify(page).includes(id), 'what it was before is for its sender')

  // Taken back by the number its sender has, both files are gone, and the old number still leads there.
  const { rev } = await row(now)
  eq(await ask('Lin', `submissions/${id}/withdraw`, { rev }), { id })
  for (const one of [id, now]) {
    const { stage, sha, body, d, log } = await row(one)
    eq([stage, sha, body, Object.keys(d)], ['withdrawn', null, null, ['entry']])
    eq(Object.keys(d.entry).sort(), ['frames', 'rooms'])
    assert.ok(!/sim|reason/.test(JSON.stringify(log)))
    eq([(await file('Lin', one))[0], (await ask<SentPage>('Lin', `submissions/${one}.json`)).id], [404, now])
  }
  eq((await ask<Index>('', 'index.json?quick=1')).moved, undefined)
  // Then it can come in once more.
  await send(theirs)
})

test('the time in it was put right before: the link still has the file that was sent', async () => {
  const theirs = shorter([2, 3], 5)
  const [[kind, { frames }]] = Object.entries(times(split(theirs))) as [Kind, Timing][]
  const came = withTime(theirs, kind, frames + 1)!
  const id = await send(came)
  const time = { was: frames + 1, is: frames, sha: hash(came) }
  const log = [{ at: '2030-01-05T00:00:00Z', what: 'retimed', sim: 'nine-1', time }]
  await db.query('update atelier_desk.submissions set log=log||$2::jsonb,sha=$3,body=$4 where id=$1', [id, JSON.stringify(log), hash(theirs), gzipSync(theirs)]) // prettier-ignore
  await refused(to(id, came), /他后来又交过$/)
  await move(db, to(id, theirs), true, repo.fetch)
  const { moved_from, retimed } = await ask<SentPage>('Lin', `submissions/${next(id)}.json`)
  const res = await get('Lin', new URL(moved_from!.url).pathname)
  eq([await res.text(), res.headers.get('x-sha256'), retimed], [came, hash(came), undefined])
  const { rev } = await row(next(id))
  await ask('Lin', `submissions/${id}/withdraw`, { rev })
  for (const one of [id, next(id)]) assert.ok(!JSON.stringify((await row(one)).log).includes('sha'))
})

test('what is not made to count for it', async () => {
  const theirs = shorter([2, 3], 3)
  const id = await send(theirs)
  const m = to(id, theirs)
  // A room that the chapter does not play would be lost, and nobody else puts a key in.
  const more = shorter([2, 4], 3)
  const four = await send(more)
  await refused(to(four, more), /^换成的那份和他交的对不上：少了 s-04$/)
  await refused(to(id, theirs, asFiveA(shorter([2], 3))), /对不上：少了 s-03$/)
  const single = shorter([2], 6)
  await refused(to(await send(single), single, asFiveA(shorter([2, 3], 6))), /对不上：多了 s-03$/)
  await refused(to(id, theirs, asFiveA(shorter([2, 3], 4))), /对不上：按键不一样的 s-02、s-03$/)
  // Not what the site would take from anybody.
  await refused(to(id, theirs, FIVE_A), /^换成的那份网站不收：按键和 5A 的官方版一样/)
  await refused(to(id, theirs, asFiveA(theirs) + 'console kill\n'), /^换成的那份网站不收：/)
  await refused({ ...m, file: Buffer.from([0xff, 0xfe, 0x00]) }, /不是 UTF-8 的$/)
  // Made from what is no longer there.
  await refused({ ...m, sha: hash(FIVE_S).slice(0, 12) }, /他后来又交过$/)
  for (const sha of ['', hash(theirs).slice(0, 11), 'x'.repeat(12)])
    await refused({ ...m, sha }, /SHA-256，前 12 位以上$/)
  // Only these three, each for its own.
  for (const chapter of ['5B', '8A', '9', '5S', '', 'toString'])
    await refused({ ...m, chapter }, /^5S 不能换成 .*只有 5S 换 5A、8S 换 8A、9S 换 9$/)
  await refused({ ...m, id: '5s-nope' }, /^交来的里没有 5s-nope$/)
  const lead = { kind: 'lead', chapter: '5S', rooms: ['s-01'], ...HOW }
  await refused({ ...m, id: (await ask<{ id: string }>('Lin', 'submissions', lead)).id }, /是线索，不换$/)
  const set = (stage: string) =>
    db.query(`update atelier_desk.submissions set stage=$2,listed=case when $2='listed' then now() end where id=$1`, [id, stage]) // prettier-ignore
  for (const [stage, say] of [
    ['returned', /退回了/],
    ['withdrawn', /撤回了/],
    ['listed', /已经公开了/],
  ] as const) {
    await set(stage)
    await refused(m, say)
  }
  await set('waiting')
  // It was public before.
  const { log } = await row(id)
  await db.query('update atelier_desk.submissions set log=$2 where id=$1', [id, JSON.stringify([{ at: log[0].at, what: 'listed' }, ...log])]) // prettier-ignore
  await refused(m, /公开过，不换$/)
  await db.query('update atelier_desk.submissions set log=$2 where id=$1', [id, JSON.stringify(log)])

  // GitHub does not answer: that is not about the file.
  repo.down = true
  await refused(m, /官方仓库这会儿连不上/, Away)
  repo.down = false
  // The chapter has these keys by now.
  await move(db, m, true, repo.fetch)
  await db.query("update atelier_desk.submissions set stage='listed',listed=now() where id=$1", [next(id)])
  await db.query("update atelier_desk.submissions set owner='Kai' where id=any($1)", [[id, next(id)]])
  await refused(to(await send(theirs), theirs), /^换成的那份网站不收：这处已经收过了，按键一模一样/)
})

test('the command line, and what it says when nobody answers', async () => {
  const theirs = shorter([1, 3], 4)
  const id = await send(theirs)
  const dir = mkdtempSync(join(tmpdir(), 'atelier-moved-'))
  const at = (...path: string[]) => join(dir, ...path)
  writeFileSync(at('5A new.tas'), asFiveA(theirs))
  // Official files are read from here, so nothing is asked of the real repository.
  for (const { sha } of repo.commits) {
    mkdirSync(at('official', sha), { recursive: true })
    for (const path of ['5A.tas', '5S.tas']) writeFileSync(at('official', sha, path), repo.at(sha, path)!)
  }
  const run = (more: object, ...args: string[]) => {
    const { stdout, stderr, status } = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'scripts/next.ts', ...args, '--extra', dir],
      { encoding: 'utf8', env: { ...process.env, ...more } },
    )
    return { said: stdout.trim().split('\n'), error: stderr.trim(), status }
  }
  const args = ['move', id, '5A', at('5A new.tas'), hash(theirs)]
  const here = { DATABASE_URL: env.url }
  const dry = run(here, ...args, '--online')
  eq([dry.status, dry.error, dry.said.slice(-2)], [0, '', [`会换成：${next(id, 's-01')}`, NOT_YET]])
  // For writing it takes the address of the administrator.
  const none = run(here, ...args, '--write', '--online')
  eq([none.status, none.error], [1, '没有写：改交来的内容要用管理账号，这台电脑上没有'])
  writeFileSync(at('db.json'), JSON.stringify({ url: env.url }))
  const wrong = run(here, ...args.slice(0, 4), '0'.repeat(64), '--write', '--online')
  eq([wrong.status, /^没有写：.*他后来又交过$/.test(wrong.error)], [1, true])
  eq(run(here, ...args.slice(0, 4), '--online').error, '没有写：要写明编号、换成哪一章、换成的那份文件、他交的那份的 SHA-256') // prettier-ignore
  eq(run(here, 'move', id, '5A', at('nope'), hash(theirs)).error, `没有写：没有 ${at('nope')}`)

  // Nobody is there: a program that reads this tries again later. The other commands say what they said before.
  const away = { DATABASE_URL: '' }
  writeFileSync(at('online.json'), JSON.stringify({ url: 'postgres://127.0.0.1:1/z' }))
  const lost = run(away, ...args, '--write', '--online')
  eq([lost.status, /^没连上：连不上线上库/.test(lost.error), lost.error.includes('没有写')], [1, true, false])
  assert.match(run(away, 'desk', '--online').error, /^没有写：连不上线上库/)
  eq((await row(id)).stage, 'waiting')

  const done = run(here, ...args, '--write', '--online')
  eq([done.status, done.error, done.said.filter((s) => s.startsWith('换好了：'))], [0, '', [`换好了：${next(id, 's-01')}`]]) // prettier-ignore
  eq((await row(next(id, 's-01'))).stage, 'waiting')
})

test('whoever gives the account up leaves neither of the two files', async () => {
  const theirs = shorter([1], 5)
  const id = await send(theirs)
  await move(db, to(id, theirs), true, repo.fetch)
  eq(await ask('Lin', 'me/close', { confirm: true }), { ok: true })
  for (const one of [id, next(id, 's-01')]) {
    const { stage, sha, body, d } = await row(one)
    eq([stage, sha, body, Object.keys(d.entry).sort()], ['withdrawn', null, null, ['frames', 'rooms']])
  }
})
