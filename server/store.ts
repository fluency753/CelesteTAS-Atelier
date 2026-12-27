// The way to the database.
import { setTimeout as sleep } from 'node:timers/promises'
import pg, { type PoolClient, type PoolConfig } from 'pg'
import { CA } from './ca.js'
import { check, hash } from './core.js'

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

/** The database takes 20 connections, and keeps 3 of them for itself. In milliseconds: */
const WAIT = {
  /** Kept for the next question of a page. */
  idle: 500,
  /** One that should have been closed that long ago may be gone, and nobody here was told. */
  stale: 2000,
  /** Then the database hangs up, whatever became of the other side. */
  cut: 5000,
  /** The same in the middle of a transaction. */
  lost: 60000,
  /** For a place, when all of them are taken. */
  place: 20000,
}
const full = (e: unknown) => (e as { code?: unknown }).code === '53300'
type Taken = (e: Error | undefined, sql: PoolClient | undefined, done: (e?: Error | boolean) => void) => void
/** Connections to one database. When it has no place left, whoever asks waits for one. */
export class Pool extends pg.Pool {
  private opening?: Promise<void>
  private open = new Set<PoolClient>()
  private rested = new WeakMap<PoolClient, number>()
  constructor(config: PoolConfig) {
    super(config)
    this.on('connect', (sql) => {
      this.open.add(sql)
      // It can break while it is lent out. Whoever has it is told by the next question.
      sql.on('error', () => {})
    })
    // One that broke is removed twice.
    this.on('remove', (sql) => void this.open.delete(sql))
    this.on('release', (_, sql) => void this.rested.set(sql, Date.now()))
  }
  private async look() {
    const until = Date.now() + WAIT.place
    for (let wait = 100; ; wait = Math.min(wait * 2, 1500))
      try {
        return void (await super.connect()).release()
      } catch (e) {
        if (!full(e) || Date.now() + wait > until) throw e
        await sleep(wait * (0.5 + Math.random()))
      }
  }
  /** Only one of those who wait looks for a place: each try is work for the database. */
  private found = () => (this.opening ??= this.look().finally(() => (this.opening = undefined)))
  private async take(): Promise<PoolClient> {
    const until = Date.now() + WAIT.place
    const idle = this.options.idleTimeoutMillis
    for (;;) {
      if (this.opening || !this.totalCount) await this.found()
      let sql: PoolClient
      try {
        sql = await super.connect()
      } catch (e) {
        if (!full(e) || Date.now() > until) throw e
        await this.found()
        continue
      }
      // Who was put to sleep in between still has the connection that the database gave up. Its clock knows.
      const rested = Date.now() - (this.rested.get(sql) ?? Date.now())
      if (!idle || rested < idle + WAIT.stale) return sql
      sql.release(true)
    }
  }
  override connect(): Promise<PoolClient>
  override connect(taken: Taken): void
  override connect(taken?: Taken) {
    const sql = this.take()
    if (!taken) return sql
    sql.then(
      (sql) => taken(undefined, sql, sql.release),
      (e: Error) => taken(e, undefined, () => {}),
    )
  }
  /** Until all are closed again. Not longer than that takes: if somebody else goes on with one, they wait in turn. */
  async rest() {
    const until = Date.now() + (this.options.idleTimeoutMillis ?? 0) + 500
    while (this.open.size && Date.now() < until) await sleep(25)
  }
}
export function pool(url: string, more: PoolConfig = {}) {
  check(url, 'TEMPORARILY_UNAVAILABLE', 503)
  const result = new Pool({
    ...reach(url),
    max: process.env.VERCEL ? 1 : 8,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
    allowExitOnIdle: true,
    ...more,
  })
  result.on('error', () => console.error('Atelier: idle PostgreSQL connection closed'))
  return result
}
/** For the site. Its host starts as many copies of it as there are questions at once, and puts each to sleep as soon
 *  as it has answered. Its clocks stop then, and a connection it still has would be taken until it is thrown away. So
 *  they are closed soon (see `rest`), and where that fails the database does it. */
export const sitePool = (url: string) =>
  pool(url, {
    idleTimeoutMillis: WAIT.idle,
    idle_in_transaction_session_timeout: WAIT.lost,
    options: `-c idle_session_timeout=${WAIT.cut}`,
  })
export class DB {
  constructor(public pool: pg.Pool) {}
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
