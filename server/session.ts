// Who is asking, from where, and what they sent. Shared by the old site and the new one.
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { whoHas, type Sql } from './accounts.js'
import { Problem, check, hash } from './core.js'
import type { Actor } from './domain.js'
import type { Store } from './store.js'

/** What the request shows to say who sent it: the token of a program, or the session of a browser. */
export function secretOf(ctx: Context) {
  const header = ctx.req.header('Authorization')
  return { header, key: header ? header.match(/^Bearer (\S+)$/)?.[1] : getCookie(ctx, 'atelier') }
}
export const whoIs = (sql: Sql, ctx: Context) => {
  const { header, key } = secretOf(ctx)
  return whoHas(sql, key, !!header)
}
/** The same for the old site, out of everything it has. */
export function authenticate(db: Pick<Store, 'find' | 'get'>, ctx: Context): Actor | undefined {
  const { header, key } = secretOf(ctx)
  if (!header && !key) return
  const token = key && db.find('tokens', hash(key))
  if (!header && (!token || Date.parse(token.expires) <= Date.now() || token.revoked)) return
  check(
    token && !!token.agent === !!header && !token.revoked && Date.parse(token.expires) > Date.now(),
    'TOKEN_REVOKED',
    401,
  )
  const agent = token.agent ? db.get('agents', token.agent) : undefined
  check(!agent?.revoked && (!agent || agent.owner === token.owner), 'TOKEN_REVOKED', 401)
  return { user: db.get('accounts', token.owner), token, agent }
}
/** A marker beside the HttpOnly session cookie, for the page to read: whether it is worth asking who is signed
 *  in. It holds no secret and grants nothing. */
export function markSignedIn(ctx: Context) {
  setCookie(ctx, 'atelier_signed', '1', {
    secure: ctx.req.url.startsWith('https:') || !!process.env.VERCEL,
    sameSite: 'Lax',
    path: '/',
    maxAge: 604800,
  })
}
export function source(c: Context) {
  return process.env.VERCEL
    ? c.req.header('x-vercel-forwarded-for') || c.req.header('x-forwarded-for') || 'anon'
    : 'localhost'
}
export async function requestBody(ctx: Context, max: number) {
  const reader = ctx.req.raw.body?.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  while (reader) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    check(size <= max, 'LIMIT_EXCEEDED', 413, { limit: max })
    chunks.push(value)
  }
  if (!size) return {}
  check(ctx.req.header('content-type')?.startsWith('application/json'))
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new Problem('INVALID_INPUT', 400)
  }
}
