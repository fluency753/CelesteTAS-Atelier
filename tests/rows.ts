// Accounts and what belongs to them, put into the database and read there, past every rule of the site.
import { save, type Account, type Agent, type Token } from '../server/accounts.js'
import { uid } from '../server/core.js'
import type { DB } from '../server/store.js'

type Tables = { accounts: Account; agents: Agent; tokens: Token }
/** Adds a row, or changes what is named in one that is there. */
export async function put<K extends keyof Tables>(
  db: DB,
  table: K,
  row: { id?: string; [key: string]: unknown },
) {
  const was = row.id ? await rowOf(db, table, row.id) : undefined
  return save(db.pool, table, { ...was, ...row } as Tables[K])
}
export const rowsOf = async <K extends keyof Tables>(db: DB, table: K) =>
  (await db.pool.query(`select d from atelier.${table}`)).rows.map((r) => r.d as Tables[K])
export const rowOf = async <K extends keyof Tables>(db: DB, table: K, id: string) =>
  (await db.pool.query(`select d from atelier.${table} where id=$1`, [id])).rows[0]?.d as
    Tables[K] | undefined
export type Event = { action: string; target: string; owner: string; public: boolean; previous_role?: string }
export const eventsOf = async (db: DB) =>
  (await db.pool.query("select d from atelier.events order by (d->>'seq')::bigint")).rows.map(
    (r) => r.d as Event,
  )
/** One of these for every old table that nothing is written to any more. */
export async function leftovers(db: DB) {
  const [id, more] = [uid('x'), { rev: 1, time: '2026-12-20T00:00:00.000Z' }]
  const [sha, of] = ['a'.repeat(64), { project: '1A-main' }]
  const add = (table: string, d: object, ...bytes: [column: string, hex: string][]) =>
    db.pool.query(
      `insert into atelier.${table}(${['id', 'd', ...bytes.map(([c]) => c)]})
       values ($1,$2${bytes.map(([, hex]) => `,'\\x${hex}'`).join('')})`,
      [table === 'blobs' ? sha : id, JSON.stringify({ id: table === 'blobs' ? sha : id, ...more, ...d })],
    )
  await add('blobs', {}, ['payload', '1f8b00'])
  await add('baselines', { ...of, sha256: sha, version: 1 })
  await db.pool.query(`update atelier.projects set d=d||jsonb_build_object('current_id',$1::text) where id='1A-main'`, [id]) // prettier-ignore
  await add('opportunities', { ...of, title: '一\n二 "三"' })
  const on = { opportunity: id, baseline: id }
  await add('candidates', { ...of, ...on, ticks: 1.5 }, ['payload', 'ff00'], ['result', '0b'.repeat(32)])
  await add('reviews', { ...on, target: id, owner: 'Kai' })
  await add('activities', { ...on, candidate: id, kind: 'attempt' })
  await add('imports', { digest: 'x' })
}
