// For administrators only: the accounts, what went wrong on the server, how full the database is, and who
// changed which account. For everybody else neither the page nor its data are there.
import { again } from './account.js'
import { Refused, ask, whoami } from './ask.js'
import type { Account, Admin, Change } from './desk.js'
import { date, did, empty, esc, moment, type Html } from './parts.js'

/** What was done to an account, as the list of changes says it. The old site had some more. */
const DID: Record<string, string> = {
  suspend: '停用',
  resume: '恢复',
  admit: '放宽到每天 30 条',
  admin: '设为审核员',
  contributor: '取消审核员',
  moderator: '设为旧版的审核员',
  trust: '旧版免审',
  untrust: '取消旧版免审',
  merge_login: '并掉了另一个号',
  bootstrap_admin: '设为第一个审核员',
}
/** What can be done to it now. */
const can = (a: Account): Change['action'][] =>
  a.mine || a.retired
    ? []
    : [
        a.suspended ? 'resume' : 'suspend',
        ...(a.admitted ? [] : ['admit' as const]),
        ...(a.reviewer ? ['contributor' as const] : a.suspended ? [] : ['admin' as const]),
      ]
/** In words what comes of it, for those that are asked twice. */
const SURE: Partial<Record<Change['action'], string>> = {
  suspend: '停用以后，这个号和它的令牌都交不了东西，还能登录看自己交的。再点一次就停用。',
  admin: '审核员看得到所有待审的稿，能通过、能退回，也能改别人的账号。再点一次就设。',
  contributor: '取消以后，这个号审不了稿，也打不开这一页。再点一次就取消。',
}
/** What was just done, for the page that is drawn anew. */
let news = ''
function card(a: Account) {
  const is = [
    a.reviewer && '审核员',
    a.suspended && !a.retired && '停用',
    a.retired && '并掉了',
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
    ? `<label>原因 <small>只有审核员看得到</small><input name="reason" autocomplete="off"></label><p class="do">${buttons.join('')}</p><p class="err said" role="alert"></p>`
    : a.mine
      ? '<p class="sub">自己的账号要另一位审核员来改。</p>'
      : ''
}</details>`
}

export async function admin(): Promise<Html> {
  const me = await whoami()
  if (!me?.signed_in || !me.reviewer)
    return {
      title: '没有这一页',
      head: '<h1 tabindex="-1">没有这一页</h1><p>网址可能抄漏了，或者要先登录。</p>',
      html: '<p><a class="btn" href="#home">回首页</a></p>',
    }
  const { accounts, failures, changes, database } = await ask<Admin>('admin.json')
  const mega = (n: number) => Math.round(n / 1048576)
  const full = Math.round((100 * database.bytes) / database.budget)
  const table = (heads: string[], rows: string[][]) =>
    `<table class="tt stack"><thead><tr>${heads.map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`
  return {
    title: '管理',
    head: `<p class="crumb"><a href="#me">‹ 账号</a></p><h1 tabindex="-1">管理</h1><p>只有审核员看得到。数据库用了 ${mega(database.bytes)} MB，上限 ${mega(database.budget)} MB${full >= 80 ? `，<b>已经 ${full}%</b>` : ''}。</p>`,
    html: `<h2>账号 ${accounts.length} 个</h2><p class="sub" role="status" id="did"></p><div class="people">${accounts.map(card).join('')}</div>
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
}`,
    after() {
      for (const d of document.querySelectorAll<HTMLElement>('.who')) {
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
      if (news) did(news)
      news = ''
    },
  }
}
