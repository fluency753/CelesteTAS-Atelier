// The account beyond signing in: tokens for programs that send things in for somebody, giving it up, asking to
// become an administrator, and what administrators see and change.
import type { Context, Hono } from 'hono'
import { LIMITS, type Admin, type Ask, type NewToken, type Tokens } from '../next/desk.js'
import {
  accountById,
  endProgram,
  isKeeper,
  newProgram,
  note,
  save,
  signOut,
  type Account,
  type Agent,
  type Person,
  type Token,
} from './accounts.js'
import { Problem, check, uid } from './core.js'
import { isFresh, matches } from './login.js'
import type { Brief } from './next-data.js'
import { BLANK, MOVED_ON, bad, reviewer, withDiscord, words, type Desk } from './next-desk.js'
import { moment } from './next-official.js'
import type { DB } from './store.js'

const DAY = 86400
/** How many tokens somebody may have at a time. */
const MOST = 10
const ACTIONS = ['suspend', 'resume', 'admit', 'admin', 'contributor']
/** Everything of one that never was in the list is gone, as if its owner had taken it back. */
const TAKE_BACK = `update atelier_desk.submissions set stage='withdrawn',rev=rev+1,sha=null,body=null,
    d=jsonb_build_object('entry',jsonb_build_object('rooms',d->'entry'->'rooms','frames',d->'entry'->'frames')),
    log=${BLANK}||$2::jsonb
  where owner=any($1) and (stage in ('waiting','returned') or ${MOVED_ON})`

/** What of somebody's is in the list, and how much of it they sent in. The rest is signed with their name, or was sent
 *  in for them. */
const listed = (entries: Brief[] = []) => ({
  listed: entries.length,
  sent: entries.filter((e) => e.sender && !e.proxy).length,
})

