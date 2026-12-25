import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { local, migrate } from '../scripts/local.js'
import handler from '../api/index.js'
import { hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { oldRoutes } from '../server/old.js'

test('AT28 production function: clean catalogue, trusted origin, rewrites, demo excluded', async (t) => {
  const env = await local(55676)
  t.after(() => env.stop())
  const connection = new URL(env.url)
  process.env.PGPASSWORD = decodeURIComponent(connection.password)
  connection.password = ''
  process.env.DATABASE_URL = connection.href
  process.env.NODE_ENV = 'production'
  process.env.PUBLIC_ORIGIN = 'https://atelier.example'
  assert.throws(() => makeApp(env.db, 'http://localhost:5173', ['Lin']))
  assert.throws(() => makeApp(env.db, 'https://atelier.example', undefined, undefined, oldRoutes))
  const request = (path: string, init?: RequestInit) =>
    handler.fetch(new Request('https://alias.example/api?__route=' + path, init))
  for (const path of ['join.txt', 'join.zh.txt'])
    assert.match(await (await request(path)).text(), /https:\/\/atelier.example\/api\/next\/index\.json/)
  assert.equal(
    (await (await request('openapi.json')).json()).servers[0].url,
    'https://atelier.example/api/next',
  )
  assert.equal((await request('api/auth/local', { method: 'POST', body: '{}' })).status, 404)
  assert.equal((await request('api/next/index.json')).status, 503, 'nothing was put there yet')

  await t.test(
    'The old interface is closed, for reading and for writing, and says where things went',
    async () => {
      const before = await env.db.tx(false, (d) => d.revision)
      const answers = [
        ...[
          'meta',
          'projects',
          'opportunities',
          'me',
          'admin/stats',
          'candidates/c_1/file.tas',
          'nothing',
        ].map((path) => request('api/v1/' + path)),
        ...['candidates', 'moderation', 'me/agents', 'admin/import'].map((path) =>
          request('api/v1/' + path, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer at_whatever' },
            body: '{}',
          }),
        ),
        request('api/v1/candidates/c_1/reviews/me', { method: 'PUT', body: 'not JSON' }),
        request('api/v1/comments/a_1', { method: 'DELETE' }),
      ]
      for (const res of await Promise.all(answers)) {
        assert.equal(res.status, 410)
        const { error } = (await res.json()) as any
        assert.deepEqual([error.code, error.retryable], ['GONE', false])
        assert.match(error.details.say, /旧版已经关闭/)
        assert.equal(error.details.send, 'POST https://atelier.example/api/next/submissions')
        assert.equal(error.details.archive, 'https://atelier.example/api/next/archive/index.json')
      }
      assert.equal(await env.db.tx(false, (d) => d.revision), before)
      const { n } = (await env.db.pool.query('select count(*)::int as n from atelier.quotas')).rows[0]
      assert.equal(n, 0, 'nothing is counted or written for it')
    },
  )

  await env.db.pool.query("update atelier_desk.state set mode='paused'")
  /** Whose session it is, and what the site says about them. Nobody once it is not valid any more. */
  type Session = { signed_in: boolean; reviewer: boolean; password: boolean; discord: boolean }
  const whose = async (cookie: string, answer: Response) => {
    assert.equal(answer.status, 200)
    const said = (await answer.json()) as Session
    const user = await env.db.tx(false, (d) => {
      const token = d.find('tokens', hash(cookie.split('=')[1]))
      return token && d.get('accounts', token.owner)
    })
    // The row of a session that is over goes with the next one that begins.
    if (!user) assert.equal(said.signed_in, false)
    for (const secret of ['provider', 'credentials']) assert.ok(!JSON.stringify(said).includes(secret))
    if (said.signed_in) assert.equal(said.reviewer, user!.role === 'admin')
    return { ...said, user: user! }
  }

  await t.test('First and subsequent sign-ins require explicit, audited database role grants', async (t) => {
    const { db } = env
    process.env.DISCORD_CLIENT_ID = ' 1234567890123456789\n'
    process.env.DISCORD_CLIENT_SECRET = ' test-only\n'
    const site = makeApp(db, 'https://atelier.example')
    let subject = '10001'
    t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      assert.match(headers.get('User-Agent') || '', /^DiscordBot \(https:\/\/atelier.example, /)
      assert.equal(init.redirect, 'error')
      if (url === 'https://discord.com/api/v10/oauth2/token') {
        assert.equal(init.method, 'POST')
        assert.equal(headers.get('Content-Type'), 'application/x-www-form-urlencoded')
        assert.equal(
          headers.get('Authorization'),
          'Basic ' + Buffer.from('1234567890123456789:test-only').toString('base64'),
        )
        assert.deepEqual(Object.fromEntries(new URLSearchParams(String(init.body))), {
          code: 'demo',
          grant_type: 'authorization_code',
          redirect_uri: 'https://atelier.example/api/auth/callback',
        })
        return Response.json({ access_token: 'fixture' })
      }
      assert.equal(url, 'https://discord.com/api/v10/users/@me')
      assert.equal(headers.get('Authorization'), 'Bearer fixture')
      return Response.json({ id: subject })
    })
    async function login(id: string) {
      subject = id
      const redirect = await site.request('https://atelier.example/api/auth/login')
      const params = new URL(redirect.headers.get('location')!).searchParams
      const state = params.get('state')
      assert.equal(params.get('client_id'), '1234567890123456789')
      assert.equal(params.get('redirect_uri'), 'https://atelier.example/api/auth/callback')
      assert.equal(params.get('scope'), 'identify')
      const auth = await site.request(`https://atelier.example/api/auth/callback?code=demo&state=${state}`, {
        headers: { cookie: redirect.headers.get('set-cookie')!.split(';')[0] },
      })
      assert.equal(auth.status, 302)
      return auth.headers
        .getSetCookie()
        .find((x) => x.startsWith('atelier='))!
        .split(';')[0]
    }
    const look = async (cookie: string) =>
      whose(cookie, await site.request('/api/next/me.json', { headers: { cookie } }))
    async function me(cookie: string) {
      const { signed_in, user } = await look(cookie)
      assert.equal(signed_in, true)
      return user
    }
    const first = await login('10001'),
      second = await login('10002')
    const ids = await Promise.all([me(first), me(second)])
    assert.ok(ids.every((u) => u.role === 'contributor' && !u.admitted))
    const initialize = (id: string) => db.pool.query('select atelier.bootstrap_admin($1)', [id])
    await assert.rejects(initialize('unregistered'), /ACTIVE_ACCOUNT_REQUIRED/)
    const race = await Promise.allSettled(ids.map((u) => initialize(u.id)))
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1)
    const winner = race.findIndex((x) => x.status === 'fulfilled')
    const [owner, member] = winner ? [second, first] : [first, second]
    const initial = await me(owner),
      other = await me(member)
    assert.equal(initial.role, 'admin')
    assert.equal(other.role, 'contributor')
    assert.equal(initial.admitted, true)
    await migrate(db)
    await assert.rejects(initialize(other.id), /ADMIN_ALREADY_INITIALIZED/)
    assert.equal((await me(await login(winner ? '10002' : '10001'))).role, 'admin')
    async function change(cookie: string, target: any, action: string, confirm = true) {
      return site.request('/api/next/admin/' + target.id, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json', origin: 'https://atelier.example' },
        body: JSON.stringify({ action, rev: target.rev, reason: 'Role rotation', confirm }),
      })
    }
    assert.equal((await change(member, other, 'admin')).status, 404)
    assert.equal((await change(owner, initial, 'contributor')).status, 403)
    // The first administrator is not a keeper by that alone: a command says who is.
    assert.equal((await change(owner, other, 'admin')).status, 403)
    const keep = (id: string) =>
      db.pool.query('with gone as (delete from atelier_desk.keepers) insert into atelier_desk.keepers values ($1)', [id]) // prettier-ignore
    await keep(initial.id)
    assert.equal((await change(owner, other, 'admin', false)).status, 422)
    assert.equal((await change(owner, other, 'admin')).status, 200)
    assert.equal((await me(member)).role, 'admin')
    assert.equal((await change(owner, other, 'contributor')).status, 412)
    assert.equal((await change(member, initial, 'contributor')).status, 403)
    await keep(other.id)
    assert.equal((await change(member, initial, 'contributor')).status, 200)
    assert.equal((await site.request('/api/next/admin.json', { headers: { cookie: owner } })).status, 404)
    assert.equal((await site.request('/api/next/admin.json', { headers: { cookie: member } })).status, 200)
    const events = await db.tx(false, (d) => d.rows('events').sort((a, b) => a.seq - b.seq))
    assert.deepEqual(
      events.map((e) => e.action),
      ['bootstrap_admin', 'admin', 'contributor'],
    )
    assert.equal(events[1].previous_role, 'contributor')
    assert.ok(events.every((e) => !e.public))
    const credentials = { username: '一起协作', password: 'local-password-fixture' }
    async function password(mode: string, session?: string) {
      return site.request('/api/auth/password', {
        method: 'POST',
        headers: {
          origin: 'https://atelier.example',
          'Content-Type': 'application/json',
          cookie: session || '',
        },
        body: JSON.stringify({ mode, ...credentials }),
      })
    }
    const linked = await password('link', member)
    assert.equal(linked.status, 200)
    assert.equal((await look(member)).signed_in, false)
    const loggedIn = await password('login')
    const viaPassword = await me(loggedIn.headers.get('set-cookie')!.split(';')[0])
    assert.equal(viaPassword.id, other.id)
    assert.equal(viaPassword.role, 'admin')
    assert.equal((await me(await login(winner ? '10001' : '10002'))).id, viaPassword.id)
    assert.equal(await db.tx(false, (d) => d.data.accounts.size), 2)
    for (const keep of ['password', 'discord']) {
      const username = '归并-' + keep
      const discordCookie = await login(keep === 'password' ? '10003' : '10004')
      const discordId = (await me(discordCookie)).id
      const post = async (mode: string, cookie = '', password = 'test-only-synthetic') =>
        site.request('/api/auth/password', {
          method: 'POST',
          headers: { origin: 'https://atelier.example', 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            mode,
            username,
            password,
            ...(mode === 'merge' ? { keep, confirm: true } : {}),
          }),
        })
      const registered = await post('register')
      const cookie = registered.headers.get('set-cookie')!.split(';')[0]
      const passwordId = (await me(cookie)).id
      const preferred = keep === 'password' ? passwordId : discordId
      assert.equal((await post('merge', discordCookie, 'other-test-password')).status, 401)
      assert.equal((await post('merge', cookie)).status, 403)
      assert.equal((await post('merge', discordCookie)).status, 200)
      assert.equal((await look(cookie)).signed_in, false)
      assert.equal((await look(discordCookie)).signed_in, false)
      const passwordSession = (await post('login')).headers.get('set-cookie')!.split(';')[0]
      assert.equal((await me(passwordSession)).id, preferred)
      const { password, discord } = await look(passwordSession)
      assert.deepEqual([password, discord], [true, true])
      assert.equal((await me(await login(keep === 'password' ? '10003' : '10004'))).id, preferred)
      assert.equal((await me(passwordSession)).role, 'contributor')
    }
  })
  await t.test(
    'OAuth failures distinguish provider stages and never echo callback or provider data',
    async (t) => {
      const site = makeApp(env.db, 'https://atelier.example')
      const logs: unknown[] = []
      t.mock.method(console, 'warn', (...args: unknown[]) => logs.push(args))
      let scenario = ''
      const fetchMock = t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (scenario === 'network') throw Error('private-provider-data')
        if (scenario === 'profile' && url.endsWith('/token'))
          return Response.json({ access_token: 'private-bearer' })
        if (scenario === 'bad_response') return new Response('non-JSON')
        const status = scenario === 'profile' ? 403 : scenario === 'rate_limited' ? 429 : 400
        return Response.json({ error: scenario, error_description: 'private-provider-data' }, { status })
      })
      const start = await site.request('/api/auth/login')
      const state = new URL(start.headers.get('location')!).searchParams.get('state')!
      const cookie = start.headers.get('set-cookie')!.split(';')[0]
      const callback = (params: string, accept = 'application/json') =>
        site.request('/api/auth/callback?' + params, { headers: { cookie, accept } })
      assert.equal((await callback('code=private-code&state=wrong')).status, 401)
      assert.equal((await callback('error=access_denied&state=' + state)).status, 401)
      assert.equal(fetchMock.mock.callCount(), 0)
      const params = 'code=private-code&state=' + state
      for (const [failure, stage, reason, status, retryable] of [
        ['invalid_client', 'token', 'invalid_client', 400, false],
        ['invalid_grant', 'token', 'invalid_grant', 400, false],
        ['private-provider-data', 'token', 'rejected', 400, false],
        ['rate_limited', 'token', 'rate_limited', 429, true],
        ['bad_response', 'token', 'bad_response', 200, false],
        ['network', 'token', 'network', undefined, true],
        ['profile', 'profile', 'rejected', 403, false],
      ] as const) {
        scenario = failure
        const response = await callback(params)
        assert.equal(response.status, 503)
        const body = (await response.json()) as any
        assert.equal(body.error.details.stage, stage)
        assert.equal(body.error.details.reason, reason)
        assert.equal(body.error.details.upstream_status, status)
        assert.equal(body.error.retryable, retryable)
        assert.equal(body.request_id, response.headers.get('x-request-id'))
        assert.doesNotMatch(JSON.stringify(body), /private-|test-only|oauth_/)
      }
      scenario = 'invalid_client'
      const page = await callback(params, 'text/html,application/xhtml+xml')
      assert.equal(page.status, 303)
      const destination = page.headers.get('location')!
      assert.equal(destination, 'https://atelier.example/#login-invalid_client')
      // An administrator finds the kind of failure, and nothing else of it.
      const id = page.headers.get('x-request-id')
      const { rows } = await env.db.pool.query('select code from atelier.errors where request_id=$1', [id])
      assert.deepEqual(rows, [{ code: 'AUTH_UNAVAILABLE token invalid_client 400' }])
      const all = (await env.db.pool.query('select code from atelier.errors')).rows
      assert.doesNotMatch(JSON.stringify([logs, destination, all]), /test-only|private-|oauth_/)
    },
  )
  await t.test(
    'Password signup, session revocation and one-time recovery through production rewrites',
    async () => {
      const post = async (body: Record<string, string>, cookie = '', origin = 'https://atelier.example') =>
        request('api/auth/password', {
          method: 'POST',
          headers: { origin, cookie, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
      const get = async (cookie: string) =>
        whose(cookie, await request('api/next/me.json', { headers: { cookie } }))
      const session = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]
      const signup = { mode: 'register', username: '云端测试A', password: 'synthetic-password-01' }
      assert.equal((await post(signup, '', 'https://elsewhere.example')).status, 403)
      assert.equal((await post({ ...signup, role: 'admin' })).status, 422)
      assert.equal((await post({ ...signup, password: '' })).status, 422)
      const both = await Promise.all([post(signup), post({ ...signup, username: '云端测试a' })])
      assert.deepEqual(both.map((x) => x.status).sort(), [200, 409])
      const registered = both.find((x) => x.ok)!
      const oldSession = session(registered)
      const { recovery_code } = await registered.json()
      assert.equal(recovery_code.length, 32)
      assert.match(registered.headers.get('cache-control')!, /no-store/)
      const me = await get(oldSession)
      assert.equal(me.user.role, 'contributor')
      assert.equal(me.user.admitted, false)
      assert.deepEqual([me.signed_in, me.password, me.discord], [true, true, false])
      for (const sensitive of [signup.username, signup.password, recovery_code, '云端测试'])
        assert.ok(!JSON.stringify(me).includes(sensitive))
      const login = { ...signup, mode: 'login' }
      assert.equal((await post({ ...login, password: 'incorrect' })).status, 401)
      const otherSession = session(await post(login))
      const password = 'synthetic-password-02'
      const changed = await post(
        { mode: 'change', current_password: signup.password, password },
        otherSession,
      )
      assert.equal(changed.status, 200)
      const next = await changed.json()
      assert.notEqual(next.recovery_code, recovery_code)
      assert.equal((await get(oldSession)).signed_in, false)
      assert.equal((await get(otherSession)).signed_in, false)
      const grant = await request('api/next/tokens', {
        method: 'POST',
        headers: {
          cookie: session(changed),
          origin: 'https://atelier.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: 'Test agent', days: 30 }),
      })
      assert.equal(grant.status, 201)
      const { secret } = await grant.json()
      const agent = () =>
        request('api/next/submissions.json', { headers: { authorization: `Bearer ${secret}` } })
      assert.equal((await agent()).status, 200)
      assert.equal((await post(login)).status, 401)
      const reset = { ...signup, mode: 'recover', password: 'synthetic-password-03', recovery_code }
      assert.equal((await post(reset)).status, 401)
      reset.recovery_code = next.recovery_code
      const attempts = await Promise.all([post(reset), post(reset)])
      assert.equal(attempts.filter((x) => x.ok).length, 1)
      assert.equal((await post(reset)).status, 401)
      assert.equal((await get(session(changed))).signed_in, false)
      assert.equal((await agent()).status, 401)
      const recovered = await post({ ...login, password: reset.password })
      assert.equal(recovered.status, 200)
      assert.equal((await get(session(recovered))).user.id, me.user.id)
      await env.db.quota('localhost', 'auth', 100, 600, 31)
      const limited = await post(login)
      assert.equal(limited.status, 429)
      assert.ok(limited.headers.has('retry-after'))
    },
  )
  if (existsSync('dist/assets'))
    for (const f of readdirSync('dist/assets')) {
      const data = readFileSync('dist/assets/' + f, 'utf8')
      assert.doesNotMatch(
        data,
        /\/api\/auth\/local|DISCORD_CLIENT_SECRET|DATABASE_URL|PGPASSWORD|dev_users|[A-Z]:\\|embedded-postgres|base_demo_01/,
      )
    }
})
