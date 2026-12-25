import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { local, migrate } from '../scripts/local.js'
import { backup, batch, example, expand, importer, restore } from '../scripts/bundle.js'
import { seed } from '../scripts/fixtures.js'
import { DB, pool } from '../server/store.js'
import { hash } from '../server/core.js'
import { ranked } from '../server/rank.js'

test('AT07 offline manifest-only expansion', () => {
  const files = new Map([
    ['main', 'Repeat, 2\nRead, part, start, end\nEndRepeat'],
    ['part', '#start\n#lvl_01\n2,J\n#end'],
  ])
  assert.equal(expand(files, 'main').segments[1].visit_id, 'v02')
  assert.throws(() => expand(files, 'absent'), /MISSING_DEPENDENCY/)
  files.set('part', 'Read, main')
  assert.throws(() => expand(files, 'part'), /DEPENDENCY_CYCLE/)
})
test('AT28 schema and catalogue can run in separate SQL sessions with the default search path', async (t) => {
  const env = await local(55678)
  t.after(() => env.stop())
  await env.pg.createDatabase('migration')
  const url = new URL(env.url)
  url.pathname = '/migration'
  const target = new DB(pool(url.href))
  const sql = readFileSync(new URL('../migrations/001.sql', import.meta.url), 'utf8')
  const split = sql.indexOf('-- Keep SQL-only initialization')
  assert.ok(split > 0)
  const first = await target.pool.connect()
  try {
    await first.query(sql.slice(0, split) + '\ncommit;')
  } finally {
    first.release(true)
  }
  try {
    const results = await target.pool.query('begin;\n' + sql.slice(split))
    assert.ok(Array.isArray(results))
    assert.deepEqual(results.at(-1).rows, [{ state_rows: '1', projects: '25', admin_ready: true }])
    const result = await target.pool.query("select to_regclass('public.state') as stray")
    assert.equal(result.rows[0].stray, null)
    await target.tx(true, seed)
    const before = await target.tx(false, (d) => d.get('projects', '4A-main').current_id)
    assert.ok(before)
    await migrate(target)
    await target.tx(false, (d) => {
      assert.equal(d.get('projects', '4A-main').current_id, before)
      assert.equal(d.data.projects.size, 25)
      assert.equal(d.get('accounts', 'Admin').role, 'admin')
    })
  } finally {
    await target.pool.end()
  }
})
test('AT24 AT26 private staging, repeat, partial receipt and empty DB restore', async (t) => {
  const env = await local(55674)
  const { db } = env
  t.after(() => env.stop())
  const dir = mkdtempSync('.local/ops-'),
    input = dir + '/input',
    out = dir + '/backup'
  example(input)
  await db.tx(true, seed)
  const before = await db.tx(false, (d) => d.data.candidates.size)
  const dry = await db.tx(false, (d) => importer(d, input, 'Admin'))
  assert.equal(dry.counts.new, 6)
  assert.equal(await db.tx(false, (d) => d.data.candidates.size), before)
  const perform = () => db.tx(true, (d) => importer(d, input, 'Admin', 'synthetic:vector'))
  const receipt = await perform()
  assert.equal(receipt.counts.new, 6)
  assert.equal((await perform()).counts.duplicate, 6)
  const line = receipt.receipts.find((x) => x.file === 'candidates')
  assert.equal(await db.tx(false, (d) => d.get('candidates', line.target).visibility), 'pending')
  const manifest = JSON.parse(readFileSync(input + '/manifest.json', 'utf8'))
  const missing = JSON.stringify({ external_id: 'missing', candidate_id: 'unknown', credit: 'source' }) + '\n'
  writeFileSync(input + '/credits.jsonl', missing, { flag: 'a' })
  const content = readFileSync(input + '/credits.jsonl')
  Object.assign(
    manifest.files.find((x: any) => x.path === 'credits.jsonl'),
    { bytes: content.length, sha256: hash(content) },
  )
  writeFileSync(input + '/manifest.json', JSON.stringify(manifest))
  const partial = await perform()
  assert.equal(partial.counts.MISSING_DEPENDENCY, 1)
  assert.equal(partial.receipts.at(-1).line, 2)
  await db.tx(true, (d) => batch(d, 'Admin', 'synthetic:vector', 'publish'))
  await db.tx(true, (d) => batch(d, 'Admin', 'synthetic:vector', 'undo'))
  await db.tx(true, (d) => {
    d.put('agents', {
      id: 'revoked',
      name: 'test',
      owner: 'Kai',
      type: 'ai',
      revoked: new Date().toISOString(),
    })
    d.put('tokens', { id: hash('example'), owner: 'Kai', agent: 'revoked' })
  })
  const scores = await db.tx(false, (d) => {
    assert.equal(d.data.candidates.size, before + 1)
    assert.equal(d.get('candidates', line.target).visibility, 'hidden')
    backup(d, out)
    return ranked(d)
      .map((f) => [f.o.id, f.score.P])
      .sort()
  })
  await env.pg.createDatabase('restored')
  const target = new DB(pool(env.url.replace(/postgres$/, 'restored')))
  try {
    await migrate(target)
    await target.tx(true, (d) => restore(d, out))
    await target.tx(false, (d) => {
      assert.deepEqual(
        ranked(d)
          .map((f) => [f.o.id, f.score.P])
          .sort(),
        scores,
      )
      assert.equal(d.get('accounts', 'Admin').role, 'admin')
      assert.ok(d.get('agents', 'revoked').revoked)
      assert.equal(d.data.tokens.size, 0)
      assert.equal(d.get('candidates', line.target).visibility, 'hidden')
      for (const c of d.rows('candidates')) assert.equal(d.materialize(c).result_sha256, c.result_sha256)
    })
  } finally {
    await target.pool.end()
  }
})
