// The account beyond signing in: tokens for programs that send things in for somebody, and what only an
// administrator gets to see and to change. The rules for both are those of the old site (domain.ts).
import type { Context, Hono } from 'hono'
import { ZodError } from 'zod'
import { LIMITS, type Admin, type NewToken, type Tokens } from '../next/desk.js'
import { Problem, check } from './core.js'
import { write } from './domain.js'
import { bad, reviewer, withDiscord, words, type Desk, type Person } from './next-desk.js'
import { moment } from './next-official.js'
import type { DB, Row as OldRow, Store } from './store.js'

const DAY = 86400
/** How many tokens somebody may have at a time. */
const MOST = 10
const ACTIONS = ['suspend', 'resume', 'admit', 'admin', 'contributor']
/** What the rules of the old site say with a code only. */
const SAY: Record<string, string> = {
  REVISION_CONFLICT: '这个账号刚刚有人改过。刷新以后再看一遍。',
  CONFIRM_REQUIRED: '设审核员、取消审核员要确认一次。',
  ACCOUNT_SUSPENDED: '这个账号停用了。先恢复，再设成审核员。',
}

export function accountRoutes(app: Hono, db: DB, origin: string, { on, person, writer, form }: Desk) {
  const rows = async <T>(sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows as T[]
  /** Runs one of the old rules as this person, and says in words why it does not go through. `field`: what
   *  was written, which has some rules of its own. */
  const rule = <T>(a: Person, field: string, work: (d: Store, a: { user: OldRow; token?: OldRow }) => T) =>
    db
      .tx(true, (d) => work(d, { user: d.get('accounts', a.user.id), token: a.token }))
      .catch((e): never => {
        if (e instanceof ZodError) bad(field, '里面有不能写的字，换个说法。')
        if (e instanceof Problem && SAY[e.code])
          throw new Problem(e.code, e.status, { ...e.details, say: SAY[e.code] })
        throw e
      })
  const missing = (say: string): never => {
    throw new Problem('NOT_FOUND', 404, { say })
  }
  const id = (c: Context) => c.req.param('id')!

  /* ---------- tokens ---------- */
  /** Only somebody at a browser. A token can neither make another one nor look at them. */
  const alone = (a: Person) => {
    check(!a.agent, 'SCOPE_DENIED', 403, { say: '令牌只能自己在网页上管。' })
    return a
  }
  const own = (a: Person) =>
    rows<{ g: OldRow; t: OldRow }>(
      `select g.d as g,t.d as t from atelier.agents g join atelier.tokens t on t.agent=g.id
       where g.owner=$1 and g.d->>'revoked' is null and t.d->>'revoked' is null
       order by g.d->>'time' desc,g.id limit 100`,
      [a.user.id],
    )
  app.get(
    '/api/next/tokens.json',
    on(async (c) =>
      c.json({
        items: (await own(alone(await person(c)))).map(({ g, t }) => ({
          id: g.id,
          name: g.name,
          prefix: t.prefix,
          made: moment(g.time),
          expires: moment(t.expires),
        })),
      } satisfies Tokens),
    ),
  )
  app.post(
    '/api/next/tokens',
    on(async (c) => {
      const a = alone(await writer(c))
      const body = await form(c, 1024)
      const name = words(body.name, 'name', '名字', LIMITS.token)
      const [min, max] = LIMITS.days
      const { days } = body
      if (!(Number.isInteger(days) && days >= min && days <= max)) bad('days', `要写 ${min} 到 ${max} 天。`)
      const live = (await own(a)).filter(({ t }) => Date.parse(t.expires) > Date.now()).length
      check(live < MOST, 'TOO_MANY', 409, { say: `已经有 ${live} 个令牌了，先撤销不用的。` })
      await db.quota(a.user.id, 'desk-token', 20, DAY)
      const agent = { name, type: 'ai', scopes: ['candidate:write'], days }
      const made = await rule(
        a,
        'name',
        (d, me) => write(d, me, 'me/agents', 'POST', agent, new URLSearchParams(), null, origin).body,
      )
      const { secret, expires } = made as NewToken
      return c.json({ id: made.id, secret, expires: moment(expires) } satisfies NewToken, 201)
    }),
  )
  app.post(
    '/api/next/tokens/:id{[\\w-]{1,80}}/revoke',
    on(async (c) => {
      const a = alone(await writer(c))
      await rule(a, 'name', (d, me) => {
        const agent = d.find('agents', id(c))
        if (agent?.owner !== me.user.id) return missing('没有这个令牌。')
        const path = 'me/agents/' + agent!.id
        if (!agent!.revoked)
          write(d, me, path, 'DELETE', null, new URLSearchParams(), String(agent!.rev), origin)
      })
      return c.json({ id: id(c) })
    }),
  )

  /* ---------- for administrators ---------- */
  app.get(
    '/api/next/admin.json',
    on(async (c) => {
      const a = await person(c)
      if (!reviewer(a)) return missing('没有这一页。')
      const accounts = await rows<{ d: OldRow; sent: number }>(
        `select a.d,(select count(*)::int from atelier_desk.submissions s
             where s.owner=a.id and s.stage<>'withdrawn') as sent
         from atelier.accounts a order by a.d->>'time' desc,a.id limit 500`,
      )
      const failures = await rows<{ code: string; times: number; last: Date; request_id: string }>(
        `select code,count(*)::int as times,max(time) as last,
           (array_agg(request_id order by time desc))[1] as request_id
         from atelier.errors where time>now()-interval '7 days' group by code order by last desc limit 30`,
      )
      const changes = await rows<{ d: OldRow; by: string | null; account: string | null }>(
        `select e.d,(select d->>'name' from atelier.accounts where id=e.d->>'owner') as by,
           (select d->>'name' from atelier.accounts where id=e.d->>'target') as account
         from atelier.events e where e.d->>'action'=any($1) order by (e.d->>'seq')::bigint desc limit 20`,
        [[...ACTIONS, 'moderator', 'trust', 'untrust', 'merge_login', 'bootstrap_admin']],
      )
      const [size] = await rows<{ bytes: number }>(
        'select pg_database_size(current_database())::float8 as bytes',
      )
      return c.json({
        accounts: accounts.map(({ d, sent }) => ({
          id: d.id,
          name: d.name,
          since: moment(d.time),
          rev: d.rev,
          reviewer: d.role === 'admin',
          suspended: !!d.suspended,
          admitted: !!d.admitted,
          retired: !!d.retired,
          discord: withDiscord(d),
          password: !!d.credentials,
          sent,
          mine: a.ids.includes(d.id),
        })),
        failures: failures.map((f) => ({ ...f, last: moment(f.last.toISOString()) })),
        changes: changes.map(({ d, by, account }) => ({
          at: moment(d.time),
          action: d.action,
          by: by ?? d.owner,
          account: account ?? d.target,
          reason: d.reason ?? '',
        })),
        database: { ...size, budget: +(process.env.DATABASE_BUDGET || 536870912) },
      } satisfies Admin)
    }),
  )
  app.post(
    '/api/next/admin/:id{[\\w-]{1,80}}',
    on(async (c) => {
      const a = await writer(c)
      if (!reviewer(a)) return missing('没有这一页。')
      const { action, reason, rev, confirm } = await form(c, 8192)
      check(ACTIONS.includes(action) && Number.isInteger(rev), 'INVALID_INPUT', 422, {
        say: '要写明 action 和 rev。',
      })
      const why = words(reason, 'reason', '原因', LIMITS.reason)
      const target = id(c)
      check(!a.ids.includes(target), 'SELF_REVIEW', 403, { say: '自己的账号要另一位审核员来改。' })
      await rule(a, 'reason', (d, me) => {
        const account = d.find('accounts', target)
        if (!account || account.retired) return missing('没有这个账号，或者已经并掉了。')
        const decision = { target, action, reason: why, confirm: confirm === true }
        write(d, me, 'moderation', 'POST', decision, new URLSearchParams(), String(rev), origin)
      })
      return c.json({ id: target })
    }),
  )
}
