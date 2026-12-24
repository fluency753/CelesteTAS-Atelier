// The account beyond signing in: tokens for programs, two accounts made one, and what only administrators
// see and change.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITS, type Admin, type Me, type NewToken, type Refusal, type Tokens } from '../next/desk.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { fill } from './next-site.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const ORIGIN = 'http://localhost:5179'
const env = await local(55698)
after(() => env.stop())
const { repo, faster } = await fill(env.db)
const db = env.db.pool
const app = makeApp(env.db, ORIGIN, users, repo.fetch)

type Who = { id: string; cookie?: string; token?: string }
const NOBODY: Who = { id: '' }
async function send(who: Who, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  return app.request(path[0] === '/' ? path : '/api/next/' + path, {
    method,
    headers: {
      ...(who.cookie && { cookie: who.cookie, origin: ORIGIN }),
      ...(who.token && { authorization: 'Bearer ' + who.token }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}
async function ok<T>(answer: Promise<Response>, status = 200) {
  const res = await answer
  const text = await res.text()
  eq(res.status, status, text.slice(0, 300))
  assert.match(res.headers.get('cache-control')!, /no-store/)
  return JSON.parse(text) as T
}
/** Refused, and in a sentence. */
async function no(answer: Promise<Response>, status: number, say: RegExp) {
  const res = await answer
  const { error } = (await res.json()) as Refusal
  eq(res.status, status, JSON.stringify(error))
  assert.match(error.details.say ?? '', say)
}
let made = 0
/** A new account with a session, put there directly. */
async function person(account: object = {}, session: object = {}): Promise<Who & { cookie: string }> {
  const id = 'p_' + ++made
  const secret = uid('s')
  const expires = new Date(Date.now() + 86400e3).toISOString()
  await env.db.tx(true, (d) => {
    d.put('accounts', { id, name: 'Person-' + made, role: 'contributor', admitted: false, ...account })
    d.put('tokens', { id: hash(secret), owner: id, method: 'password', expires, ...session })
  })
  return { id, cookie: 'atelier=' + secret }
}
const account = (id: string) => env.db.tx(false, (d) => d.get('accounts', id))
const calm = () => db.query('delete from atelier.quotas')
const lead = (how: string) => ({ kind: 'lead', chapter: '2B', rooms: ['r-03'], how, by: 'Model X' })

test('a token sends things in for its owner, and does nothing else', async () => {
  const kai = await person()
  eq(await ok<Tokens>(send(kai, 'tokens.json')), { items: [] })
  const one = await ok<NewToken>(send(kai, 'tokens', { name: ' Opus 5.6 ', days: 30 }), 201)
  assert.match(one.secret, /^at_[\w-]{43}$/)
  const days = (Date.parse(one.expires) - Date.now()) / 86400e3
  assert.ok(days > 29.9 && days < 30.1)
  const { items } = await ok<Tokens>(send(kai, 'tokens.json'))
  eq(items, [
    { ...items[0], id: one.id, name: 'Opus 5.6', prefix: one.secret.slice(0, 10), expires: one.expires },
  ])
  // Only its hash is kept.
  const { rows } = await db.query('select t::text as t from atelier.tokens t where agent=$1', [one.id])
  assert.ok(rows.length === 1 && !rows[0].t.includes(one.secret) && rows[0].t.includes(hash(one.secret)))

  const tool: Who = { id: kai.id, token: one.secret }
  const sent = await ok<{ id: string }>(send(tool, 'submissions', lead('人再高一点就接得上')), 201)
  const file = { kind: 'tas', text: faster('3B'), how: '早 1 帧起跳', by: 'Model X' }
  await ok(send(tool, 'submissions', file), 201)
  eq((await ok<{ agent: string }>(send(kai, `submissions/${sent.id}.json`))).agent, 'Opus 5.6')
  // It can not look after tokens, rename its owner, or see what administrators see.
  await no(send(tool, 'tokens.json'), 403, /自己在网页上/)
  await no(send(tool, 'tokens', { name: 'Another', days: 30 }), 403, /自己在网页上/)
  await no(send(tool, `tokens/${one.id}/revoke`, {}), 403, /自己在网页上/)
  await no(send(tool, 'me', { name: 'Renamed' }), 403, /自己在网页上/)
  const boss = await person({ role: 'admin' })
  const { secret } = await ok<NewToken>(send(boss, 'tokens', { name: 'Tool', days: 1 }), 201)
  for (const path of ['admin.json', 'review.json'])
    assert.ok([403, 404].includes((await send({ id: '', token: secret }, path)).status), path)
  await no(
    send({ id: '', token: secret }, 'admin/' + kai.id, { action: 'admit', reason: '放宽一点', rev: 1 }),
    404,
    /没有这一页/,
  )

  // Somebody else can neither see nor stop it. Its owner can, twice if they like.
  const mira = await person()
  eq(await ok<Tokens>(send(mira, 'tokens.json')), { items: [] })
  await no(send(mira, `tokens/${one.id}/revoke`, {}), 404, /没有这个令牌/)
  eq((await send(tool, 'submissions.json')).status, 200)
  for (let n = 0; n < 2; n++) await ok(send(kai, `tokens/${one.id}/revoke`, {}))
  await no(send(tool, 'submissions.json'), 401, /作废/)
  eq(await ok<Tokens>(send(kai, 'tokens.json')), { items: [] })
})

test('what a token has to be called, how long it lasts, and how many there are', async () => {
  await calm()
  const kai = await person()
  for (const name of [undefined, '', '  ', 5, 'x'.repeat(LIMITS.token[1] + 1), 'a\u202eb', 'C:\\Users\\x'])
    await no(send(kai, 'tokens', { name, days: 30 }), 422, /名字|不能写/)
  for (const days of [undefined, 0, -1, 366, 1.5, '30'])
    await no(send(kai, 'tokens', { name: 'Opus', days }), 422, /天/)
  for (let n = 0; n < 10; n++) await ok(send(kai, 'tokens', { name: 'T' + n, days: 1 }), 201)
  await no(send(kai, 'tokens', { name: 'One more', days: 1 }), 409, /已经有 10 个/)
  const [first] = (await ok<Tokens>(send(kai, 'tokens.json'))).items
  await ok(send(kai, `tokens/${first.id}/revoke`, {}))
  await ok(send(kai, 'tokens', { name: 'One more', days: 1 }), 201)
  await no(send(await person({ suspended: true }), 'tokens', { name: 'Opus', days: 1 }), 403, /停用/)
  await no(send(NOBODY, 'tokens', { name: 'Opus', days: 1 }), 401, /登录/)
  const elsewhere = await app.request('/api/next/tokens', {
    method: 'POST',
    headers: { cookie: kai.cookie, origin: 'https://evil.example', 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Opus', days: 1 }),
  })
  eq(elsewhere.status, 403)
})

const auth = (who: Who, body: object) => send(who, '/api/auth/password', body)
const cookieOf = (res: Response) => res.headers.getSetCookie()[0].split(';')[0]
test('somebody who came by Discord gets a user name, or joins the account that has one', async () => {
  await calm()
  const discord = (age: number) => {
    const time = new Date(Date.now() - age * 60e3).toISOString()
    return person({ provider: hash('discord:' + ++made) }, { method: 'discord', time })
  }
  const me = async (who: Who) => {
    const said = await ok<Me>(send(who, 'me.json'))
    return said.signed_in && [said.password, said.discord, said.fresh]
  }
  // Without a sign-in that is just a few minutes old the pages ask for one, and so does the server.
  const old = await discord(11)
  eq(await me(old), [false, true, false])
  const name = { username: 'yq-first', password: 'zqpassword-first' }
  eq((await auth(old, { mode: 'link', ...name })).status, 401)
  const fresh = await discord(1)
  eq(await me(fresh), [false, true, true])
  const linked = await auth(fresh, { mode: 'link', ...name })
  eq(linked.status, 200)
  eq(await me({ id: '', cookie: cookieOf(linked) }), [true, true, false])

  const second = { username: 'yq-second', password: 'zqpassword-second' }
  const registered = await auth(NOBODY_HERE, { mode: 'register', ...second })
  eq(await me({ id: '', cookie: cookieOf(registered) }), [true, false, false])
  const visitor = await discord(1)
  const merged = await auth(visitor, { mode: 'merge', ...second, keep: 'password', confirm: true })
  eq(merged.status, 200)
  eq(await me({ id: '', cookie: cookieOf(merged) }), [true, true, false])
  const gone = await account(visitor.id)
  eq([gone.retired, gone.suspended, gone.provider], [true, true, undefined])
})
/** The form to register asks for the page it comes from, too. */
const NOBODY_HERE: Who = { id: '', cookie: 'none=1' }

test('administrators look after the accounts, and nobody after their own', async () => {
  await calm()
  const [boss, second, kai] = [
    await person({ role: 'admin' }),
    await person({ role: 'admin' }),
    await person(),
  ]
  const list = async (who = boss) => ok<Admin>(send(who, 'admin.json'))
  const change = async (who: Who, id: string, action: string, more: object = {}) =>
    send(who, 'admin/' + id, { action, reason: '老朋友，放宽一点', rev: (await account(id)).rev, ...more })
  const { accounts, database } = await list()
  const one = accounts.find((a) => a.id === kai.id)!
  eq(
    [one.reviewer, one.suspended, one.admitted, one.retired, one.mine, one.sent],
    [false, false, false, false, false, 0],
  )
  eq(accounts.find((a) => a.id === boss.id)!.mine, true)
  assert.ok(database.bytes > 1e6 && database.budget > database.bytes)
  for (const secret of ['provider', 'credentials', 'verifier', 'recovery'])
    assert.ok(!JSON.stringify(accounts).includes(`"${secret}"`), secret)

  for (const who of [
    kai,
    await person({ role: 'moderator' }),
    await person({ role: 'admin', suspended: true }),
  ]) {
    await no(send(who, 'admin.json'), 404, /没有这一页/)
    const res = await change(who, kai.id, 'admit')
    assert.ok([403, 404].includes(res.status))
  }
  eq((await send(NOBODY, 'admin.json')).status, 401)

  await ok(change(boss, kai.id, 'admit'))
  eq((await account(kai.id)).admitted, true)
  await ok(change(boss, kai.id, 'suspend'))
  await no(send(kai, 'submissions', lead('停用以后还想交')), 403, /停用/)
  await no(change(boss, kai.id, 'admin', { confirm: true }), 409, /先恢复/)
  await ok(change(second, kai.id, 'resume'))
  await no(change(boss, kai.id, 'admin'), 422, /确认/)
  await ok(change(boss, kai.id, 'admin', { confirm: true }))
  eq((await list(kai)).accounts.find((a) => a.id === kai.id)!.reviewer, true)
  await no(change(second, kai.id, 'contributor'), 422, /确认/)
  await ok(change(second, kai.id, 'contributor', { confirm: true }))
  eq((await send(kai, 'admin.json')).status, 404)

  // Not on their own account, not on one that somebody changed meanwhile, not without a reason.
  await no(change(boss, boss.id, 'contributor', { confirm: true }), 403, /另一位/)
  await no(change(boss, kai.id, 'suspend', { rev: 1 }), 412, /刚刚有人改过/)
  await no(change(boss, kai.id, 'suspend', { reason: ' ' }), 422, /原因/)
  await no(
    send(boss, 'admin/p_none', { action: 'suspend', reason: '没有这个人', rev: 1 }),
    404,
    /没有这个账号/,
  )
  // The old site could do more to accounts, and to other things. None of that goes through here.
  for (const action of ['trust', 'moderator', 'purge', 'approve', undefined])
    await no(change(boss, kai.id, action as string), 422, /action/)

  const { changes } = await list()
  eq(
    changes.slice(0, 5).map((c) => c.action),
    ['contributor', 'admin', 'resume', 'suspend', 'admit'],
  )
  eq([changes[0].by, changes[0].account, changes[0].reason], [(await account(second.id)).name, (await account(kai.id)).name, '老朋友，放宽一点']) // prettier-ignore
})
