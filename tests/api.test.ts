import { test } from 'node:test'
import assert from 'node:assert/strict'
import { local } from '../scripts/local.js'
import { seed, users, sample, vector } from '../scripts/fixtures.js'
import { makeApp } from '../server/http.js'
import { oldRoutes } from '../server/old.js'
import { hash, uid } from '../server/core.js'
import { DB, pool } from '../server/store.js'

test('HTTP + PostgreSQL', async (t) => {
  const env = await local(55672)
  const { db, url } = env,
    origin = 'http://localhost:5174'
  const peer = new DB(pool(url))
  t.after(async () => {
    await peer.pool.end()
    await env.stop()
  })
  await db.tx(true, seed)
  // The old site is closed in public. Its interface is kept, and so are its tests.
  const app = makeApp(db, origin, users, undefined, oldRoutes),
    other = makeApp(peer, origin, users, undefined, oldRoutes)
  const cookies: Record<string, string> = {}
  for (const id of users) {
    const response = await app.request('/api/auth/local', {
      method: 'POST',
      body: JSON.stringify({ id }),
      headers: { 'content-type': 'application/json', origin },
    })
    assert.equal(response.status, 200)
    cookies[id] = response.headers.get('set-cookie')!.split(';')[0]
  }
  {
    // The signed-in marker: readable by the page, no secret, and in step with the session cookie.
    const marker = (h: Headers) => h.getSetCookie().find((x) => x.startsWith('atelier_signed='))
    const get = (cookie = '') => app.request('/api/v1/projects?limit=1', { headers: { cookie } })
    const post = (path: string, cookie = '') =>
      app.request('/api/auth/' + path, {
        method: 'POST',
        body: JSON.stringify({ id: users[0] }),
        headers: { 'content-type': 'application/json', origin, cookie },
      })
    const fresh = await post('local')
    const session = fresh.headers.get('set-cookie')!.split(';')[0]
    assert.match(marker(fresh.headers)!, /^atelier_signed=1; Max-Age=604800; Path=\/; SameSite=Lax$/)
    assert.equal(marker((await get()).headers), undefined)
    assert.ok(marker((await get(session)).headers), 'a session without the marker receives it')
    assert.equal(marker((await get(session + '; atelier_signed=1')).headers), undefined)
    assert.match(marker((await post('logout', session)).headers)!, /^atelier_signed=; Max-Age=0; Path=\/$/)
    assert.equal(marker((await get(session)).headers), undefined, 'a revoked session gets no marker')
  }
  const call = async (
    path: string,
    user = '',
    body?: any,
    method = body ? 'POST' : 'GET',
    rev?: number,
    key = uid('key'),
    client = app,
  ) => {
    const res = await client.request('/api/v1/' + path, {
      method,
      headers: {
        origin,
        'content-type': 'application/json',
        'Idempotency-Key': key,
        ...(rev ? { 'If-Match': String(rev) } : {}),
        ...(user.startsWith('at_') ? { Authorization: 'Bearer ' + user } : { cookie: cookies[user] || '' }),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    const value =
      res.headers.get('Content-Type')?.includes('application/json') && text ? JSON.parse(text) : text
    return { status: res.status, value, headers: res.headers }
  }
  async function ok(...args: Parameters<typeof call>) {
    const { status, value } = await call(...args)
    assert.ok(status < 300, `${args[0]} ${JSON.stringify(value)}`)
    return value
  }
  const mod = (target: string, action: string, rev = 1, related?: string, user = 'Reviewer') =>
    ok('moderation', user, { target, action, reason: 'Checked locally', related }, 'POST', rev)
  const b = await ok('baselines/base_demo_01'),
    data = sample(b)
  const first = (await ok('opportunities?map=4A&room=d-02')).items[0],
    cp = 'candidates/' + first.matched_candidate_id,
    op = 'opportunities/' + first.id
  const baseline_id = first.baseline_id
  const vote = (grade: string, base = baseline_id) => ({
    baseline_id: base,
    grade,
    basis: 'inspection',
    reason: 'Specific local evidence',
  })
  let cid = '',
    oid = '',
    token = ''
  await t.test('AT02 AT03 discovery + scoped nonrepresentative files', async () => {
    assert.match(await (await app.request('/join.txt')).text(), /http:\/\/localhost:5174\/api\/v1\/meta/)
    const spec = (await (await app.request('/openapi.json')).json()) as any
    assert.ok(spec.paths['/candidates/{id}/context'].get)
    assert.equal((await ok('projects?limit=100')).items.length, 25)
    const ctx = await ok(cp + '/context?compact=1')
    assert.ok(Buffer.byteLength(JSON.stringify(ctx)) <= 8192)
    assert.equal(ctx.candidate_id, first.matched_candidate_id)
    assert.equal(ctx.baseline.sha256, hash(await ok('baselines/' + baseline_id + '/file.tas')))
    const cs = (await ok(op + '/candidates')).items
    assert.equal(cs.length, 3)
    const alt = cs[1],
      altPath = 'candidates/' + alt.id
    assert.equal(
      (await ok(altPath + '/context')).variant.result_sha256,
      hash(await ok(altPath + '/file.tas')),
    )
    assert.equal((await ok(altPath + '/patch.json')).baseline_id, baseline_id)
    const scoped = await ok(`opportunities?baseline_id=${baseline_id}&room=d-02&input_from=2&input_to=2`)
    assert.equal(scoped.items[0].matched_candidate_id, alt.id)
    assert.ok(scoped.items[0].context_url.includes(altPath))
    assert.equal(
      (await ok(`opportunities?baseline_id=${baseline_id}&input_from=30&input_to=34`)).items.length,
      0,
    )
    assert.equal(
      (await call('candidates/preview', 'Lin', { room: 'd-02', patch: { baseline_id } })).value.error.code,
      'AMBIGUOUS_VISIT',
    )
    assert.equal((await ok('opportunities?map=9A')).items[0].map, '9')
    assert.equal((await ok('opportunities?map=4A&room=not-here')).items.length, 0)
    assert.equal((await call('opportunities?input_from=2')).status, 422)
  })
  await t.test('AT04 AT07 AT21 AT22 concurrent retries and privacy', async () => {
    assert.equal((await call('candidates', '', data)).status, 401)
    assert.equal((await call('candidates', 'Kai', { ...data, owner: 'Admin' })).status, 422)
    assert.equal((await ok('candidates/preview', 'Kai', data)).input_count, 10)
    const sends = await Promise.all(
      [app, other].map((c) => ok('candidates', 'Kai', data, 'POST', undefined, uid('id'), c)),
    )
    assert.equal(sends[0].candidate_id, sends[1].candidate_id)
    cid = sends[0].candidate_id
    oid = sends[0].opportunity_id
    assert.equal((await call('candidates/' + cid)).status, 404)
    assert.equal((await call('candidates/' + cid + '/file.tas', 'Mira')).status, 404)
    const privateDup = await call('candidates', 'Mira', data)
    assert.equal(privateDup.status, 202)
    assert.ok(!privateDup.value.candidate_id)
    await mod(cid, 'approve')
    const dup = await ok('candidates', 'Mira', {
      ...data,
      patch: { ...data.patch, edits: data.patch.edits.slice().reverse() },
    })
    assert.equal(dup.candidate_id, cid)
    assert.equal(dup.deduplicated, true)
    assert.equal(
      hash(await ok('candidates/' + cid + '/file.tas')),
      '556d5569412bbd2f9bae8eb7972925f35e6669c3409608378374b12bd4cd4201',
    )
    const attempt = {
      baseline_id,
      method: 'Retest',
      source: 'sim',
      scope: 'room',
      outcome: 'failed',
      finding: 'Still blocked',
    }
    const send = (body: any) => call(cp + '/attempts', 'Kai', body, 'POST', undefined, 'repeat')
    const [one, two] = await Promise.all([send(attempt), send(attempt)])
    assert.ok(one.value.id)
    assert.equal(one.value.id, two.value.id)
    assert.equal((await send({ ...attempt, method: 'Changed' })).value.error.code, 'IDEMPOTENCY_CONFLICT')
  })
  await t.test('AT08 AT12 agent permissions and self review', async () => {
    const options = { name: 'Agent', type: 'ai', scopes: ['review:write'] }
    const agent = await ok('me/agents', 'Kai', options)
    token = agent.secret
    const rp = `candidates/${cid}/reviews/me`,
      v = vote('S', b.id)
    const r = await ok(rp, token, v, 'PUT')
    assert.equal(r.score.counts.ai, 0)
    assert.equal((await call('candidates', token, data)).status, 403)
    assert.equal((await call('admin/release', token, {})).status, 403)
    assert.equal((await call(rp, token, { ...v, actor_type: 'human' }, 'PUT')).status, 422)
    const tool = await ok('me/agents', 'Kai', { ...options, type: 'tool' })
    assert.equal((await call(rp, tool.secret, v, 'PUT')).status, 403)
    await ok('me/agents/' + agent.id, 'Kai', undefined, 'DELETE', 1)
    assert.equal((await call('me', token)).value.error.code, 'TOKEN_REVOKED')
    const initial = await ok(`candidates/${cid}/score`)
    await ok(`candidates/${cid}/evidence`, 'Kai', {
      baseline_id: b.id,
      source: 'native',
      scope: 'point',
      conclusion: 'Claim: 9000 ticks faster',
    })
    const updated = await ok(`candidates/${cid}/score`)
    assert.deepEqual(initial.objective, updated.objective)
    assert.equal((await ok(`candidates/${cid}/evidence`)).items[0].conclusion, 'Claim: 9000 ticks faster')
  })
  await t.test('AT05 AT09 AT13 AT14 failure, non-exclusive work, derivation and indirect votes', async () => {
    const o = 'opportunities/' + oid
    for (const actor of ['Mira', 'Kai']) await ok(o + '/work/me', actor, { direction: actor }, 'PUT')
    assert.equal((await ok(o + '/work')).items.length, 2)
    await ok(`candidates/${cid}/attempts`, 'Mira', {
      baseline_id: b.id,
      method: 'Lower start',
      outcome: 'failed',
      source: 'sim',
      scope: 'segment',
      finding: 'No boost',
    })
    await db.tx(true, (d) => {
      const w = d
        .rows('activities')
        .find((x) => x.opportunity === oid && x.kind === 'work' && x.owner === 'Mira')!
      d.put('activities', { ...w, until: '2020-01-01T00:00:00.000Z' })
    })
    assert.equal((await ok(o + '/work')).items.length, 1)
    const derivative = {
      ...data,
      new_opportunity: undefined,
      opportunity_id: oid,
      parent_candidate_id: cid,
      patch: { ...data.patch, edits: [{ segment_id: 's1', start: 3, delete: 0, insert: ['5,G'] }] },
    }
    const next = await ok('candidates', 'Lin', derivative)
    await mod(next.candidate_id, 'approve')
    assert.equal((await ok('candidates/' + next.candidate_id)).input_delta, 5)
    assert.equal((await ok('candidates/' + next.candidate_id + '/context')).related.parent_candidate_id, cid)
    for (const view of ['unreviewed', 'explore'])
      assert.equal((await ok('opportunities?map=1B&view=' + view)).items.length, 1)
    await ok(`candidates/${cid}/reviews/me`, 'Mira', vote('S', b.id), 'PUT')
    await ok(`candidates/${next.candidate_id}/reviews/me`, 'Mira', vote('D', b.id), 'PUT')
    assert.equal((await ok(o + '/score')).means.human, 55)
    await ok(o + '/reviews/me', 'Mira', vote('A', b.id), 'PUT')
    assert.equal((await ok(o + '/score')).means.human, 80)
    await mod(oid, 'represent', 1, next.candidate_id)
    assert.equal((await ok(o + '/score')).means.human, 80)
  })
  await t.test('AT10 AT15 disagreement, reply, withdraw, merge and split', async () => {
    const path = `opportunities/${oid}`,
      rp = path + '/reviews/me'
    await ok(rp, 'Noel', vote('C', b.id), 'PUT')
    const r = await ok(rp, 'Noel', vote('D', b.id), 'PUT', 1)
    assert.equal((await ok('opportunities?view=disputed&map=1B')).items.length, 1)
    const cm = await ok(path + '/discussion', 'Mira', { target: r.id, body: 'Question?' })
    await ok(path + '/discussion', 'Noel', { reply_to: cm.id, body: 'Response' })
    await ok(rp + '?baseline_id=' + b.id, 'Noel', undefined, 'DELETE', 2)
    assert.equal((await ok(path + '/discussion')).items.length, 2)
    const others = await ok('opportunities?map=4A')
    const before = (await ok(op + '/score')).P
    for (const actor of ['Kai', 'Mira'])
      await ok('flags', actor, { kind: 'archive', target: first.id, reason: 'other', body: 'Please review' })
    assert.equal((await ok(op + '/score')).P, before)
    const second = others.items[1]
    await mod(first.id, 'merge', 1, second.id)
    assert.equal((await ok(op)).id, second.id)
    assert.equal((await ok(op + '/score')).P, before)
    assert.ok((await ok(cp + '/attempts')).items.length > 0)
    await ok('appeals', 'Lin', {
      kind: 'appeal',
      target: first.id,
      reason: 'other',
      body: 'Separate problems',
    })
    await mod(first.id, 'split', 2)
    assert.equal((await ok(op)).id, first.id)
  })
  await t.test('AT17 simultaneous edit and switch serialize transactionally', async () => {
    const p = (await ok('projects?limit=100')).items.find((p: any) => p.map === '5A')
    const old = p.current,
      form = sample(old)
    const release = {
      current_id: old.id,
      project: p.id,
      script: '5,K\n8,R',
      environment: 'test',
      source: 'synthetic',
      timing_metric: old.timing_metric,
      ticks: 2800,
      rights: true,
      rules: true,
      usable: true,
    }
    const [posting, publishing] = await Promise.all([
      call('candidates', 'Kai', form),
      call('admin/release', 'Admin', release, 'POST', undefined, uid('id'), other),
    ])
    assert.equal(publishing.status, 200)
    if (posting.status === 201)
      assert.equal((await ok('candidates/' + posting.value.candidate_id, 'Kai')).applicability, 'historical')
    else assert.equal(posting.value.error.code, 'BASELINE_CHANGED')
    assert.equal((await ok('opportunities?map=5A')).items.length, 0)
  })
  await t.test(
    'AT11 score examples through separate account sessions, tokens and reviewed evidence',
    async () => {
      const item = (await ok('opportunities?map=3A')).items[0]
      const url = 'candidates/' + item.matched_candidate_id
      assert.equal((await ok(url + '/score')).P, 40.55)
      const e = await ok(url + '/evidence', 'Lin', {
        source: 'native',
        scope: 'room',
        baseline_id: item.baseline_id,
        conclusion: 'Synthetic point and contact',
      })
      await ok(
        'moderation',
        'Reviewer',
        { target: e.id, action: 'reviewed', reason: 'Two comparable contacts', local: 16, persistence: 12 },
        'POST',
        1,
      )
      assert.equal((await ok(url + '/score')).O, 75)
      const cast = (by: string, g: string) => ok(url + '/reviews/me', by, vote(g, item.baseline_id), 'PUT')
      const ai = async (name: string) =>
        (await ok('me/agents', 'Mira', { name, type: 'ai', scopes: ['review:write'], map: '3A' })).secret
      await cast('Kai', 'S')
      const firstBot = await ai('A1')
      assert.equal((await cast(firstBot, 'D')).variant_score.P, 67.95)
      assert.equal((await cast(await ai('A2'), 'S')).variant_score.P, 68.85)
      const final = await cast('Mira', 'B')
      assert.equal(final.variant_score.P, 68)
      assert.equal(final.variant_score.counts.excluded, 2)
      assert.equal((await call(cp + '/reviews/me', firstBot, vote('A'), 'PUT')).status, 403)
    },
  )
  await t.test('AT17 AT18 AT19 AT27 publish race, stale cursor, rebase and rollback', async () => {
    const cursor = (await ok('opportunities?limit=1')).next_cursor
    const old = await ok('candidates/' + cid + '/file.tas')
    const release = {
      current_id: b.id,
      project: b.project,
      script: vector.replace('3,L', '3,K'),
      environment: 'test',
      source: 'synthetic',
      reason: 'same ticks',
      timing_metric: b.timing_metric,
      ticks: b.ticks,
      confirm: true,
      rights: true,
      rules: true,
      usable: true,
    }
    const race = await Promise.all(
      [app, other].map((client, i) =>
        call(
          'admin/release',
          i ? 'Admin' : 'Admin2',
          { ...release, script: i ? release.script : vector.replace('3,L', '3,G') },
          'POST',
          undefined,
          uid('key'),
          client,
        ),
      ),
    )
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409])
    const next = race.find((x) => x.status === 200)!.value
    assert.equal((await call('opportunities?limit=1&cursor=' + cursor)).value.error.code, 'CURSOR_STALE')
    assert.equal((await call('candidates', 'Lin', data)).value.error.code, 'BASELINE_CHANGED')
    assert.equal((await ok('opportunities?map=1B')).items.length, 0)
    assert.equal(await ok('candidates/' + cid + '/file.tas'), old)
    const n = await ok('candidates', 'Lin', {
      ...sample(next),
      new_opportunity: undefined,
      opportunity_id: oid,
      parent_candidate_id: cid,
    })
    await mod(n.candidate_id, 'approve')
    assert.equal((await ok(`opportunities/${oid}/score`)).counts.human, 0)
    assert.equal(
      (await call('admin/release', 'Admin', { ...release, current_id: next.id, timing_metric: 'file_time' }))
        .status,
      409,
    )
    await ok('admin/release', 'Admin', { ...release, current_id: next.id, rollback_id: b.id })
    assert.equal((await ok(`opportunities/${oid}/score`)).means.human, 80)
    assert.equal((await call('changes?after=999999')).status, 410)
  })
  await t.test('AT20 external scope and adoption only after review', async () => {
    const url = `candidates/${cid}`,
      base = { baseline_id: b.id, source: 'native', scope: 'chapter', conclusion: 'Synthetic example' }
    await ok(url + '/evidence', 'Kai', { ...base, scope: 'point', source: 'sim' })
    await ok(url + '/evidence', 'Kai', { ...base, scope: 'room', conclusion: 'Failed' })
    const e = await ok(url + '/evidence', 'Kai', {
      ...base,
      solution: true,
      complete: true,
      ruleset: 'main-v1',
      ticks: 2999,
      deaths: 0,
      collectibles: 'none',
      timing_metric: 'chapter_time',
    })
    assert.equal((await ok(url + '/score')).O, 29)
    const d = {
      current_id: b.id,
      project: b.project,
      script: await ok(url + '/file.tas'),
      environment: 'test',
      source: 'fixture',
      timing_metric: b.timing_metric,
      ticks: 2999,
      rights: true,
      rules: true,
      usable: true,
      adopt: e.id,
    }
    assert.equal((await call('admin/release', 'Admin', d)).status, 422)
    await mod(e.id, 'reviewed')
    assert.equal((await call('admin/release', 'Reviewer', d)).status, 403)
    await ok('admin/release', 'Admin', d)
    assert.equal((await ok(`opportunities/${oid}`)).status, 'solved')
  })
  await t.test('AT22 AT25 AT27 revalidate before cache, hidden download disappears', async () => {
    const path = '/api/v1/' + cp + '/file.tas',
      res = await app.request(path)
    const cached = () => app.request(path, { headers: { 'If-None-Match': res.headers.get('etag')! } })
    assert.equal((await cached()).status, 304)
    await mod(first.matched_candidate_id, 'hide', 2)
    assert.equal((await cached()).status, 404)
    assert.equal((await call(cp + '/context')).status, 404)
    await mod(first.matched_candidate_id, 'restore', 3)
    const row = await db.tx(false, (d) => d.get('candidates', first.matched_candidate_id))
    await db.tx(true, (d) => d.put('candidates', { ...row, payload: Buffer.from('corrupt') }))
    const failure = await cached()
    assert.equal(failure.status, 503)
    assert.equal(((await failure.json()) as any).error.code, 'RECONSTRUCTION_FAILED')
    await db.tx(true, (d) => d.put('candidates', row))
    assert.equal((await cached()).status, 304)
    await db.quota('localhost', 'context', 100, 60, 31)
    const limited = await call(cp + '/context')
    assert.equal(limited.status, 429)
    assert.ok(limited.headers.get('retry-after'))
  })
  await t.test(
    'AT24 admin transfer is atomic, resumable, rights-gated and never repoints a project',
    async () => {
      const baseline = {
        id: 'b_batch',
        project: '2B-main',
        script: vector,
        sha256: b.sha256,
        timing_metric: 'chapter_time',
        ticks: 12,
        source: 'fixture',
        environment: 'test',
      }
      const { new_opportunity, patch, ...description } = sample({ ...b, id: baseline.id })
      const item = {
        ...new_opportunity,
        ...description,
        patch,
        credit: 'test credit',
        family: 'one',
        external_id: 'x1',
        result_sha256: '556d5569412bbd2f9bae8eb7972925f35e6669c3409608378374b12bd4cd4201',
      }
      const part = {
        namespace: 'testing',
        batch: 'test',
        baseline,
        items: [item],
        publish: false,
        rights: true,
        usable: true,
        rules: true,
      }
      const path = 'admin/import'
      assert.equal((await call(path, 'Reviewer', part)).status, 403)
      assert.equal((await call(path, 'Admin', { ...part, rights: false })).status, 422)
      assert.equal((await ok(path + '/preview', 'Admin', part)).added, 1)
      assert.equal(
        (
          await call(path, 'Admin', {
            ...part,
            items: [item, { ...item, external_id: 'x2', result_sha256: 'a'.repeat(64) }],
          })
        ).status,
        409,
      )
      assert.equal((await call('baselines/' + baseline.id)).status, 404)
      assert.equal((await ok(path, 'Admin', part)).added, 1)
      assert.equal((await ok('opportunities?map=2B')).items.length, 0)
      assert.equal((await ok(path, 'Admin', { ...part, publish: true })).promoted, 1)
      assert.equal((await ok(path, 'Admin', part)).duplicates, 1)
      assert.equal((await ok('opportunities?map=2B')).items.length, 1)
      assert.equal(
        (await call(path, 'Admin', { ...part, baseline: { ...baseline, id: 'other' } })).status,
        409,
      )
      assert.equal(
        (await call(path, 'Admin', { ...part, items: [{ ...item, credit: 'changed' }] })).status,
        409,
      )
    },
  )
  await t.test('AT27 read-only PostgreSQL rejects writes without a partial update', async () => {
    const ro = new DB(pool(url + '?options=-c%20default_transaction_read_only%3Don'))
    try {
      const limited = makeApp(ro, origin, users, undefined, oldRoutes)
      const before = await db.tx(false, (d) => d.revision)
      const res = await limited.request('/api/v1/me/read', {
        method: 'PUT',
        headers: { cookie: cookies.Mira, 'Idempotency-Key': uid('k') },
      })
      assert.equal(res.status, 503)
      assert.equal(((await res.json()) as any).error.code, 'TEMPORARILY_UNAVAILABLE')
      assert.equal(await db.tx(false, (d) => d.revision), before)
    } finally {
      await ro.pool.end()
    }
  })
})
