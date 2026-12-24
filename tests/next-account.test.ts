// The account beyond signing in: tokens for programs, two accounts made one, and what only administrators
// see and change. Then what the site says about itself, held against the addresses it really has.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { LIMITS, type Admin, type Me, type NewToken, type Refusal, type Tokens } from '../next/desk.js'
import { users } from '../scripts/fixtures.js'
import { local } from '../scripts/local.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { fill } from './next-site.js'
import { match, redirects, rewrites } from './serve.js'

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

test('a failure can be looked up, a refusal is not one, and neither says what somebody wrote', async (t) => {
  await calm()
  t.mock.method(console, 'error', () => {})
  const boss = await person({ role: 'admin' })
  await db.query('delete from atelier.errors')
  await no(send(NOBODY, 'admin.json'), 401, /登录/)
  await db.query("update atelier_desk.state set mode='paused'")
  await no(send(boss, 'submissions', lead('暂停的时候也想交')), 503, /暂停/)
  await db.query("update atelier_desk.state set mode='open'")
  eq((await ok<Admin>(send(boss, 'admin.json'))).failures, [])
  await db.query("alter table atelier_desk.submissions add constraint broken check(kind='tas') not valid")
  const res = await send(boss, 'submissions', lead('zqwritten 数据库坏在半路'))
  await db.query('alter table atelier_desk.submissions drop constraint broken')
  eq(res.status, 503)
  const { failures } = await ok<Admin>(send(boss, 'admin.json'))
  eq(failures.length, 1)
  eq([failures[0].code, failures[0].times], ['TEMPORARILY_UNAVAILABLE 23514', 1])
  eq(failures[0].request_id, res.headers.get('x-request-id'))
})

/* ---------- what the site says about itself ---------- */
test('the description has every address a program can use, and no other', async () => {
  const spec = (await (await app.request('/openapi.json')).json()) as {
    servers: { url: string }[]
    paths: Record<string, Record<string, { security: unknown[] }>>
  }
  eq(spec.servers[0].url, ORIGIN + '/api/next')
  const described = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`),
  )
  /** For somebody at a browser: a token gets nothing there. */
  const pages = /^(GET|POST) \/(me|login|review|tokens|admin)\b|\/decision$/
  const real = app.routes
    .filter((r) => r.path.startsWith('/api/next/') && r.method !== 'ALL')
    .map(({ method, path }) => {
      const plain = path
        .slice('/api/next'.length)
        .replace(
          /:(\w+)\{(.*?)\}(?=\/|$)/g,
          (_, name, rule) => `{${name}}${/json\$?$/.test(rule) && !/zip/.test(rule) ? '.json' : ''}`,
        )
        .replace(/:(\w+)/g, '{$1}')
        .replace(/^\/(chapters|history)\/\{chapter\}$/, '/$1/{chapter}.json')
      return `${method} ${plain}`
    })
    .filter((r) => !pages.test(r))
  eq([...new Set(real)].sort(), described.sort())
  for (const path of [
    '/index.json',
    '/rooms.json',
    '/updates.json',
    '/chapters/3b.json',
    '/history/3b.json',
    '/official.json',
    '/official/any.json',
    '/archive/index.json',
    '/2b-r-01.json',
  ])
    eq((await app.request('/api/next' + path)).status, 200, path)
})

test('the guide for programs says what is true', async () => {
  for (const file of ['/join.txt', '/join.zh.txt']) {
    const res = await app.request(file)
    const text = await res.text()
    assert.match(res.headers.get('content-type')!, /text\/plain/)
    assert.doesNotMatch(text, /\/api\/v1\/|\/next#|\/settings\/agents/)
    for (const word of [
      'Bearer',
      'submissions',
      'archive/index.json',
      '#tokens',
      '/openapi.json',
      'Retry-After',
    ])
      assert.ok(text.includes(word), `${file} without ${word}`)
    assert.match(text, /human TAS repository|人类 TAS 仓库/)
    // Every address in it answers. Those with a hole in them are tried with something that is there.
    for (const [, path] of text.matchAll(/GET http:\/\/localhost:5179(\/\S*?json)/g))
      if (!/[<]/.test(path) && !path.includes('submissions')) eq((await app.request(path)).status, 200, path)
    // The two forms are what the site takes.
    const kai = await person()
    const forms = [...text.matchAll(/^\s*(\{"kind".*\})$/gm)].map((m) => JSON.parse(m[1]))
    eq(
      forms.map((f) => f.kind),
      ['tas', 'lead'],
    )
    const [tas, note] = forms
    await ok(send(kai, 'submissions', { ...tas, text: faster('4B', file === '/join.txt' ? 0 : 1) }), 201)
    await ok(send(kai, 'submissions', { ...note, chapter: '3B', rooms: ['r-01'], how: '人再高一点就接得上', by: 'X' }), 201) // prettier-ignore
  }
  const res = await app.request('/api/next/index.json?quick=1')
  assert.match(res.headers.get('link')!, /<http:\/\/localhost:5179\/join\.txt>; rel="help"/)
})

test('addresses lead where vercel.json says', () => {
  for (const path of ['/next', '/next/', '/next/x', '/next/x/y', '/next/index.html'])
    eq(match(redirects, path), { to: '/', permanent: true }, path)
  // Who had the page open that said the site is moving.
  eq(match(redirects, '/moving.html'), { to: '/', permanent: false })
  for (const path of ['/', '/nextdoor', '/api/next/index.json', '/c/c_0123456789ab', '/assets/next/x'])
    eq(match(redirects, path), undefined, path)
  const page = [
    '/me',
    '/c/c_0123456789ab',
    '/moderation',
    '/settings/agents',
    '/login-error',
    '/old.html',
    '/submit',
  ]
  for (const path of page) eq(match(rewrites, path)?.to, '/index.html', path)
  const api = [
    'api/v1/candidates/x',
    'api/auth/callback',
    'api/next/archive/index.json',
    'join.txt',
    'openapi.json',
  ]
  for (const path of api) eq(match(rewrites, '/' + path)?.to, '/api?__route=' + path)
  eq(match(rewrites, '/assets/gone.js'), undefined, 'a file that is not there is not a page')
})
