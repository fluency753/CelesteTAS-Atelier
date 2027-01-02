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
  /** For a place, when all of them are taken, and for any answer at all, when its machine stands still: now and then
   *  nothing there goes on for some seconds, or for a minute. */
  place: 20000,
}
const full = (e: unknown) => (e as { code?: unknown }).code === '53300'
/** The time of one try was over. The client has no code for that. */
const slow = (e: unknown) =>
  /^(Connection terminated due to connection timeout|timeout exceeded when trying to connect|timeout expired)$/.test(
    (e as Error).message,
  )
/** Said of a public page: for a day its last answer does, as long as there is none because of the database. The host
 *  shows that one then, and asks again the next time. Nothing that is only for somebody who is signed in has this. */
export const LAST = 'stale-if-error=86400'
type Taken = (e: Error | undefined, sql: PoolClient | undefined, done: (e?: Error | boolean) => void) => void
/** Connections to one database. When it has no place left, or does not answer, whoever asks waits. */
export class Pool extends pg.Pool {
  /** The most one try may take. */
  private each: number
  private opening?: Promise<void>
  private open = new Set<PoolClient>()
  private rested = new WeakMap<PoolClient, number>()
  constructor(config: PoolConfig) {
    super(config)
    this.each = config.connectionTimeoutMillis || WAIT.place
    this.on('connect', (sql) => {
      this.open.add(sql)
      // It can break while it is lent out. Whoever has it is told by the next question.
      sql.on('error', () => {})
    })
    // One that broke is removed twice.
    this.on('remove', (sql) => void this.open.delete(sql))
    this.on('release', (_, sql) => void this.rested.set(sql, Date.now()))
  }
  /** One try, for no longer than there is time. */
  private dial(until: number) {
    this.options.connectionTimeoutMillis = Math.max(1, Math.min(this.each, until - Date.now()))
    return super.connect()
  }
  private async look(until: number) {
    for (let wait = 100; ; wait = Math.min(wait * 2, 1500))
      try {
        return void (await this.dial(until)).release()
      } catch (e) {
        if (!(full(e) || slow(e)) || Date.now() + wait > until) throw e
        await sleep(wait * (0.5 + Math.random()))
      }
  }
  /** Only one of those who wait looks for a place: each try is work for the database. */
  private found = (until: number) =>
    (this.opening ??= this.look(until).finally(() => (this.opening = undefined)))
  private async take(): Promise<PoolClient> {
    const until = Date.now() + WAIT.place
    const idle = this.options.idleTimeoutMillis
    for (let again = false; ;) {
      let sql: PoolClient
      try {
        if (again || this.opening || !this.totalCount) await this.found(until)
        sql = await this.dial(until)
      } catch (e) {
        // Whoever looked for all of them may have come earlier, and given up. The others still have time.
        if (!(full(e) || slow(e)) || Date.now() + 100 > until) throw e
        again = true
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
    connectionTimeoutMillis: WAIT.place,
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
