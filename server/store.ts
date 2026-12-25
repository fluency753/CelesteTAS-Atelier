// The way to the database.
import pg, { type PoolClient } from 'pg'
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
