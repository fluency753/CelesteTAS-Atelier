// For administrators only: who asks to become one. The keepers also see the accounts, what went wrong on the
// server, how full the database is, and who changed which account. For everybody else neither the page nor its
// data are there.
import { again, header } from './account.js'
import { Refused, ask, whoami } from './ask.js'
import type { Account, Admin, Answer, Ask, Change } from './desk.js'
import { date, did, empty, esc, moment, named, type Html } from './parts.js'

/** What was done to an account, as the list of changes says it. The old site had some more. */
const DID: Record<string, string> = {
  suspend: '停用',
  resume: '恢复',
  admit: '放宽到每天 30 条',
  admin: '设为管理员',
  contributor: '取消管理员',
  moderator: '设为旧版的管理员',
  trust: '旧版免审',
  untrust: '取消旧版免审',
  merge_login: '并掉了另一个号',
  grant: '同意当管理员',
  refuse: '没同意当管理员',
  close: '注销了',
  bootstrap_admin: '设为第一个管理员',
}
/** What can be done to it now. */
const can = (a: Account): Change['action'][] =>
  a.mine || a.retired || a.keeper
    ? []
    : [
        a.suspended ? 'resume' : 'suspend',
        ...(a.admitted ? [] : ['admit' as const]),
        ...(a.reviewer ? ['contributor' as const] : a.suspended ? [] : ['admin' as const]),
      ]
/** In words what comes of it, for those that are asked twice. */
const SURE: Partial<Record<Change['action'], string>> = {
  suspend: '停用以后，这个号和它的令牌都交不了东西，还能登录看自己交的。再点一次就停用。',
  admin: '管理员看得到所有待审的稿，能通过、能退回，也能批别人当管理员的申请。再点一次就设。',
  contributor: '取消以后，这个号审不了稿，也打不开这一页。再点一次就取消。',
}
/** What was just done, for the page that is drawn anew. */
let news = ''
function card(a: Account) {
  const is = [
    a.keeper && '站长',
    a.reviewer && !a.keeper && '管理员',
    a.suspended && !a.retired && '停用',
    a.retired && (a.closed ? '注销了' : '并掉了'),
    a.mine && '你自己',
  ].filter(Boolean)
  const ways = [a.password && '用户名和密码', a.discord && 'Discord'].filter(Boolean).join('、')
  const facts = [
    ['编号', `<code>${esc(a.id)}</code>`],
    ['注册', date(a.since)],
    ['怎么登录', a.retired ? '登录不了' : ways || '示例身份'],
    ['每天能交', a.admitted ? '30 条' : '5 条，有一条进了列表就是 30 条'],
  ]
  const buttons = can(a).map((k) => `<button data-do="${k}">${DID[k]}</button>`)
  return `<details class="who" data-id="${esc(a.id)}"><summary><b>${esc(a.name)}</b>${is.map((t) => `<span class="mk has">${t}</span>`).join('')}<span class="sub">交过 ${a.sent} 条</span></summary>
<dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
${
  buttons.length
    ? `<label>原因 <small>只有站长看得到</small><input name="reason" autocomplete="off"></label><p class="do">${buttons.join('')}</p><p class="err said" role="alert"></p>`
    : a.keeper
      ? '<p class="sub">站长的账号在这里谁都动不了，要用命令改。</p>'
      : ''
}</details>`
}

/** Somebody who asks to become an administrator, with what they have done here. */
function request(a: Ask) {
  const name = `<b>${named(a.name, a.known ? a.name : undefined)}</b>`
  const facts = `${date(a.since)} 注册，${a.done ? `做成 ${a.done} 项` : a.known ? '还没有做成的' : '还没有公开的东西'}`
  if (a.stage !== 'waiting')
    return `<li><span class="mk has">${a.stage === 'granted' ? '同意了' : '没同意'}</span> ${name}：${esc(a.why)}<br><span class="sub">${a.by ? esc(a.by) + ' ' : ''}${moment(a.decided!)}${a.answer ? `，原因：${esc(a.answer)}` : ''}</span></li>`
  return `<section class="form acc ask" data-id="${esc(a.id)}"><h3>${name} <span class="sub">${facts}</span></h3>
<p>${esc(a.why)}</p><p class="sub">${moment(a.at)} 交的</p>
${
  a.mine
    ? '<p class="sub">自己的申请要另一位管理员来看。</p>'
    : `<p class="do"><button class="main" data-yes>同意</button></p>
<label>要拒绝，先写原因 <small>他本人看得到</small><input name="reason" autocomplete="off"></label><p class="do"><button data-no>拒绝</button></p><p class="err said" role="alert"></p>`
}</section>`
}

