// Whose name the entries of our own list are signed with, and which accounts nobody can change from a page.
// An account is told by its public name: its number is neither asked for nor shown.
import type { Pool, PoolClient } from 'pg'
import { alike } from '../server/names.js'
import { Refused } from './next-build.js'
import { NOT_YET } from './next-desk.js'

type Account = { id: string; name: string; role: string }
export const HOW =
  'people，people sign <署名里 with 前面的名字> <账号的公开名字>，people unsign <名字>，people keep <账号的公开名字>，people unkeep <账号的公开名字>'

async function find(sql: PoolClient, name: string): Promise<Account> {
  const { rows } = await sql.query<Account>(
    `select id,d->>'name' as name,d->>'role' as role from atelier.accounts
     where lower(d->>'name')=lower($1) and d->>'retired' is null`,
    [name],
  )
  if (!rows[0]) throw new Refused(`没有叫“${name}”的账号`)
  return rows[0]
}
/** What there is, line by line. */
async function told(sql: PoolClient) {
  const { rows: names } = await sql.query<{ name: string; account: string | null }>(
    `select n.name,a.d->>'name' as account from atelier_desk.names n
     left join atelier.accounts a on a.id=n.account order by lower(n.name)`,
  )
  const { rows: keepers } = await sql.query<{ name: string | null; role: string | null }>(
    `select a.d->>'name' as name,a.d->>'role' as role from atelier_desk.keepers k
     left join atelier.accounts a on a.id=k.account order by 1`,
  )
  // Names in the credits that nobody stands behind yet.
  const { rows: open } = await sql.query<{ name: string; n: number }>(
    `select btrim(split_part(by,' with ',1)) as name,count(*)::int as n
     from atelier_next.entries, jsonb_array_elements_text(brief->'by') as by
     where btrim(split_part(by,' with ',1)) not in (select name from atelier_desk.names)
     group by 1 order by 2 desc,1 limit 20`,
  )
  return [
    `署名：${names.length ? names.map((r) => `${r.name} 是账号 ${r.account ?? '（没有了）'}`).join('，') : '还没填'}`,
    ...(open.length ? [`还不知道是谁的署名：${open.map((r) => `${r.name}（${r.n} 条）`).join('、')}`] : []),
    `站长：${keepers.length ? keepers.map((r) => `${r.name ?? '（没有了）'}${r.role === 'admin' ? '' : '（还不是管理员，管理页打不开）'}`).join('、') : '还没有，管理页上没人能改账号'}`,
  ]
}

export async function people(db: Pool, [what, name, account]: string[], write: boolean): Promise<string[]> {
  const sql = await db.connect()
  try {
    await sql.query(write ? 'begin' : 'begin read only')
    const { ok } = (await sql.query("select to_regclass('atelier_desk.keepers') is not null as ok")).rows[0]
    if (!ok) throw new Refused('库里还没有这几张表。先跑一次 tables --online，或者 migrations/005-people.sql')
    let done = ''
    if (what === 'sign' && name && account) {
      const { id, name: is } = await find(sql, account)
      if (/ with /.test(name)) throw new Refused('只写 with 前面的名字，不带模型')
      const { rows } = await sql.query<{ name: string }>(
        "select d->>'name' as name from atelier.accounts where id<>$1 and d->>'retired' is null",
        [id],
      )
      const other = rows.find((r) => alike(r.name, name))
      if (other) throw new Refused(`“${name}”和另一个账号“${other.name}”一样，分不清是谁`)
      done = `署名 ${name} 的，都算账号 ${is} 的`
      if (write) {
        await sql.query('delete from atelier_desk.names where lower(name)=lower($1)', [name])
        await sql.query('insert into atelier_desk.names(name,account) values ($1,$2)', [name, id])
      }
    } else if (what === 'unsign' && name && !account) {
      done = `署名 ${name} 不再算谁的`
      if (write) await sql.query('delete from atelier_desk.names where lower(name)=lower($1)', [name])
    } else if ((what === 'keep' || what === 'unkeep') && name && !account) {
      const { id, name: is, role } = await find(sql, name)
      if (what === 'keep' && role !== 'admin') throw new Refused(`${is} 还不是管理员，先设成管理员`)
      done = what === 'keep' ? `${is} 是站长了：别人停用不了，也取消不了` : `${is} 不再是站长`
      if (write)
        await sql.query(
          what === 'keep'
            ? 'insert into atelier_desk.keepers values ($1) on conflict do nothing'
            : 'delete from atelier_desk.keepers where account=$1',
          [id],
        )
    } else if (what) throw new Refused('要写成：' + HOW)
    if (done && write) await sql.query('update atelier_next.state set rev=rev+1')
    const lines = await told(sql)
    await sql.query('commit')
    return [...(done ? [done + '。'] : []), ...lines, ...(done && !write ? [NOT_YET] : [])]
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
}
