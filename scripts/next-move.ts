// Moves the site to a new, empty database at any host, out of a backup that was made after the site was closed
// (`backup --tokens`). What the new site needs goes over: who has an account, who is signed in, everything of
// the new site, what visitors sent in, and the archive of the old site. The old tables are made as well and stay
// empty. What they held is in the backup, and the database it came from is not touched.
import type { Pool, PoolClient } from 'pg'
import { DB } from '../server/store.js'
import { local, migrate } from './local.js'
import { archiveOf } from './next-archive.js'
import { Refused } from './next-build.js'
import { follow, plainly, sums, type Of } from './next-copy.js'
import { ACCOUNT, NAMES, NEW, byUrl, countOn, fill, grantSql, policySql, roleSql } from './next-online.js'

/** Each table before the ones that point to it. */
const MOVED = new Map<string, string>([
  ...(['accounts', 'agents', 'tokens'] as const).map((t) => ['atelier.' + t, NAMES[t]!] as const),
  ...Object.entries(NEW).flatMap(([part, all]) =>
    Object.entries(all).map(([t, name]) => [`atelier_${part}.${t}`, name] as const),
  ),
])
const ALL: Of[] = [...MOVED.keys()].map((table) => ({
  table,
  // Made again out of the same backup, the archive is the same but for the time it was made.
  ...(table === 'atelier_archive.files' && { by: "(to_jsonb(t)-'made')::text" }),
}))
/** Rows the migrations put there. */
const MADE = /\.(state|projects)$/

async function within<T>(db: Pool, begin: string, work: (sql: PoolClient) => Promise<T>) {
  const sql = await db.connect()
  try {
    await sql.query(begin)
    const out = await work(sql)
    await sql.query('commit')
    return out
  } catch (e) {
    await sql.query('rollback').catch(() => {})
    throw e
  } finally {
    sql.release()
  }
}
const read = <T>(db: Pool, work: (sql: PoolClient) => Promise<T>) =>
  within(db, 'begin isolation level repeatable read read only', async (sql) => {
    await plainly(sql)
    return work(sql)
  })

/** The same address for the account of this computer. */
export function asAccount(url: string, password: string) {
  const own = new URL(url)
  own.username = ACCOUNT
  own.password = password
  return own.href
}

/** `url`: the new database, as its administrator. `trust`: the certificate that came with it. `password`: for
 *  the account of this computer. Done a second time it only compares. */
export async function move(
  { url, trust, password }: { url: string; trust?: string; password: string },
  dir: string,
  say: (s: string) => void,
  port = 25684, // below those that Windows and Linux hand out to anybody
) {
  const env = await local(port)
  const { db } = byUrl(url, 2, trust)
  const own = byUrl(asAccount(url, password), 1, trust).db
  try {
    await fill(env.db.pool, dir)
    await archiveOf(env.db.pool)
    const want = await read(env.db.pool, (sql) => sums(sql, ALL))
    if (!want.get('atelier.tokens')!.rows)
      throw new Refused('这份备份里没有登录凭证。要用 backup --tokens 做的那一份')
    const [{ v }] = (await db.query("select current_setting('server_version_num')::int as v")).rows
    if (v < 150000)
      throw new Refused(`这个库的 PostgreSQL 太旧（${Math.floor(v / 10000)}），要 15 或者更新的`)

    await db.query(roleSql(password))
    await migrate(new DB(db))
    await db.query(grantSql)
    await db.query(policySql)

    const { rows } = await db.query<{ table: string }>(
      "select 'atelier.'||tablename as table from pg_tables where schemaname='atelier' order by 1",
    )
    const old = rows.filter(({ table }) => !MOVED.has(table) && !MADE.test(table))
    const have = await read(db, (sql) => sums(sql, [...ALL, ...old]))
    if (ALL.some(({ table: t }) => have.get(t)!.sum !== want.get(t)!.sum)) {
      const used = [...have].filter(([t, sum]) => sum.rows && !MADE.test(t)).map(([t]) => t)
      if (used.length)
        throw new Refused(`这个库里已经有别的东西（${used.join('、')}），没有动它。要一个全新的空库`)
      await within(env.db.pool, 'begin isolation level repeatable read read only', (there) =>
        within(db, 'begin', async (here) => {
          await follow(there, here, ALL, { free: false, tell: (t) => say(`  正在放：${MOVED.get(t)}`) })
          await countOn(here)
        }),
      )
    } else say('  东西已经在里面了，只核对。')

    // From the database again, not from what was sent to it, and as the account that will make the backups:
    // what it cannot see would be missing there.
    const now = await read(own, (sql) => sums(sql, [...ALL, ...old]))
    const wrong: string[] = []
    for (const [t, name] of MOVED) {
      const [a, b] = [want.get(t)!, now.get(t)!]
      const same = a.sum === b.sum && a.rows === b.rows
      if (!same) wrong.push(name)
      say(`  ${same ? '✓' : '✗'} ${name}：备份 ${a.rows}，新库 ${b.rows}`)
    }
    const full = old.filter(({ table }) => now.get(table)!.rows).map(({ table }) => table)
    if (wrong.length || full.length)
      throw new Refused(`新库里的和备份对不上：${[...wrong, ...full].join('、')}`)
    say(`  旧版的另外 ${old.length} 张表也建好了，里面是空的。`)
  } finally {
    await db.end()
    await own.end()
    await env.stop()
  }
}
