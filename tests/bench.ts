import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { local } from '../scripts/local.js'
import { stats, type Store } from '../server/store.js'
import { apply, encode, parseBase, hash } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { oldRoutes } from '../server/old.js'
import { ranked } from '../server/rank.js'

const env = await local(55675)
const { db } = env
let seed = 20261219
const random = (max: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return Math.floor((seed / 4294967296) * max)
}
const phrase = (n: number) =>
  Array.from(
    { length: n },
    () => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 '[random(63)],
  ).join('')
const time = '2026-12-19T00:00:00.000Z'
const keys = ['J', 'R', 'X', 'K', 'L', 'Z', 'C', 'U', 'D', 'V']
const sizes: Record<string, any> = {}
const record = async (name: string) => {
  const result = await db.tx(false, (_, c) => stats(c))
  sizes[name] = { bytes: result.bytes, tables: result.sizes }
  console.log(name, result.bytes)
}
const payload: number[] = []
function load(d: Store) {
  const all = d.rows('baselines')
  const seen = new Set(d.rows('candidates').map((r) => r.baseline + ':' + r.result_sha256))
  seed = 20261219
  for (let i = 0; i < 10000; i++) {
    const b = all[i % 25],
      o = 'opp_' + (i % 1000)
    const edits = [100 + (i % 1000), 5000 + (i % 1000)].map((start) => ({
      segment_id: 's1',
      start,
      delete: 8,
      insert: Array.from({ length: 5 }, (_, j) => `${random(16) + 1},${keys[j * 2 + random(2)]}`),
    }))
    const result = apply(d.base(b), {
      format: 'atelier.patch/1',
      baseline_id: b.id,
      baseline_sha256: b.sha256,
      edits,
    })
    const signature = b.id + ':' + result.result_sha256,
      advantage = phrase(80),
      blocker = phrase(80)
    if (seen.has(signature)) continue
    seen.add(signature)
    if (!d.find('opportunities', o))
      d.put('opportunities', {
        id: o,
        title: 'Synthetic ' + i,
        owner: 'tester',
        status: 'open',
        project: b.project,
        tags: ['boost'],
        visit_id: 'v01',
        time,
      })
    const bytes = encode(result.normalized_patch.edits)
    payload.push(bytes.byteLength)
    d.put('candidates', {
      id: 'c_' + i,
      visibility: 'published',
      owner: 'tester',
      actor_type: 'human',
      name: 'tester',
      baseline: b.id,
      opportunity: o,
      project: b.project,
      source: 'sim',
      time,
      published: time,
      payload: bytes,
      result_sha256: result.result_sha256,
      advantage,
      blocker,
      advantage_types: ['velocity'],
      input_delta: result.input_delta,
      changed: result.input_delta + 32,
      ranges: edits.map((e) => ({ start: e.start, end: e.start + 7, room: '01', visit_id: 'v01' })),
      key_points:
        i % 2
          ? [
              {
                kind: 'peak',
                basis: 'room',
                clock: 14,
                visit_id: 'v01',
                position_space: 'room',
                old: { x: String(i / 3), vx: '88.25' },
                new: { x: String(i / 2), vx: '92.11' },
                source: 'sim',
                scope: 'point',
              },
            ]
          : undefined,
    })
  }
  for (let i = 0; i < 5000; i++) {
    const b = all[i % 25],
      opportunity = 'opp_' + (i % 1000),
      owner = 'tester' + Math.floor(i / 1000)
    const reason = phrase(120)
    if (!d.find('reviews', 'r_' + i))
      d.put('reviews', {
        id: 'r_' + i,
        owner,
        name: owner,
        actor_type: 'human',
        opportunity,
        baseline: b.id,
        target: opportunity,
        grade: 'SABCD'[random(5)],
        reason,
        basis: 'inspection',
        time,
        visibility: 'published',
      })
    if (i < 2000 && !d.find('activities', 'a_' + i))
      d.put('activities', {
        id: 'a_' + i,
        kind: 'attempt',
        candidate: 'c_' + i,
        owner,
        opportunity,
        baseline: b.id,
        source: 'sim',
        scope: 'segment',
        method: phrase(80),
        finding: phrase(160),
        outcome: 'failed',
        time,
      })
  }
}
try {
  await record('empty')
  await db.tx(true, (d) => {
    for (const id of ['tester', ...Array.from({ length: 5 }, (_, i) => 'tester' + i)])
      d.put('accounts', { id, name: id, role: 'contributor', admitted: true })
    for (const p of d.rows('projects')) {
      const script = `#lvl_01\n${Array.from({ length: 1250 }, (_, j) => `8,${keys[j % 10]}`).join('\n')}\n#${p.id}\n`
      d.publish(
        p,
        parseBase(script),
        {
          id: 'b_' + p.id,
          timing_metric: 'chapter_time',
          ticks: 9999,
          environment: 'synthetic',
          source: 'seed',
        },
        'tester',
      )
    }
  })
  await record('baselines')
  await db.tx(true, load)
  assert.equal(payload.length, 10000)
  await record('full')
  await db.tx(true, load)
  assert.equal(payload.length, 10000)
  await record('repeat')
  db.cache = undefined
  // Lift only per-source quotas in this isolated process; all data routes and transactions are real.
  db.quota = async () => 1
  const app = makeApp(db, 'http://localhost:5178', [], undefined, oldRoutes)
  const request = async (path: string) => {
    const start = performance.now(),
      res = await app.request('/api/v1/' + path)
    assert.equal(res.status, 200)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (path.endsWith('.tas')) assert.equal(hash(bytes), res.headers.get('X-SHA256'))
    return performance.now() - start
  }
  const cold = await request('opportunities?limit=20')
  const readings: Record<string, number[]> = { list: [], detail: [], compact: [], tas: [] }
  async function concurrent(n: number, fn: (i: number) => Promise<void>) {
    let next = 0
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        while (next < n) await fn(next++)
      }),
    )
  }
  await concurrent(500, async (i) => {
    const path = `candidates/c_${(i * 17) % 10000}`
    const key = Object.keys(readings)[i % 4]
    const ms = await request(
      [`opportunities?limit=20`, path, path + '/context?compact=1', path + '/file.tas'][i % 4],
    )
    readings[key].push(ms)
  })
  const p95 = Object.fromEntries(
    Object.entries(readings).map(([key, ms]) => [
      key,
      +ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1].toFixed(2),
    ]),
  )
  console.log('P95', p95)
  await concurrent(10000, async (i) => {
    await request(`candidates/c_${i}/file.tas`)
  })
  await record('downloads')
  const big = parseBase(Array.from({ length: 80000 }, (_, j) => '1,' + keys[j % 10]).join('\n'))
  const start = performance.now()
  const large = apply(big, {
    format: 'atelier.patch/1',
    baseline_id: 'big',
    baseline_sha256: big.sha256,
    edits: [{ segment_id: 's1', start: 5, delete: 1, insert: ['4,G'] }],
  })
  const largeMs = performance.now() - start
  await db.tx(true, (d) => {
    assert.equal(d.data.candidates.size, 10000)
    assert.equal(ranked(d).length, 1000)
    d.publish(
      d.get('projects', '1A-main'),
      parseBase('9999,L\n1'),
      { timing_metric: 'chapter_time', ticks: 9998 },
      'tester',
    )
  })
  await record('switch')
  const median = payload.sort((a, b) => a - b)[5000],
    growth = sizes.full.bytes - sizes.empty.bytes
  const report = {
    environment:
      'Local PostgreSQL 18, Windows, Node ' +
      process.version +
      ', Hono in-process HTTP; quota disabled, no CDN; no network latency',
    seed: 20261219,
    opportunities: 1000,
    variants: 10000,
    attempts: 2000,
    reviews: 5000,
    concurrency: 20,
    requests: 500,
    downloads: 10000,
    p95_ms: p95,
    cold_list_ms: +cold.toFixed(2),
    large_bytes: large.tas.length,
    large_generation_ms: +largeMs.toFixed(2),
    payload_median: median,
    growth,
    per_1000: (sizes.full.bytes - sizes.baselines.bytes) / 10,
    object_storage: 0,
    persistent_cache: 0,
    sizes,
  }
  writeFileSync('BENCHMARK.json', JSON.stringify(report, null, 2) + '\n')
  assert.ok(median <= 96 && growth <= 48 * 1024 ** 2)
  assert.ok(p95.list <= 500 && p95.detail <= 500 && p95.compact <= 800 && p95.tas <= 1500)
} finally {
  await env.stop()
}
