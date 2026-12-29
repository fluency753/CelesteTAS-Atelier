import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { split } from '../next/core.js'
import { local } from '../scripts/local.js'
import { Refused } from '../scripts/next-build.js'
import { count, failed, played } from '../scripts/next-desk.js'
import { knownOf } from '../scripts/next-judge.js'
import { hash } from '../server/core.js'
import { fromFile } from '../server/next-check.js'
import { ASIDE, putAside } from '../server/next-desk.js'
import { saveOfficial } from '../server/next-official.js'
import { at, change, world } from './next-world.js'

test('decisions on a list that changed', async (t) => {
  const env = await local(55831)
  t.after(() => env.stop())
  const db = env.db.pool
  const repo = world()
  const { chapters } = await repo.record()
  for (const [id, official] of Object.entries(chapters)) {
    await saveOfficial(db, id, official)
    const d = { id, ours: [], tested: { sig: '' }, commands: [] }
    await db.query('insert into atelier_next.chapters(id,d) values($1,$2)', [id, JSON.stringify(d)])
  }
  const row = async (id: string) =>
    (await db.query('select * from atelier_desk.submissions where id=$1', [id])).rows[0]
  let n = 0
  async function send(chapter: string, by: number, owner: string, held = false) {
    const original = repo.at(repo.head, chapter + '.tas')!
    const lines = split(original)
    const key = lines[lines.indexOf('#lvl_r-02') + 1].trim()
    const text = change(original, [[key, [key.replace(/^\d+/, (s) => String(+s - by))]]], by)
    const made = await fromFile(text, { chapter }, { ...(await knownOf(db, repo.fetch)), on: null })
    const id = chapter.toLowerCase() + '-r-02-u' + ++n
    const entry = { ...made.entry, id, by: [owner], how: '早几帧起跳' }
    const log = [{ at: at(4), what: held ? 'passed' : 'listed', sim: 'paper-1' }]
    await db.query(
      `insert into atelier_desk.submissions(id,owner,kind,chapter,stage,d,sha,body,log,listed)
       values ($1,$2,'tas',$3,$4,$5,$6,$7,$8,case when $4='listed' then now() else null end)`,
      [
        id,
        owner,
        chapter,
        held ? 'waiting' : 'listed',
        JSON.stringify({ entry, sender: owner }),
        hash(text),
        gzipSync(text),
        JSON.stringify(log),
      ],
    )
    return id
  }
  await t.test('played commits after the candidates were read and before the old one gives way', async () => {
    const a = await send('1C', 1, 'Lin')
    const b = await send('1C', 2, 'Lin')
    const sql = await db.connect()
    try {
      await sql.query('begin')
      await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
      const query = async (q: string, v?: unknown[]) => {
        const result = await sql.query(q, v)
        if (q === ASIDE) {
          assert.equal(result.rows[0].id, a)
          await played(db, [a], true)
          assert.equal((await row(a)).played, true)
        }
        return result
      }
      const gone = await putAside({ query } as unknown as Parameters<typeof putAside>[0], at(5))
      await sql.query('commit')
      const first = await row(a)
      await failed(db, b, '第二间房对不上', true)
      const back = await row(a)
      assert.deepEqual(
        [first.stage, first.played, back.stage, back.played, gone],
        ['listed', true, 'listed', true, []],
      )
      assert.equal(back.log.at(-1).what, 'played')
    } catch (e) {
      await sql.query('rollback')
      throw e
    } finally {
      sql.release()
    }
  })
  await t.test('the replacement was returned after the candidates were read', async () => {
    const a = await send('8C', 1, 'Kai')
    const b = await send('8C', 2, 'Kai')
    const original = await row(a)
    const sql = await db.connect()
    try {
      await sql.query('begin')
      await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
      const query = async (q: string, v?: unknown[]) => {
        const result = await sql.query(q, v)
        if (q === ASIDE) {
          assert.ok(result.rows.some((r) => r.id === a && r.to === b))
          await failed(db, b, '第二间房对不上', true)
          assert.equal((await row(b)).stage, 'returned')
        }
        return result
      }
      const gone = await putAside({ query } as unknown as Parameters<typeof putAside>[0], at(5))
      await sql.query('commit')
      assert.deepEqual(gone, [])
      assert.deepEqual(await row(a), original)
    } catch (e) {
      await sql.query('rollback')
      throw e
    } finally {
      sql.release()
    }
  })
  await t.test('putAside and played on the same pair take the row locks in the same order', async () => {
    const a = await send('2C', 1, 'Kai')
    const b = await send('2C', 2, 'Kai')
    assert.ok(a < b)
    const sql = await db.connect()
    let other: Promise<unknown> | undefined
    let start = 0
    try {
      await sql.query('begin')
      await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
      const query = async (q: string, v?: unknown[]) => {
        const result = await sql.query(q, v)
        if (!other && /for update/i.test(q)) {
          start = Date.now()
          other = played(db, [a, b], true).then(
            () => null,
            (e: unknown) => e,
          )
          // Wait for the other connection to block on one of our row locks, without guessing a delay.
          for (;;) {
            const blocked = await sql.query(
              'select 1 from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))',
            )
            if (blocked.rowCount) break
            assert.ok(Date.now() - start < 1000, 'played did not reach the lock')
            await new Promise((resolve) => setTimeout(resolve, 5))
          }
        }
        return result
      }
      const gone = await putAside({ query } as unknown as Parameters<typeof putAside>[0], at(5))
      await sql.query('commit')
      assert.ok(other)
      const error = await other
      if (!(error instanceof Refused)) throw error ?? Error('played accepted a withdrawn file')
      assert.match(error.message, /撤回了，不在列表里/)
      assert.ok(Date.now() - start < 1000, 'both decisions should finish within one second')
      assert.ok(gone.some((r) => r.id === a && r.to === b))
      assert.equal((await row(a)).stage, 'withdrawn')
      assert.equal((await row(b)).played, false)
    } catch (e) {
      await sql.query('rollback')
      throw e
    } finally {
      sql.release()
      await other
    }
  })
  await t.test('the middle file gives way first in a chain of overlapping edits', async () => {
    const y = await send('3C', 2, 'Lin')
    const x = await send('3C', 1, 'Lin')
    const z = await send('3C', 3, 'Lin')
    assert.ok(y < x)
    // Only adjacent edits overlap, so X cannot give way directly to Z.
    for (const [id, from, to] of [
      [x, 1, 3],
      [y, 3, 5],
      [z, 5, 7],
    ] as const) {
      const { entry } = (await row(id)).d
      const block = entry.blocks[0]
      const first = entry.places[block.room][1]
      await db.query(
        "update atelier_desk.submissions set d=jsonb_set(d,'{entry,blocks}',$2::jsonb) where id=$1",
        [id, JSON.stringify([{ ...block, from: first + from, to: first + to }])],
      )
    }
    const sql = await db.connect()
    try {
      await sql.query('begin')
      await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
      const pairs = (await sql.query(ASIDE)).rows.filter((r) => r.id === x || r.id === y)
      assert.deepEqual(
        pairs.map((r) => [r.id, r.to]),
        [
          [y, z],
          [x, y],
        ],
      )
      const gone = await putAside(sql, at(5))
      await sql.query('commit')
      assert.deepEqual(
        gone.filter((r) => r.id === x || r.id === y).map((r) => [r.id, r.to]),
        [
          [y, z],
          [x, y],
        ],
      )
      assert.deepEqual(
        [(await row(x)).stage, (await row(y)).stage, (await row(z)).stage],
        ['withdrawn', 'withdrawn', 'listed'],
      )
    } catch (e) {
      await sql.query('rollback')
      throw e
    } finally {
      sql.release()
    }
  })
  const score = (id: string) =>
    count(db, { id, rooms: ['r-02'], frames: 1, into: '官方版', on: '官方版' }, true, repo.fetch)
  await t.test('both passed before either was listed', async () => {
    const a = await send('3B', 1, 'Lin', true)
    const b = await send('3B', 1, 'Kai', true)
    const before = await row(b)
    await score(a)
    await assert.rejects(score(b), (e) => e instanceof Refused && e.message.includes(a))
    assert.deepEqual(await row(b), before)
    await score(a)
    assert.equal((await row(a)).stage, 'listed')
  })
  await t.test('two simultaneous counts of the same keys list just one', async () => {
    const ids = [await send('8B', 1, 'Lin', true), await send('8B', 1, 'Kai', true)]
    const done = await Promise.allSettled(ids.map(score))
    assert.deepEqual(done.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
    const [a, b] = await Promise.all(ids.map(row))
    assert.deepEqual([a.stage, b.stage].sort(), ['listed', 'waiting'])
  })
})
