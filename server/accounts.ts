// Accounts, who is signed in, and the programs that send things in for somebody. They are in the tables the
// old site had: a row is one JSON document, `d`. Every question here reads the few rows it is about, and
// whatever changes something locks those rows and no others.
import { randomBytes } from 'node:crypto'
import type { PoolClient } from 'pg'
import { Problem, check, hash, now, uid } from './core.js'
import { alike } from './names.js'

/** A connection, or the pool when one question is all there is. */
export type Sql = Pick<PoolClient, 'query'>
type Row = { id: string; rev: number; time: string }
export type Credentials = { login: string; verifier: string; recovery: string }
export type Account = Row & {
  /** The public name. */
  name: string
  role: 'admin' | 'contributor'
  /** May send more in a day. */
  admitted?: boolean
  suspended?: boolean
  /** Nobody can sign in to it any more: it was joined to another one, or `closed` by its owner. */
  retired?: boolean
  closed?: boolean
  /** It sends in what others found, and only a program does that, with a token. What it sent belongs to whoever stands
   *  in the credit, and nobody can sign in to it. The command `proxy` makes one. */
  proxy?: boolean
  /** The hash of the first way in: a user name or a Discord account. */
  provider?: string
  discord_provider?: string
  credentials?: Credentials
}
export type Token = Row & {
  owner: string
  /** The program it is for. Without one it is the session of a browser. */
  agent?: string
  method?: 'demo' | 'discord' | 'password'
  prefix?: string
  expires: string
  revoked?: string
}
export type Agent = Row & {
  owner: string
  name: string
  scopes: string[]
  map?: string
  category?: string
  revoked?: string
}
export type Actor = { user: Account; token?: Token; agent?: Agent }
/** `ids`: the account, and one that was merged into it. What that one sent belongs to the same person. */
export type Person = Actor & { ids: string[] }

/* ---------- rows ---------- */
type Tables = { accounts: Account; tokens: Token; agents: Agent }
/** Writes a row. One that was read before goes one up in `rev`. */
export async function save<K extends keyof Tables>(
  sql: Sql,
  table: K,
  row: Omit<Tables[K], keyof Row> & Partial<Row>,
): Promise<Tables[K]> {
  const made = { time: now(), ...row, id: row.id ?? uid(table[0]), rev: (row.rev ?? 0) + 1 }
  await sql
    .query(`insert into atelier.${table}(id,d) values ($1,$2) on conflict(id) do update set d=excluded.d`, [
      made.id,
      JSON.stringify(made),
    ])
    .catch((e: { code?: string; constraint?: string }) => {
      if (e.code === '23505' && e.constraint === 'account_name') throw new Problem('NAME_TAKEN', 409)
      if (e.code === '23505' && e.constraint === 'account_provider')
        throw new Problem('LOGIN_UNAVAILABLE', 409)
      throw e
    })
  return made as unknown as Tables[K]
}
const one = async (sql: Sql, where: string, value: string, lock: boolean) =>
  (await sql.query(`select d from atelier.accounts where ${where}${lock ? ' for update' : ''}`, [value]))
    .rows[0]?.d as Account | undefined
export const accountById = (sql: Sql, id: string, lock = false) => one(sql, 'id=$1', id, lock)
export const accountByLogin = (sql: Sql, login: string, lock = false) =>
  one(sql, "d->'credentials'->>'login'=$1", login, lock)
export const accountByDiscord = (sql: Sql, provider: string) =>
  one(sql, "(d->>'provider'=$1 or d->>'discord_provider'=$1)", provider, true)
/** One after the other, for what no single row stands for. */
export const alone = (sql: Sql, what: string) =>
  sql.query('select pg_advisory_xact_lock(hashtextextended($1,0))', [what])
/** Notes down who did what to which account. */
export async function note(
  sql: Sql,
  action: string,
  target: string,
  owner: string,
  reason = '',
  more: { previous_role?: Account['role'] } = {},
) {
  await alone(sql, 'atelier events')
  const event = { id: uid('e'), rev: 1, time: now(), action, target, owner, reason, public: false, ...more }
  await sql.query(
    `insert into atelier.events(id,d) select $1,$2::jsonb||jsonb_build_object('seq',
       (select coalesce(max((d->>'seq')::bigint),0)+1 from atelier.events))`,
    [event.id, JSON.stringify(event)],
  )
}

/* ---------- names ---------- */
/** The person in a credit, "Ada" of "Ada with Model X". */
export const signer = (by: string) => by.split(' with ')[0].trim()
/** The same of what somebody sent in, out of the row `s` of atelier_desk.submissions. */
export const SIGNER = "btrim(split_part(s.d#>>'{entry,by,0}',' with ',1))"
/** Whom the names in the credits of what was sent in for others belong to, once they have an account. */
export const CLAIMED = `(select n.account from atelier_desk.names n where lower(n.name)=lower(${SIGNER}))`
/** Whether somebody else has this name, or one that looks like it. The names our own list is signed with
 *  belong to somebody as well, and so do those of whom something was sent in for: they have a page here. */
