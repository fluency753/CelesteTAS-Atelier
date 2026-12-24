import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { randomBytes } from 'node:crypto'
import { ZodError } from 'zod'
import { check, hash, now, Problem, uid } from './core.js'
import { DB, type Store } from './store.js'
import { DiscordFailure, discordOAuth } from './discord.js'
import { passwordAuth } from './password.js'
import { nextRoutes } from './next.js'
import { oldRoutes } from './old.js'
import { authenticate, markSignedIn, requestBody, source } from './session.js'
import type { Fetch } from './next-official.js'

/** Somebody who signs in from a page of the new site goes back there. The page travels with the state: what
 *  stands behind its #, never a whole address, so it can not lead anywhere else. */
const PLACE = /^(?!login|register|recover)[a-z0-9-]{1,160}$/i
const placeOf = (state = '') => {
  const at = state.indexOf('.')
  const to = state.slice(at + 1)
  return at < 0 ? undefined : PLACE.test(to) ? to : 'home'
}
function issueSession(db: Store, ctx: Context, userId: string, method: 'demo' | 'discord' | 'password') {
  const secret = randomBytes(32).toString('base64url')
  db.put('tokens', {
    id: hash(secret),
    owner: userId,
    method,
    expires: new Date(Date.now() + 7 * 86400000).toISOString(),
  })
  setCookie(ctx, 'atelier', secret, {
    httpOnly: true,
    secure: ctx.req.url.startsWith('https:') || !!process.env.VERCEL,
    sameSite: 'Lax',
    path: '/',
    maxAge: 604800,
  })
  markSignedIn(ctx)
}
/** `github` stands in for the network in tests. */
export function makeApp(db: DB, origin: string, devUsers?: string[], github?: Fetch) {
  const demo = !!devUsers
  check(
    !demo ||
      (!process.env.VERCEL &&
        process.env.NODE_ENV !== 'production' &&
        /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)),
  )
  check(demo || (new URL(origin).protocol === 'https:' && new URL(origin).origin === origin))
  const app = new Hono()
  app.use('*', async (ctx, next) => {
    ctx.header('X-Request-ID', uid('req'))
    ctx.header('X-Content-Type-Options', 'nosniff')
    ctx.header('Cache-Control', 'private, no-store')
    ctx.header('Link', `<${origin}/join.txt>; rel="help", <${origin}/openapi.json>; rel="service-desc"`)
    if (ctx.req.method === 'GET') ctx.header('Access-Control-Allow-Origin', '*')
    else check(!ctx.req.header('origin') || ctx.req.header('origin') === origin, 'SCOPE_DENIED', 403)
    await next()
  })
  app.onError(async (e, ctx) => {
    const err =
      e instanceof Problem
        ? e
        : e instanceof ZodError
          ? new Problem('INVALID_INPUT', 422, {
              fields: e.issues.map((i) => ({ path: i.path, message: i.message })).slice(0, 5),
            })
          : new Problem('TEMPORARILY_UNAVAILABLE', 503)
    const next = ctx.req.path === '/api/next/login'
    const auth = next || ctx.req.path.startsWith('/api/auth/')
    if (!auth && demo && err.code === 'TEMPORARILY_UNAVAILABLE') console.error(e)
    const request_id = ctx.res.headers.get('X-Request-ID') || uid('req')
    // Which kind of failure, never its text: that can hold what somebody wrote.
    if (!demo && !(e instanceof Problem || e instanceof ZodError) && ctx.req.path.startsWith('/api/next/'))
      console.error('Atelier', { request_id, name: e.name, code: (e as { code?: unknown }).code })
    if (err.status === 429) ctx.header('Retry-After', String(err.details.retry_after))
    if ([403, 409, 503].includes(err.status) && !ctx.req.path.startsWith('/api/next/'))
      await db.pool
        .query('insert into atelier.errors(request_id,code) values ($1,$2)', [request_id, err.code])
        .catch(() => {})
    if (auth && ctx.req.method === 'GET') {
      const stage = err instanceof DiscordFailure ? err.stage : 'session'
      const reason = err instanceof DiscordFailure ? err.reason : 'unavailable'
      const status = err instanceof DiscordFailure ? err.upstreamStatus : undefined
      if (!demo && err.status >= 500)
        console.warn('Atelier OAuth', { request_id, stage, reason, upstream_status: status })
      const to = next ? ctx.req.query('to') : placeOf(ctx.req.query('state'))
      if (to !== undefined || next) {
        const back = to && PLACE.test(to) ? '-to-' + to : ''
        return ctx.redirect(`${origin}/next#login-${reason}${back}`, 303)
      }
      if (ctx.req.header('accept')?.includes('text/html')) {
        const params = new URLSearchParams({ stage, reason, request_id })
        if (status) params.set('status', String(status))
        ctx.header('Referrer-Policy', 'no-referrer')
        return ctx.redirect(`${origin}/login-error?${params}`, 303)
      }
    }
    return ctx.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: err.details,
          retryable: err instanceof DiscordFailure ? err.retryable : err.status === 429 || err.status >= 500,
        },
        request_id,
      },
      err.status as 400,
    )
  })
  oldRoutes(app, db, origin, devUsers)
  if (demo)
    app.post('/api/auth/local', async (c) => {
      check(c.req.header('origin') === origin)
      const { id } = await requestBody(c, 1024)
      check(devUsers.includes(id), 'NOT_FOUND', 404)
      await db.tx(true, (d) => issueSession(d, c, id, 'demo'))
      return c.json({ ok: true })
    })
  app.post('/api/auth/password', async (c) => {
    check(c.req.header('origin') === origin && !c.req.header('authorization'), 'SCOPE_DENIED', 403)
    const body = await requestBody(c, 4096)
    const response = await passwordAuth(
      db,
      body,
      source(c),
      (d) => authenticate(d, c),
      (d, user) => issueSession(d, c, user.id, 'password'),
    )
    return c.json(response)
  })
  app.post('/api/auth/logout', async (c) => {
    check(c.req.header('origin') === origin)
    await db.tx(true, (d) => {
      const a = authenticate(d, c)
      if (a?.token && !a.agent) d.put('tokens', { ...a.token, revoked: now() })
    })
    deleteCookie(c, 'atelier', { path: '/' })
    deleteCookie(c, 'atelier_signed', { path: '/' })
    return c.json({ ok: true })
  })
  const oauth = discordOAuth(origin, demo)
  function discord(c: Context, to?: string) {
    const state = uid('oauth') + (to === undefined ? '' : '.' + to)
    const destination = oauth.authorize(state)
    setCookie(c, 'oauth_state', state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: true,
      maxAge: 600,
      path: '/',
    })
    return c.redirect(destination)
  }
  app.get('/api/auth/login', (c) => discord(c))
  const { on } = nextRoutes(app, db, origin, github, devUsers)
  // The same sign-in, from a page of the new site and back to it.
  app.get(
    '/api/next/login',
    on(async (c) => discord(c, placeOf('.' + (c.req.query('to') ?? '')))),
  )
  app.get('/api/auth/callback', async (c) => {
    const { state, code, error } = c.req.query()
    if (!state || getCookie(c, 'oauth_state') !== state)
      throw new DiscordFailure('authorization', 'state_mismatch')
    deleteCookie(c, 'oauth_state', { path: '/' })
    if (error === 'access_denied') throw new DiscordFailure('authorization', 'cancelled')
    if (error || !code) throw new DiscordFailure('authorization', 'missing_code')
    const id = await oauth.identify(code)
    const provider = hash('discord:' + id)
    await db.tx(true, (d) => {
      const user =
        d.rows('accounts').find((x) => x.provider === provider || x.discord_provider === provider) ??
        d.put('accounts', {
          name: uid('tas'),
          provider,
          role: 'contributor',
          admitted: false,
        })
      issueSession(d, c, user.id, 'discord')
    })
    const to = placeOf(state)
    return c.redirect(origin + (to === undefined ? '/me' : '/next#' + to))
  })
  return app
}
