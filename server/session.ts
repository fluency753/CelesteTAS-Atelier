// Who is asking, from where, and what they sent.
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { whoHas, type Sql } from './accounts.js'
import { Problem, check } from './core.js'

/** The request shows it: the token of a program, or the session of a browser. */
export function whoIs(sql: Sql, ctx: Context) {
  const header = ctx.req.header('Authorization')
  const key = header ? header.match(/^Bearer (\S+)$/)?.[1] : getCookie(ctx, 'atelier')
  return whoHas(sql, key, !!header)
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
