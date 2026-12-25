import pg, { type PoolClient } from 'pg'
import { gzipSync, gunzipSync } from 'node:zlib'
import { CA } from './ca.js'
import { apply, check, decode, hash, now, parseBase, Problem, uid, type Base, type Patch } from './core.js'
export const tables = [
  'accounts',
  'agents',
  'tokens',
  'projects',
  'blobs',
  'baselines',
  'opportunities',
  'candidates',
  'reviews',
  'activities',
  'events',
  'imports',
] as const
export type Table = (typeof tables)[number]
export type Row = { id: string; rev: number; time: string; payload?: Buffer; [key: string]: any }
type Data = Record<Table, Map<string, Row>>

/** An address that asks for encryption (`sslmode`) gets more than it asks for: the certificate of the database
 *  is checked too. The word itself has to go. The client would take it for all there is to say about
 *  encryption, and forget whose certificates to trust. */
export function reach(url: string, trust = CA): { connectionString: string; ssl?: { ca?: string } } {
  const at = new URL(url)
  if (!at.searchParams.has('sslmode') || at.searchParams.get('sslmode') === 'disable')
    return { connectionString: url }
  for (const key of [...at.searchParams.keys()]) if (key.startsWith('ssl')) at.searchParams.delete(key)
  return { connectionString: at.href, ssl: trust ? { ca: trust } : {} }
}
export function pool(url: string) {
  check(url, 'TEMPORARILY_UNAVAILABLE', 503)
  const result = new pg.Pool({
    ...reach(url),
    max: process.env.VERCEL ? 1 : 8,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true,
  })
  result.on('error', () => console.error('Atelier: idle PostgreSQL connection closed'))
  return result
}
export class Store {
  data = Object.fromEntries(tables.map((t) => [t, new Map()])) as Data
  dirty = new Map<Table, Set<string>>()
  parsed = new Map<string, Base>()
  constructor(public revision = 0) {}
  rows(t: Table) {
    return [...this.data[t].values()]
  }
  find(t: Table, id: string) {
    return this.data[t].get(id)
  }
  get(t: Table, id: string) {
    const r = this.find(t, id)
    check(r, 'NOT_FOUND', 404)
    return r
  }
  put(t: Table, row: Record<string, any>): Row {
    const id = row.id ?? uid(t[0])
    const updated = { time: now(), ...row, id, rev: (this.find(t, id)?.rev ?? 0) + 1 }
    this.data[t].set(id, updated)
    if (!this.dirty.has(t)) this.dirty.set(t, new Set())
    this.dirty.get(t)!.add(id)
    return updated
  }
  event(action: string, target: string, owner: string, reason = '', extra: Record<string, any> = {}) {
    return this.put('events', { action, target, owner, reason, seq: this.data.events.size + 1, ...extra })
  }
  base(b: Row) {
    let parsed = this.parsed.get(b.sha256)
    if (!parsed) {
      try {
        parsed = parseBase(gunzipSync(this.get('blobs', b.sha256).payload!).toString())
        check(parsed.sha256 === b.sha256)
      } catch {
        throw new Problem('RECONSTRUCTION_FAILED', 503)
      }
      if (this.parsed.size >= 32) this.parsed.clear()
      this.parsed.set(b.sha256, parsed)
    }
    return parsed
  }
  materialize(c: Row) {
    const b = this.get('baselines', c.baseline)
    try {
      const patch: Patch = {
        format: 'atelier.patch/1',
        baseline_id: b.id,
        baseline_sha256: b.sha256,
        edits: decode(c.payload!),
      }
      const result = apply(this.base(b), patch)
      check(result.result_sha256 === c.result_sha256)
      return result
    } catch {
      throw new Problem('RECONSTRUCTION_FAILED', 503)
    }
  }
  publish(project: Row, base: Base, metadata: Record<string, any>, owner: string) {
    if (!this.find('blobs', base.sha256))
      this.put('blobs', { id: base.sha256, payload: gzipSync(base.canonical) })
    const b = this.put('baselines', {
      ...metadata,
      project: project.id,
      version: (project.latest ?? 0) + 1,
      previous: project.current_id,
      sha256: base.sha256,
      input_count: base.input_count,
      declarations: base.declarations,
      owner,
    })
    this.put('projects', { ...project, latest: b.version, current_id: b.id })
    this.event('publish', b.id, owner, metadata.reason, { project: project.id, single: true, public: true })
    return b
  }
  async flush(client: PoolClient) {
    if (!this.dirty.size) return
    for (const t of tables) {
      const ids = Array.from(this.dirty.get(t) ?? [])
      const binary = t === 'blobs' || t === 'candidates'
      const result = t === 'candidates'
      for (let i = 0; i < ids.length; i += 250) {
        const rows = ids.slice(i, i + 250).map((id) => {
          const { payload, result_sha256, ...d } = this.get(t, id)
          return { id, d, p: payload?.toString('hex'), h: result_sha256 }
        })
        await client.query(
          `insert into atelier.${t} (id,d${binary ? ',payload' : ''}${result ? ',result' : ''})
          select id,d${binary ? ",decode(p,'hex')" : ''}${result ? ",decode(h,'hex')" : ''}
          from jsonb_to_recordset($1::jsonb) as r(id text,d jsonb,p text,h text)
          on conflict(id) do update set d=excluded.d${binary ? ',payload=excluded.payload' : ''}`,
          [JSON.stringify(rows)],
        )
      }
    }
    this.revision = (
      await client.query('update atelier.state set revision=revision+1 returning revision')
    ).rows[0].revision
    this.dirty.clear()
  }
}
export class DB {
  constructor(public pool: pg.Pool) {}
  async tx<T>(write: boolean, fn: (db: Store, c: PoolClient) => Promise<T> | T): Promise<T> {
    const c = await this.pool.connect()
    try {
      await c.query(write ? 'begin' : 'begin isolation level repeatable read read only')
      const { revision } = (
        await c.query('select revision from atelier.state' + (write ? ' for update' : ''))
      ).rows[0]
      // Accounts are changed without it now, so nothing can be kept from one time to the next.
      let db = new Store(revision)
      {
        const sql = tables
          .map(
            (t) =>
              `select '${t}' as t,d,${t === 'blobs' || t === 'candidates' ? 'payload' : 'null::bytea'} as payload,${t === 'candidates' ? "encode(result,'hex')" : 'null'} as result from atelier.${t}`,
          )
          .join(' union all ')
        for (const r of (await c.query(sql)).rows) {
          if (r.payload) r.d.payload = r.payload
          if (r.result) r.d.result_sha256 = r.result
          db.data[r.t as Table].set(r.d.id, r.d)
        }
      }
      // Readers retain a consistent revision, including while a new pointer is being published.
      if (write) {
        const clone = new Store(revision)
        for (const t of tables) clone.data[t] = new Map(db.data[t])
        db = clone
      }
      const out = await fn(db, c)
      if (write) await db.flush(c)
      await c.query('commit')
      return out
    } catch (err) {
      await c.query('rollback')
      throw err
    } finally {
      c.release()
    }
  }
  /** All of it or nothing. */
  async work<T>(f: (sql: PoolClient) => Promise<T>): Promise<T> {
    const sql = await this.pool.connect()
    try {
      await sql.query('begin')
      const out = await f(sql)
      await sql.query('commit')
      return out
    } catch (e) {
      await sql.query('rollback')
      throw e
    } finally {
      sql.release()
    }
  }
  /** Counts how often somebody did something in a while. What is over is swept out now and then. */
  async quota(
    subject: string,
    kind: string,
    max: number,
    seconds = 60,
    cost = 1,
    client: PoolClient | pg.Pool = this.pool,
  ) {
    const window = Math.floor(Date.now() / 1000 / seconds),
      end = (window + 1) * seconds
    const row = (
      await client.query(
        `insert into atelier.quotas values($1,$2,to_timestamp($3))
      on conflict(id) do update set used=atelier.quotas.used+excluded.used returning used`,
        [kind + ':' + hash(subject) + ':' + window, cost, end],
      )
    ).rows[0]
    if (Math.random() < 0.02) await client.query('delete from atelier.quotas where expires<now()')
    check(+row.used <= max, 'RATE_LIMITED', 429, {
      limit: max,
      retry_after: Math.ceil(end - Date.now() / 1000),
    })
    return max - row.used
  }
}
export async function stats(c: PoolClient) {
  const sizes = (
    await c.query(
      `select relname,pg_total_relation_size(relid)::int bytes,pg_indexes_size(relid)::int indexes from pg_stat_user_tables where schemaname='atelier' order by relname`,
    )
  ).rows
  const bytes = sizes.reduce((v, r) => v + r.bytes, 0),
    budget = +(process.env.DATABASE_BUDGET || 536870912)
  const counters = (
    await c.query(`select (select sum(octet_length(payload)) from atelier.blobs) baseline_bytes,
    count(*) candidates,round(avg(octet_length(payload)),1) avg_patch,
    (select sum(used) from atelier.quotas where id like 'transfer:%' and expires>now()-interval '6 days') transfer_7d,
    (select cleaned from atelier.state) cleaned from atelier.candidates`)
  ).rows[0]
  return { ...counters, sizes, bytes, budget, percent: (100 * bytes) / budget }
}