export async function admin(): Promise<Html> {
  const me = await whoami()
  if (!me?.signed_in || !me.reviewer)
    return {
      title: '没有这一页',
      head: '<h1 tabindex="-1">没有这一页</h1><p>网址可能抄漏了，或者要先登录。</p>',
      html: '<p><a class="btn" href="#home">回首页</a></p>',
    }
  const { asks, all } = await ask<Admin>('admin.json')
  const [open, answered] = [true, false].map((is) => asks.filter((a) => (a.stage === 'waiting') === is))
  return {
    title: '管理',
    head: `<p class="crumb"><a href="#mine">‹ 我的主页</a></p><h1 tabindex="-1">管理</h1><p>只有管理员看得到。${all ? room(all.database) : '账号、报错和数据库归站长管。'}</p>`,
    html: `<p class="sub" role="status" id="did"></p><h2>申请当管理员的</h2>
${open.length ? open.map(request).join('') : empty('没有等着看的', '有人申请，会列在这里，页头也会给个数字。')}
${answered.length ? `<details class="older"><summary>看过的 ${answered.length} 份</summary><ul class="answered">${answered.map(request).join('')}</ul></details>` : ''}
${all ? everything(all) : ''}`,
    after() {
      for (const f of document.querySelectorAll<HTMLElement>('.ask')) answering(f, open)
      if (all) changing(all.accounts)
      if (news) did(news)
      news = ''
    },
  }
}
function answering(f: HTMLElement, open: Ask[]) {
  const a = open.find((a) => a.id === f.dataset.id)!
  const [yes, no] = ['[data-yes]', '[data-no]'].map((s) => f.querySelector<HTMLButtonElement>(s))
  if (!yes || !no) return
  const [reason, said] = [f.querySelector('input')!, f.querySelector<HTMLElement>('.said')!]
  let asked = 0
  const answer = async (body: Answer) => {
    yes.disabled = no.disabled = true
    try {
      await ask('asks/' + a.id, body)
      news = body.accept ? `${a.name} 现在是管理员了。` : `${a.name} 的申请拒绝了。`
      void header()
      again()
    } catch (e) {
      yes.disabled = no.disabled = false
      said.textContent = (e as Refused).say
    }
  }
  yes.onclick = () => {
    if (!asked) {
      asked = Date.now()
      yes.classList.add('sure')
      said.textContent = `同意以后，${a.name} 能审稿、审线索、批别人的申请。再点一次就同意。`
      return
    }
    // The second click of a double click is not an answer to that.
    if (Date.now() - asked >= 600) void answer({ accept: true })
  }
  no.onclick = () => {
    said.textContent = reason.value.trim() ? '' : '先写原因。'
    if (!reason.value.trim()) return reason.focus()
    void answer({ accept: false, reason: reason.value })
  }
}

/* ---------- for the keepers ---------- */
type All = NonNullable<Admin['all']>
const room = ({ bytes, budget }: All['database']) => {
  const mega = (n: number) => Math.round(n / 1048576)
  const full = Math.round((100 * bytes) / budget)
  return `数据库用了 ${mega(bytes)} MB，上限 ${mega(budget)} MB${full >= 80 ? `，<b>已经 ${full}%</b>` : ''}。`
}
function everything({ accounts, failures, changes }: All) {
  const table = (heads: string[], rows: string[][]) =>
    `<table class="tt stack"><thead><tr>${heads.map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  return `<h2>账号 ${accounts.length} 个</h2><div class="people">${accounts.map(card).join('')}</div>
<h2>最近 7 天的报错</h2>
${
  failures.length
    ? table(
        ['出了什么错', '几次', '最后一次', '那一次的编号，在 Vercel 的日志里能搜到'],
        failures.map((f) => [
          `<code>${esc(f.code)}</code>`,
          `${f.times} 次`,
          moment(f.last),
          `<code>${esc(f.request_id)}</code>`,
        ]),
      )
    : empty('没有报错', '服务端出错、Discord 登录不上，会记在这里，留 7 天。')
}
<h2>最近改过的账号</h2>
${
  changes.length
    ? table(
        ['时间', '谁', '做了什么', '原因'],
        changes.map((c) => [
          moment(c.at),
          esc(c.by),
          `${DID[c.action] ?? esc(c.action)}：${esc(c.account)}`,
          esc(c.reason),
        ]),
      )
    : '<p class="sub">还没有。</p>'
}`
}
function changing(accounts: Account[]) {
  for (const d of document.querySelectorAll<HTMLElement>('.people .who')) {
    const account = accounts.find((a) => a.id === d.dataset.id)!
    const reason = d.querySelector('input')
    const said = d.querySelector<HTMLElement>('.said')
    const all = [...d.querySelectorAll<HTMLButtonElement>('[data-do]')]
    for (const b of all) {
      const action = b.dataset.do as Change['action']
      let asked = 0
      b.onclick = async () => {
        said!.textContent = ''
        if (!reason!.value.trim()) {
          said!.textContent = '先写原因。'
          return reason!.focus()
        }
        if (SURE[action] && !asked) {
          asked = Date.now()
          b.classList.add('sure')
          said!.textContent = SURE[action]
          return
        }
        if (asked && Date.now() - asked < 600) return
        for (const x of all) x.disabled = true
        const change: Change = { action, reason: reason!.value, rev: account.rev, confirm: !!asked }
        try {
          await ask('admin/' + account.id, change)
          news = `${account.name}：${DID[action]}，改好了。`
          again()
        } catch (e) {
          for (const x of all) x.disabled = false
          said!.textContent = (e as Refused).say
        }
      }
    }
  }
}
