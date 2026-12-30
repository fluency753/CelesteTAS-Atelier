// The account that sends in what others found, for them: exgota's change counts for exgota, see SENDERS. Nobody can
// sign in to it, there is only a token for a program. That goes into a file and is never shown.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { Pool, PoolClient } from 'pg'
import { SIGNER, newProgram, nameTaken, note, save, signOut, type Account } from '../server/accounts.js'
import { hash } from '../server/core.js'
import { fits } from '../server/names.js'
import { LIMITS } from '../next/desk.js'
import { Refused } from './next-build.js'
import { NOT_YET } from './next-desk.js'

export const PROXY = 'proxy，proxy make <名字>，proxy token，proxy off'
/** As long as a token can last. */
const DAYS = 365
const STAGES = { listed: '列表里', waiting: '待审', returned: '退回的', withdrawn: '撤下的' }

async function find(sql: PoolClient) {
  const { rows } = await sql.query<{ d: Account }>("select d from atelier.accounts where d->>'proxy'='true'")
  return rows[0]?.d
}
/** What there is, line by line. Of the token no more than whether the one in the file is good. */
async function told(sql: PoolClient, file: string) {
  const a = await find(sql)
  if (!a) return ['还没有代交账号。']
  const { rows: tokens } = await sql.query<{ id: string; expires: string }>(
    `select id,d->>'expires' as expires from atelier.tokens
     where owner=$1 and agent is not null and d->>'revoked' is null and (d->>'expires')::timestamptz>now()`,
    [a.id],
  )
  const { rows: found } = await sql.query<{ name: string; stage: keyof typeof STAGES; n: number }>(
    `select ${SIGNER} as name,s.stage,count(*)::int as n from atelier_desk.submissions s
     where s.owner=$1 and ${SIGNER} is not null
     group by 1,2 order by 1,2`,
    [a.id],
  )
  const secret = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  const live = tokens.find((t) => t.id === hash(secret))
  return [
    `代交账号：${a.name}${a.suspended ? '，停用了' : ''}。登录不了，每天能交 ${a.admitted ? 30 : 5} 份。`,
    live
      ? `令牌：在 ${file} 里，能用到 ${live.expires.slice(0, 10)}。`
      : tokens.length
        ? `令牌：有一个能用的，不在 ${file} 里。要新的就 proxy token，旧的跟着作废。`
        : '令牌：没有能用的。',
    found.length
      ? `替别人交的：${found.map((r) => `${r.name} ${STAGES[r.stage]} ${r.n} 条`).join('，')}。`
      : '替别人交的：还没有。',
  ]
}

/** `file`: where the token goes. */
export async function proxy(
  db: Pool,
  [what, name, more]: string[],
  write: boolean,
  file: string,
): Promise<string[]> {
  const sql = await db.connect()
  const fresh = file + '.new'
  try {
    await sql.query(write ? 'begin' : 'begin read only')
    const a = await find(sql)
    let done = ''
    if (what === 'make' && name && !more) {
      if (a) throw new Refused(`已经有了，叫 ${a.name}`)
      const [min, max] = LIMITS.name
      if (!fits(name, LIMITS.name))
        throw new Refused(`名字要 ${min} 到 ${max} 个字，只能用文字、数字、_ 和 -`)
      if (write) {
        if (await nameTaken(sql, name, '')) throw new Refused('这个名字有人用了，或者太像别人的名字')
        const made = await save(sql, 'accounts', { name, role: 'contributor', admitted: true, proxy: true })
        await note(sql, 'account_proxy', made.id, made.id)
      }
      done = `代交账号 ${name}，登录不了，每天能交 30 份`
    } else if ((what === 'token' || what === 'off') && !name) {
      if (!a) throw new Refused('还没有代交账号，先 proxy make <名字>')
      done = what === 'token' ? `新的令牌写进 ${file}，能用 ${DAYS} 天，以前的作废` : '令牌都作废'
      if (write) {
        await signOut(sql, [a.id], true)
        if (what === 'token') {
          const { secret } = await newProgram(sql, a.id, '代交', DAYS)
          writeFileSync(fresh, secret + '\n', { mode: 0o600 })
        }
      }
    } else if (what) throw new Refused('要写成：' + PROXY)
    await sql.query('commit')
    if (existsSync(fresh)) renameSync(fresh, file)
    return [
      ...(done ? [`${write ? '做好了' : '会这样改'}：${done}。`] : []),
      ...(await told(sql, file)),
      ...(done && !write ? [NOT_YET] : []),
    ]
  } catch (e) {
    await sql.query('rollback')
    rmSync(fresh, { force: true })
    throw e
  } finally {
    sql.release()
  }
}