export async function nameTaken(sql: Sql, name: string, except: string) {
  await alone(sql, 'atelier names')
  const { rows } = await sql.query<{ name: string }>(
    `select d->>'name' as name from atelier.accounts where id<>$1 union all
     select name from atelier_desk.names where account<>$1 union all
     select ${SIGNER} from atelier_desk.submissions s join atelier.accounts a on a.id=s.owner
       where a.d->>'proxy'='true' and (s.stage<>'withdrawn' or s.log @> '[{"what":"listed"}]')
         and ${CLAIMED} is distinct from $1`,
    [except],
  )
  return rows.some((r) => r.name && alike(r.name, name))
}

/* ---------- who is asking ---------- */
export async function whoHas(
  sql: Sql,
  key: string | undefined,
  program: boolean,
): Promise<Person | undefined> {
  if (!key && !program) return undefined
  const { rows } = await sql.query<{ t: Token; a: Account; g: Agent | null; merged: string[] | null }>(
    `select t.d as t,a.d as a,g.d as g,
       (select array_agg(e.d->>'target') from atelier.events e
        where e.d->>'action'='merge_login' and e.d->>'owner'=a.id) as merged
     from atelier.tokens t join atelier.accounts a on a.id=t.owner
       left join atelier.agents g on g.id=t.agent where t.id=$1`,
    [hash(key ?? '')],
  )
  const [row] = rows
  const live = row && !row.t.revoked && Date.parse(row.t.expires) > Date.now() && (program || !row.a.proxy)
  // A browser with an old session is somebody who is not signed in. A program has to be told.
  if (!live && !program) return undefined
  check(live && !!row.t.agent === program, 'TOKEN_REVOKED', 401)
  check(!program || (row.g && !row.g.revoked && row.g.owner === row.t.owner), 'TOKEN_REVOKED', 401)
  return { user: row.a, token: row.t, agent: row.g ?? undefined, ids: [row.a.id, ...(row.merged ?? [])] }
}
export const isAdmin = (a?: Actor) => !!a && !a.agent && a.user.role === 'admin' && !a.user.suspended
/** The accounts that look after the others. Nobody can change them here, not even each other: the command
 *  `people` can. */
export const isKeeper = async (sql: Sql, id: string) =>
  !!(await sql.query('select from atelier_desk.keepers where account=$1', [id])).rowCount

/* ---------- sessions and tokens ---------- */
const WEEK = 7 * 86400e3
/** Signs somebody in, and gives the secret for their browser. Sessions of theirs that are over go. */
export async function session(sql: Sql, owner: string, method: Token['method']) {
  await sql.query(
    `delete from atelier.tokens where owner=$1 and agent is null
       and ((d->>'expires')::timestamptz<now() or d->>'revoked' is not null)`,
    [owner],
  )
  const secret = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + WEEK).toISOString()
  await save(sql, 'tokens', { id: hash(secret), owner, method, expires })
  return secret
}
const END = `d=d||jsonb_build_object('revoked',$2::text,'rev',(d->>'rev')::int+1)`
/** Signs out every browser of these accounts, and the programs too when `all` is said. */
export async function signOut(sql: Sql, owners: string[], all = false) {
  await sql.query(
    `update atelier.tokens set ${END} where owner=any($1) and d->>'revoked' is null${all ? '' : ' and agent is null'}`,
    [owners, now()],
  )
  if (all)
    await sql.query(`update atelier.agents set ${END} where owner=any($1) and d->>'revoked' is null`, [
      owners,
      now(),
    ])
}
export const endSession = (sql: Sql, id: string) =>
  sql.query(`update atelier.tokens set ${END} where id=$1 and agent is null`, [id, now()])

/** The one thing a program may do. */
export const SENDS = 'candidate:write'
/** Whether it may, for this chapter. Tokens of the old site could be for one map and one category. */
export const maySend = ({ agent: g }: Actor, chapter?: string) =>
  !g ||
  (g.scopes.includes(SENDS) &&
    (!chapter || ((!g.map || g.map === chapter) && (!g.category || g.category === 'main'))))
export async function newProgram(sql: Sql, owner: string, name: string, days: number) {
  const agent = await save(sql, 'agents', { owner, name, scopes: [SENDS] })
  const secret = 'at_' + randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + days * 86400e3).toISOString()
  await save(sql, 'tokens', {
    id: hash(secret),
    agent: agent.id,
    owner,
    prefix: secret.slice(0, 10),
    expires,
  })
  return { id: agent.id, secret, expires }
}
/** Says whether there was one of that owner. */
export async function endProgram(sql: Sql, owner: string, id: string) {
  const { rowCount } = await sql.query(
    `update atelier.agents set d=d||jsonb_build_object('revoked',coalesce(d->>'revoked',$3::text))
     where id=$1 and owner=$2`,
    [id, owner, now()],
  )
  return !!rowCount
}