export function accountRoutes(app: Hono, db: DB, { on, person, writer, form, people }: Desk) {
  const rows = async <T>(sql: string, values: unknown[] = []) =>
    (await db.pool.query(sql, values)).rows as T[]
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
    rows<{ g: Agent; t: Token }>(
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
          prefix: t.prefix!,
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
      const made = await db.work((sql) => newProgram(sql, a.user.id, name, days))
      return c.json({ ...made, expires: moment(made.expires) } satisfies NewToken, 201)
    }),
  )
  app.post(
    '/api/next/tokens/:id{[\\w-]{1,80}}/revoke',
    on(async (c) => {
      const a = alone(await writer(c))
      if (!(await endProgram(db.pool, a.user.id, id(c)))) return missing('没有这个令牌。')
      return c.json({ id: id(c) })
    }),
  )

  /* ---------- giving the account up ---------- */
  app.post(
    '/api/next/me/close',
    on(async (c) => {
      const a = await writer(c)
      check(!a.agent, 'SCOPE_DENIED', 403, { say: '账号要自己在网页上注销。' })
      const { password, confirm } = await form(c, 2048)
      check(confirm === true, 'CONFIRM_REQUIRED', 422, { say: '注销要确认一次。' })
      const { user } = a
      check(!(await isKeeper(db.pool, user.id)), 'SCOPE_DENIED', 403, {
        say: '这个号管着别的账号，不能自己注销。',
      })
      if (user.credentials) {
        if (typeof password !== 'string' || !password) bad('current', '密码没填。')
        await db.quota(user.id, 'account-close', 12, 600)
        const right = password.length <= 256 && (await matches(password, user.credentials))
        check(right, 'BAD_CREDENTIALS', 401, { field: 'current', say: '密码不对。' })
      } else
        check(isFresh(a.token) || a.token?.method === 'demo', 'REAUTH_REQUIRED', 401, {
          say: '先用 Discord 再登录一次，十分钟内回来注销。',
        })
      await db.work(async (sql) => {
        const now = await accountById(sql, user.id, true)
        const same = now && now.credentials?.verifier === user.credentials?.verifier
        check(same && !now.retired, 'AUTH_CHANGED', 409, { say: '账号刚刚在别处改过，再试一次。' })
        const at = moment(new Date().toISOString())
        await sql.query(TAKE_BACK, [a.ids, JSON.stringify({ at, what: 'withdrawn', by: user.id })])
        await sql.query('delete from atelier_desk.asks where account=$1', [user.id])
        await sql.query('delete from atelier_desk.names where account=$1', [user.id])
        await signOut(sql, [user.id], true)
        const { rev } = now
        await save(sql, 'accounts', {
          ...{ id: user.id, rev, time: now.time, name: uid('gone'), role: 'contributor' },
          ...{ retired: true, closed: true, suspended: true },
        })
        await note(sql, 'close', user.id, user.id)
        await sql.query('update atelier_next.state set rev=rev+1')
      })
      return c.json({ ok: true })
    }),
  )

  /* ---------- asking to become an administrator ---------- */
  app.post(
    '/api/next/ask',
    on(async (c) => {
      const a = await writer(c)
      check(!a.agent, 'SCOPE_DENIED', 403, { say: '要自己在网页上申请。' })
      check(a.user.role !== 'admin', 'NOT_NOW', 409, { say: '已经是管理员了。' })
      const why = words((await form(c, 4096)).why, 'why', '理由', LIMITS.why)
      await db.quota(a.user.id, 'desk-ask', 3, 7 * DAY)
      await rows(
        `insert into atelier_desk.asks(id,account,why) values ($1,$2,$3)
         on conflict(account) where stage='waiting' do nothing returning id`,
        [uid('ask'), a.user.id, why],
      ).then(([made]) => check(made, 'NOT_NOW', 409, { say: '已经有一份在等了，先等管理员看过。' }))
      return c.json({ ok: true }, 201)
    }),
  )
  app.post(
    '/api/next/asks/:id{[\\w-]{1,80}}',
    on(async (c) => {
      const a = await writer(c)
      if (!reviewer(a)) return missing('没有这一页。')
      const { accept, reason } = await form(c, 4096)
      check(typeof accept === 'boolean', 'INVALID_INPUT', 422, { say: '要写明 accept。' })
      const answer = accept ? null : words(reason, 'reason', '拒绝的原因', LIMITS.reason)
      await db.work(async (sql) => {
        const { rows } = await sql.query<{ account: string; stage: string; why: string }>(
          'select account,stage,why from atelier_desk.asks where id=$1 for update',
          [id(c)],
        )
        const [ask] = rows
        if (!ask) return missing('没有这份申请。')
        check(!a.ids.includes(ask.account), 'SELF_REVIEW', 403, { say: '自己的申请要另一位管理员来看。' })
        check(ask.stage === 'waiting', 'CHANGED', 409, { say: '另一位管理员已经答过了，刷新再看。' })
        const user = await accountById(sql, ask.account, true)
        check(user && !user.retired, 'CHANGED', 409, { say: '这个账号已经没有了。' })
        check(!accept || !user.suspended, 'ACCOUNT_SUSPENDED', 409, { say: '这个账号停用了，不能同意。' })
        await sql.query('update atelier_desk.asks set stage=$2,by=$3,answer=$4,decided=now() where id=$1', [
          id(c),
          accept ? 'granted' : 'refused',
          a.user.id,
          answer,
        ])
        if (accept) await save(sql, 'accounts', { ...user, role: 'admin', admitted: true })
        await note(sql, accept ? 'grant' : 'refuse', user.id, a.user.id, answer ?? ask.why)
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
      const keeper = await isKeeper(db.pool, a.user.id)
      const asks = await rows<
        Omit<Ask, 'at' | 'since' | 'mine' | 'done' | 'decided'> & {
          d: Account
          asked: Date
          decided: Date | null
        }
      >(
        `select s.id,s.stage,s.why,s.asked,s.answer,s.decided,a.d,a.d->>'name' as name,
           (select d->>'name' from atelier.accounts where id=s.by) as by
         from atelier_desk.asks s join atelier.accounts a on a.id=s.account
         order by s.stage='waiting' desc,coalesce(s.decided,s.asked) desc,s.id limit 50`,
      )
      // There can be administrators before there is anything else.
      const scores = await people().catch((e): Awaited<ReturnType<typeof people>> => {
        if (!(e instanceof Problem) || e.code !== 'NOT_READY') throw e
        return new Map()
      })
      return c.json({
        asks: asks.map(({ id, stage, why, by, answer, d, name, asked, decided }) => ({
          ...{ id, stage, why, by: by ?? undefined, answer: answer ?? undefined, name },
          since: moment(d.time),
          at: moment(asked.toISOString()),
          decided: decided ? moment(decided.toISOString()) : undefined,
          done: scores.get(name)?.done ?? 0,
          known: scores.has(name),
          mine: a.ids.includes(d.id),
        })),
        ...(keeper && { all: await everything(a, scores) }),
      } satisfies Admin)
    }),
  )
  /** What only the keepers see. */
  async function everything(
    a: Person,
    scores: Awaited<ReturnType<typeof people>>,
  ): Promise<NonNullable<Admin['all']>> {
    const accounts = await rows<{ d: Account; keeper: boolean }>(
      `select a.d,exists(select from atelier_desk.keepers k where k.account=a.id) as keeper
       from atelier.accounts a order by a.d->>'time' desc,a.id limit 500`,
    )
    const failures = await rows<{ code: string; times: number; last: Date; request_id: string }>(
      `select code,count(*)::int as times,max(time) as last,
         (array_agg(request_id order by time desc))[1] as request_id
       from atelier.errors where time>now()-interval '7 days' group by code order by last desc limit 30`,
    )
    type Event = { time: string; action: string; reason?: string; owner: string; target: string }
    const changes = await rows<{ d: Event; by: string | null; account: string | null }>(
      `select e.d,(select d->>'name' from atelier.accounts where id=e.d->>'owner') as by,
         (select d->>'name' from atelier.accounts where id=e.d->>'target') as account
       from atelier.events e where e.d->>'action'=any($1) order by (e.d->>'seq')::bigint desc limit 20`,
      [[...ACTIONS, 'grant', 'refuse', 'close', 'merge_login', 'bootstrap_admin']],
    )
    // None of what it sent in counts for the account that sends things in for others.
    const [{ proxied }] = await rows<{ proxied: number }>(
      `select count(*)::int as proxied from atelier_desk.submissions s join atelier.accounts a on a.id=s.owner
       where s.stage='listed' and a.d->>'proxy'='true'`,
    )
    const [size] = await rows<{ bytes: number }>(
      'select pg_database_size(current_database())::float8 as bytes',
    )
    return {
      accounts: accounts.map(({ d, keeper }) => ({
        id: d.id,
        name: d.name,
        since: moment(d.time),
        rev: d.rev,
        reviewer: d.role === 'admin',
        keeper,
        suspended: !!d.suspended,
        admitted: !!d.admitted,
        retired: !!d.retired,
        closed: !!d.closed,
        discord: withDiscord(d),
        password: !!d.credentials,
        ...(d.proxy ? { proxy: true, listed: 0, sent: proxied } : listed(scores.get(d.name)?.entries)),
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
    }
  }
  app.post(
    '/api/next/admin/:id{[\\w-]{1,80}}',
    on(async (c) => {
      const a = await writer(c)
      if (!reviewer(a)) return missing('没有这一页。')
      check(await isKeeper(db.pool, a.user.id), 'SCOPE_DENIED', 403, {
        say: '改别人的账号，只有站长能做。',
      })
      const { action, reason, rev, confirm } = await form(c, 8192)
      check(ACTIONS.includes(action) && Number.isInteger(rev), 'INVALID_INPUT', 422, {
        say: '要写明 action 和 rev。',
      })
      const why = words(reason, 'reason', '原因', LIMITS.reason)
      const target = id(c)
      check(!a.ids.includes(target), 'SELF_REVIEW', 403, { say: '自己的账号不能自己改。' })
      check(!(await isKeeper(db.pool, target)), 'SCOPE_DENIED', 403, { say: '站长的账号谁都动不了。' })
      await db.work(async (sql) => {
        const was = await accountById(sql, target, true)
        if (!was || was.retired) return missing('没有这个账号，或者已经并掉、注销了。')
        check(was.rev === rev, 'CHANGED', 412, { say: '这个账号刚刚有人改过。刷新以后再看一遍。' })
        const pause = action === 'suspend' || action === 'resume'
        check(!was.proxy || pause, 'SCOPE_DENIED', 403, { say: '代交账号只能停用和恢复。' })
        const role = action === 'admin' || action === 'contributor'
        check(
          !role || (action !== 'admin' && was.role !== 'admin') || confirm === true,
          'CONFIRM_REQUIRED',
          422,
          {
            say: '设管理员、取消管理员要确认一次。',
          },
        )
        check(action !== 'admin' || !was.suspended, 'ACCOUNT_SUSPENDED', 409, {
          say: '这个账号停用了。先恢复，再设成管理员。',
        })
        await save(sql, 'accounts', {
          ...was,
          ...(pause && { suspended: action === 'suspend' }),
          ...((action === 'admit' || action === 'admin') && { admitted: true }),
          ...(role && { role: action }),
        })
        await note(sql, action, target, a.user.id, why, { previous_role: was.role })
      })
      return c.json({ id: target })
    }),
  )
}
