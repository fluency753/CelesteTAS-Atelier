// Signing up and in with a user name and a password, and what changes the ways into an account. Only hashes
// are kept: of the user name, of the password, of the code for when the password is lost.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  accountById,
  accountByLogin,
  alone,
  note,
  save,
  session,
  signOut,
  type Account,
  type Credentials,
  type Person,
  type Token,
} from './accounts.js'
import { check, hash, uid } from './core.js'
import type { DB } from './store.js'

const name = z
  .string()
  .max(100)
  .transform((s) => s.trim().normalize('NFKC').toLowerCase())
  .pipe(z.string().regex(/^[\p{L}\p{N}_-]{3,32}$/u))
/** Any will do. The page says when one is short. */
const password = z.string().min(1).max(256)
const input = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('register'), username: name, password }),
  z.strictObject({ mode: z.literal('login'), username: name, password }),
  z.strictObject({
    mode: z.literal('recover'),
    username: name,
    password,
    recovery_code: z.string().trim().min(1).max(128),
  }),
  z.strictObject({ mode: z.literal('link'), username: name, password }),
  z.strictObject({
    mode: z.literal('merge'),
    username: name,
    password,
    keep: z.enum(['discord', 'password']),
    confirm: z.literal(true),
  }),
  z.strictObject({ mode: z.literal('change'), current_password: password, password }),
])
const dummySalt = randomBytes(16).toString('hex')

function derive(value: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      value,
      Buffer.from(salt, 'hex'),
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    )
  })
}
/** Takes as long when there is no such account. */
export async function matches(value: string, stored?: Credentials) {
  const [scheme, salt, digest] = stored?.verifier.split('$') ?? []
  const actual = await derive(value, salt || dummySalt)
  return scheme === 'scrypt-v1' && timingSafeEqual(actual, Buffer.from(digest, 'hex'))
}
async function made(login: string, value: string): Promise<[Credentials, code: string]> {
  const salt = randomBytes(16).toString('hex')
  const digest = await derive(value, salt)
  const code = randomBytes(24).toString('base64url')
  return [{ login, verifier: `scrypt-v1$${salt}$${digest.toString('hex')}`, recovery: hash(code) }, code]
}
/** Signed in with Discord in the last ten minutes: it is still the same person. */
export const isFresh = (t?: Token) => t?.method === 'discord' && Date.parse(t.time) > Date.now() - 600000

/** How long a browser is known to an account after it signed in. */
const KNOWN = 180
const knows = (login: string, browser: string) => 'home:' + hash(login + ' ' + browser)
/** A few tries for each user name. Somebody who only knows the name would keep its owner out with that, so a
 *  browser that got in before has tries of its own. */
async function attempt(db: DB, login: string, browser?: string) {
  const known =
    browser &&
    (await db.pool.query('select from atelier.quotas where id=$1 and expires>now()', [knows(login, browser)]))
      .rowCount
  await db.quota(known ? knows(login, browser) : login, 'account-auth', 12, 600)
}
const remember = (sql: PoolClient, login: string, browser: string) =>
  sql.query(
    `insert into atelier.quotas(id,used,expires) values ($1,1,now()+make_interval(days=>${KNOWN}))
     on conflict(id) do update set expires=excluded.expires`,
    [knows(login, browser)],
  )

/** `browser`: what it was given when it signed in some time before. The answer has the secret of the new
 *  session, and the browser to be known by from now on. */
