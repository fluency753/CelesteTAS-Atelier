// The tables that accounts are in: made by a migration that can be pasted into a console, and run again.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { people } from '../scripts/fixtures.js'
import { local, migrate } from '../scripts/local.js'
import { DB, pool } from '../server/store.js'
import { leftovers, rowOf } from './rows.js'

test('the first tables can be made in separate SQL sessions with the default search path, and again', async (t) => {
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
    await people(target)
    await leftovers(target)
    await target.pool.query('update atelier.accounts set d=d||\'{"name":"Other"}\' where id=\'Admin\'')
    const before = await target.pool.query('select * from atelier.projects order by id')
    await migrate(target)
    assert.deepEqual(
      (await target.pool.query('select * from atelier.projects order by id')).rows,
      before.rows,
    )
    assert.deepEqual([before.rows.length, (await rowOf(target, 'accounts', 'Admin'))!.name], [25, 'Other'])
  } finally {
    await target.pool.end()
  }
})
