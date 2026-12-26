import { Hono, type Context } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { ZodError } from 'zod'
import { accountByDiscord, alone, endSession, save, session } from './accounts.js'
import { check, hash, Problem, uid } from './core.js'
import type { DB } from './store.js'
import { DiscordFailure, discordOAuth } from './discord.js'
import { passwordAuth } from './login.js'
import { cloudOf, type Later } from './next-cloud.js'
import { closed, guide, openapi } from './next-docs.js'
import { alsoInEnglish } from './next-words.js'
import { nextRoutes } from './next.js'
import { markSignedIn, requestBody, source, whoIs } from './session.js'
import type { Fetch } from './next-official.js'

/** Somebody who signs in from a page goes back there. The page travels with the state: what stands behind
 *  its #, never a whole address, so it can not lead anywhere else. */
const PLACE = /^(?!login|register|recover)[\p{L}\p{N}_/-]{1,160}$/iu
const placeOf = (state = '') => {
  const at = state.indexOf('.')
  const to = state.slice(at + 1)
  return at < 0 ? undefined : PLACE.test(to) ? to : 'home'
}
/** The secret of a session, for the browser alone. */
function giveSession(ctx: Context, secret: string) {
  setCookie(ctx, 'atelier', secret, {
    httpOnly: true,
    secure: ctx.req.url.startsWith('https:') || !!process.env.VERCEL,
    sameSite: 'Lax',
    path: '/',
    maxAge: 604800,
  })
  markSignedIn(ctx)
}
/** `github` and `cloud` stand in for the network in tests. `later`: how something goes on after the answer. */
export function makeApp(
  db: DB,
  origin: string,
  devUsers?: string[],
  github?: Fetch,
  cloud = cloudOf(process.env),
  later: Later = (work) => void work(),
) {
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
    const broken = !(e instanceof Problem || e instanceof ZodError)
    const kind = (e as { code?: unknown }).code
    if (!demo && broken && ctx.req.path.startsWith('/api/next/'))
      console.error('Atelier', { request_id, name: e.name, code: kind })
    if (err.status === 429) ctx.header('Retry-After', String(err.details.retry_after))
    // What an administrator can look up afterwards: failures, not refusals.
    if (broken || (err.status >= 500 && !['NOT_READY', 'DESK_PAUSED', 'DESK_FULL'].includes(err.code))) {
      const about = err instanceof DiscordFailure ? [err.stage, err.reason, err.upstreamStatus] : []
      const code = [err.code, ...about, broken && (kind ?? e.name)].filter(Boolean).join(' ').slice(0, 120)
      const sql = `with old as (delete from atelier.errors where time<now()-interval '7 days')
        insert into atelier.errors(request_id,code) values ($1,$2)`
      const noted = db.pool.query(sql, [request_id, code]).catch(() => {})
      // Where the database is what fails, nobody has to wait for it twice.
      await Promise.race([noted, new Promise((done) => setTimeout(done, 1500).unref())])
    }
    if (auth && ctx.req.method === 'GET') {
      const stage = err instanceof DiscordFailure ? err.stage : 'session'
      const reason = err instanceof DiscordFailure ? err.reason : 'unavailable'
      const status = err instanceof DiscordFailure ? err.upstreamStatus : undefined
      if (!demo && err.status >= 500)
        console.warn('Atelier OAuth', { request_id, stage, reason, upstream_status: status })
      const to = next ? ctx.req.query('to') : placeOf(ctx.req.query('state'))
      if (to !== undefined || next || ctx.req.header('accept')?.includes('text/html')) {
        const back = to && PLACE.test(to) ? '-to-' + to : ''
        return ctx.redirect(encodeURI(`${origin}/#login-${reason}${back}`), 303)
      }
    }
    return ctx.json(
      {
        error: {
          code: err.code,
          message: err.message,
          details: { ...err.details, ...alsoInEnglish(err.details.say) },
          retryable: err instanceof DiscordFailure ? err.retryable : err.status === 429 || err.status >= 500,
        },
        request_id,
      },
      err.status as 400,
    )
  })
  app.get('/join.txt', (c) => c.text(guide(origin, 'en', !!cloud)))
  app.get('/join.zh.txt', (c) => c.text(guide(origin, 'zh', !!cloud)))
  app.get('/openapi.json', (c) => c.json(openapi(origin, !!cloud)))
  if (demo)
    app.post('/api/auth/local', async (c) => {
      check(c.req.header('origin') === origin)
      const { id } = await requestBody(c, 1024)
      check(devUsers.includes(id), 'NOT_FOUND', 404)
      giveSession(c, await db.work((sql) => session(sql, id, 'demo')))
      return c.json({ ok: true })
    })
  app.post('/api/auth/password', async (c) => {
    check(c.req.header('origin') === origin && !c.req.header('authorization'), 'SCOPE_DENIED', 403)
    const body = await requestBody(c, 4096)
    const { secret, browser, ...answer } = await passwordAuth(
      db,
      body,
      source(c),
      () => whoIs(db.pool, c),
      getCookie(c, 'atelier_browser'),
    )
    giveSession(c, secret)
    // Only the server reads it: this browser got in before, so somebody who guesses does not keep it out.
    setCookie(c, 'atelier_browser', browser, {
      httpOnly: true,
      secure: c.req.url.startsWith('https:') || !!process.env.VERCEL,
      sameSite: 'Lax',
      path: '/api/auth',
      maxAge: 180 * 86400,
    })
    return c.json({ ok: true, ...answer })
  })
  app.post('/api/auth/logout', async (c) => {
    check(c.req.header('origin') === origin)
    const a = await whoIs(db.pool, c)
    if (a?.token && !a.agent) await endSession(db.pool, a.token.id)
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
  const { on } = nextRoutes(app, db, origin, github, devUsers, cloud, later)
  // The same sign-in, from a page and back to it.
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
    const secret = await db.work(async (sql) => {
      await alone(sql, 'atelier login ' + provider)
      const user =
        (await accountByDiscord(sql, provider)) ??
        (await save(sql, 'accounts', {
          name: uid('tas'),
          provider,
          role: 'contributor',
          admitted: false,
        }))
      return session(sql, user.id, 'discord')
    })
    giveSession(c, secret)
    return c.redirect(encodeURI(`${origin}/#${placeOf(state) ?? 'mine'}`))
  })
  // The old site is closed, for reading and for writing. Whoever still asks is told where things went.
  app.all('/api/v1/*', (c) => c.json(closed(origin, c.res.headers.get('X-Request-ID')!), 410))
  return app
}