export async function passwordAuth(
  db: DB,
  raw: unknown,
  ip: string,
  who: () => Promise<Person | undefined>,
  browser: string = randomBytes(18).toString('base64url'),
): Promise<{ secret: string; browser: string; recovery_code?: string }> {
  await db.quota(ip, 'auth', 30, 600)
  const parsed = input.safeParse(raw)
  check(parsed.success, 'INVALID_CREDENTIAL_FORMAT', 422)
  const data = parsed.data
  const login = 'username' in data ? hash('login:' + data.username) : undefined
  if (login) await attempt(db, login, browser)
  if (data.mode === 'register') await db.quota(ip, 'register', 5, 3600)
  const a = await who()
  check(!a?.agent, 'SCOPE_DENIED', 403)
  /** The end of all of them: signed in, and the browser is known. */
  const enter = async (sql: PoolClient, account: Account, recovery_code?: string) => {
    await remember(sql, account.credentials!.login, browser)
    return { secret: await session(sql, account.id, 'password'), browser, recovery_code }
  }

  if (data.mode === 'merge') {
    check(a && !a.user.suspended && !a.user.credentials && a.user.provider, 'SCOPE_DENIED', 403)
    check(isFresh(a.token), 'REAUTH_REQUIRED', 401)
    const local = await accountByLogin(db.pool, login!)
    check((await matches(data.password, local?.credentials)) && local, 'BAD_CREDENTIALS', 401)
    return db.work(async (sql) => {
      // In the same order for everybody, so that two of them never wait for each other.
      const both = [a.user.id, local.id].sort()
      const rows = new Map<string, Account | undefined>()
      for (const id of both) rows.set(id, await accountById(sql, id, true))
      const [current, other] = [rows.get(a.user.id), rows.get(local.id)]
      check(
        current && !current.credentials && other?.credentials?.verifier === local.credentials!.verifier,
        'AUTH_CHANGED',
        409,
      )
      check(
        other.provider === login && !other.discord_provider && !other.suspended && other.id !== current.id,
        'ALREADY_LINKED',
        409,
      )
      const [target, retire] = data.keep === 'discord' ? [current, other] : [other, current]
      check(await isBlank(sql, retire), 'ACCOUNT_NOT_EMPTY', 409)
      await signOut(sql, both)
      await save(sql, 'accounts', {
        id: retire.id,
        rev: retire.rev,
        name: uid('retired'),
        retired: true,
        suspended: true,
        role: 'contributor',
      })
      const merged = await save(sql, 'accounts', {
        ...target,
        credentials: other.credentials,
        ...(data.keep === 'password' && { discord_provider: current.provider }),
      })
      await note(sql, 'merge_login', retire.id, target.id)
      return enter(sql, merged)
    })
  }
  if (data.mode === 'change' || data.mode === 'link') {
    check(a && !a.user.suspended, 'AUTH_REQUIRED', 401)
    const { user } = a
    if (data.mode === 'link') {
      check(!user.credentials, 'ALREADY_LINKED', 409)
      check(isFresh(a.token), 'REAUTH_REQUIRED', 401)
      check(!(await accountByLogin(db.pool, login!)), 'LOGIN_UNAVAILABLE', 409)
    } else check(await matches(data.current_password, user.credentials), 'BAD_CREDENTIALS', 401)
    const [credentials, code] = await made(login ?? user.credentials!.login, data.password)
    return db.work(async (sql) => {
      if (login) await alone(sql, 'atelier login ' + login)
      check(!login || !(await accountByLogin(sql, login)), 'LOGIN_UNAVAILABLE', 409)
      return enter(sql, await replace(sql, user, credentials, 'password_' + data.mode), code)
    })
  }
  check(!a, 'ALREADY_SIGNED_IN', 409)
  const account = await accountByLogin(db.pool, login!)
  if (data.mode === 'register') {
    check(!account, 'LOGIN_UNAVAILABLE', 409)
    const [credentials, code] = await made(login!, data.password)
    return db.work(async (sql) => {
      await alone(sql, 'atelier login ' + login)
      check(!(await accountByLogin(sql, login!)), 'LOGIN_UNAVAILABLE', 409)
      const user = await save(sql, 'accounts', {
        name: uid('tas'),
        provider: login,
        role: 'contributor',
        admitted: false,
        credentials,
      })
      return enter(sql, user, code)
    })
  }
  if (data.mode === 'login') {
    check((await matches(data.password, account?.credentials)) && account, 'BAD_CREDENTIALS', 401)
    return db.work(async (sql) => enter(sql, await unchanged(sql, account)))
  }
  const expected = Buffer.from(account?.credentials?.recovery ?? hash(dummySalt), 'hex')
  const given = Buffer.from(hash(data.recovery_code), 'hex')
  check(timingSafeEqual(expected, given) && account, 'BAD_CREDENTIALS', 401)
  const [credentials, code] = await made(login!, data.password)
  return db.work(async (sql) =>
    enter(sql, await replace(sql, account, credentials, 'password_recover', true), code),
  )
}
/** Working out the hash of a password takes a while, and no row is locked meanwhile. */
async function unchanged(sql: PoolClient, was: Account) {
  const now = await accountById(sql, was.id, true)
  check(now && now.credentials?.verifier === was.credentials?.verifier, 'AUTH_CHANGED', 409)
  return now
}
/** Another password: every other browser is signed out, and after `recover` the programs as well. */
async function replace(
  sql: PoolClient,
  was: Account,
  credentials: Credentials,
  action: string,
  programs = false,
) {
  const user = await save(sql, 'accounts', { ...(await unchanged(sql, was)), credentials })
  await signOut(sql, [user.id], programs)
  await note(sql, action, user.id, user.id)
  return user
}
/** Only an account with nothing to it can be given up for another one. Neither what it may do nor what is in its
 *  name can move. What it sent in here stays its owner's. */
async function isBlank(sql: PoolClient, a: Account) {
  const { rowCount } = await sql.query(
    `select from atelier.agents where owner=$1 union all
     select from atelier.events where d->>'action'='merge_login' and d->>'owner'=$1 union all
     select from atelier_desk.names where account=$1 union all
     select from atelier_desk.keepers where account=$1`,
    [a.id],
  )
  return a.role === 'contributor' && !a.admitted && !rowCount
}
