// The page about somebody: what they brought here, counted and listed. Whoever it is about also sees what is not
// public there, and finds from there what else there is to an account.
import { again, header, signIn } from './account.js'
import { get, type Head, type PersonPage } from './api.js'
import { Refused, ask, whoami } from './ask.js'
import { LIMITS, type Me, type Mine, type Sent } from './desk.js'
import { $, INDEX, about, byId, day, empty, esc, rev, titled, type Html } from './parts.js'
import { moved, playNow, relist, unlisted } from './review.js'
import { told } from './send.js'

type SignedIn = Extract<Me, { signed_in: true }>
/** The lists as they are on the page of a chapter. */
export type Lists<Tab> = {
  isIn: (e: Head, tab: Tab) => boolean
  tabs: (es: Head[], now: Tab, to: string, between?: string) => string
  list: (es: Head[], inChapter: boolean, to: (e: Head) => string) => string
}

const NOBODY: Omit<PersonPage, 'name'> = {
  ...{ saved: 0, adopted: 0, done: 0, waiting: 0, leads: 0, leads_done: 0 },
  entries: [],
}
const count = (n: number, unit: string, label: string, say = '') =>
  `<div><dt>${label}</dt><dd><b class="n">${n}</b>${unit}</dd>${say && `<dd class="sub">${say}</dd>`}</div>`
const sums = (p: Omit<PersonPage, 'name'>) => `<dl class="sums">
${count(p.saved, 'f', '总优化', '每一处并进收录版的时候快了几帧，全加起来，后来被换掉的也算')}
${count(p.adopted, 'f', '收录版采纳', '现在的收录版比官方版快的帧里，占了几帧')}
${count(p.done, ' 项', '做成', p.waiting ? `另有 ${p.waiting} 项待实机` : '实机验过的改动，官方后来也有的也算')}
${count(p.leads, ' 条', '线索', p.leads_done ? `其中 ${p.leads_done} 条做成了` : '还没做成的想法')}
</dl>`

/** To what only they can open, with how much waits there. */
function ways(me: SignedIn) {
  const way = (to: string, title: string, n: number, some: string, none: string) =>
    `<a class="btn" href="${to}"><b>${title}</b><span class="sub">${n ? `<i>${n}</i> ${some}` : none}</span></a>`
  const boss = me.reviewer
    ? way('#review', '审核', me.waiting ?? 0, '条等着审', '没有等着审的') +
      way(
        '#admin',
        '管理',
        me.asks ?? 0,
        '份申请等着看',
        me.keeper ? '申请、账号、报错、数据库' : '谁想当管理员',
      )
    : ''
  return `<p class="ways">${boss}${way('#tokens', '令牌', 0, '', '让 AI 拿你的名义交')}${way('#me', '账号设置', 0, '', '改名、密码、退出登录')}</p>`
}
function asking(me: SignedIn) {
  if (me.reviewer || me.suspended) return ''
  const { ask } = me
  if (ask?.stage === 'waiting')
    return `<p class="note asked"><b>申请当管理员：在等管理员看。</b>${day(ask.at)} 交的，理由是：${esc(ask.why)}</p>`
  const no =
    ask?.stage === 'refused'
      ? `<p class="note asked"><b>${day(ask.at)} 申请当管理员，没有同意。</b>原因：${esc(ask.answer)}。可以再申请。</p>`
      : ''
  return `${no}<details class="asking"><summary class="btn">申请当管理员</summary>
<form class="form acc"><label for="f-why">为什么想当 <small>管理员看得到。当上以后能审稿、审线索、批别人的申请</small></label>
<textarea id="f-why" name="why" rows="2" maxlength="${LIMITS.why[1]}"></textarea><p class="err" role="alert"></p>
<p class="do"><button class="main">交上去</button></p></form></details>`
}
function wireAsking() {
  const form = document.querySelector<HTMLFormElement>('.asking form')
  if (!form) return
  const [why, said, button] = [
    $<HTMLTextAreaElement>('#f-why'),
    $('.asking .err'),
    $<HTMLButtonElement>('.asking button'),
  ]
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (button.disabled) return
    said.textContent = ''
    button.disabled = true
    try {
      await ask('ask', { why: why.value })
      await header()
      again()
    } catch (x) {
      button.disabled = false
      said.textContent = (x as Refused).say
      why.focus()
    }
  }
}

/** `name`: the public name in the address. Without one it is about the reader. */
export async function person<Tab extends string>(
  name: string | undefined,
  tab: Tab,
  { isIn, tabs, list }: Lists<Tab>,
): Promise<Html> {
  const me = await whoami()
  if (name === undefined && !me?.signed_in)
    return {
      title: '我交的',
      head: '<h1 tabindex="-1">我交的</h1><p>登录以后才看得到。</p>',
      html: '<p><button class="main" id="in">登录</button> <a class="btn" href="#home">回首页</a></p>',
      after: () => ($('#in').onclick = () => signIn()),
    }
  const own = me?.signed_in && (name ?? me.name).toLowerCase() === me.name.toLowerCase() ? me : undefined
  const who = own?.name ?? name!
  const sent = own ? (await ask<Mine>('submissions.json')).items : []
  if (sent.some(moved)) await relist()
  const found = await get<PersonPage>(`people/${encodeURIComponent(who)}.json${rev()}`).catch((e: Error) => {
    if (e.message !== '404') throw e
    return undefined
  })
  if (!found && !own)
    return {
      title: '没有这个人',
      head: '<h1 tabindex="-1">没有这个人</h1><p>名字可能改过，或者还没有公开的东西。</p>',
      html: '<p><a class="btn" href="#home">回首页</a></p>',
    }
  const p = { ...NOBODY, ...found }
  const es = p.entries.flatMap((id) => byId(id) ?? [])
  const hit = es.filter((e) => isIn(e, tab))
  const mine = new Set(sent.map((e) => e.id))
  const here = about(found?.name ?? who)
  const open: Sent[] = sent.filter((e) => e.stage !== 'listed')
  const [back, waits] = (['returned', 'waiting'] as const).map(
    (s) => open.filter((e) => e.stage === s).length,
  )
  const news = told()
  // The lists have these in pieces. They can only be taken back as they were sent in.
  const split = (INDEX.wholes ?? []).filter((e) => mine.has(e.id))
  const whole = split.map(
    (e) =>
      `<p class="found"><a href="#mine-${esc(e.id)}">${titled(e.id)}</a> 拆成了 ${e.pieces.length} 条，分开列在下面。要撤回，到交来的那一份里撤。</p>`,
  )
  // The name in our own list, where that is another one.
  const signs = Object.entries(INDEX.people ?? {}).flatMap(([sign, name]) =>
    name === (found?.name ?? who) && sign !== name ? [sign] : [],
  )
  const state = [back && `<b>${back} 条退回了，等你改。</b>`, waits && `${waits} 条待审。`]
    .filter(Boolean)
    .join('')
  const none = own
    ? empty(
        '还没有公开的',
        '改好的 .tas 能交，还没做成的线索也能交。</p><p><a class="btn main" href="#submit">去提交</a>',
      )
    : empty('没有这一种', '换个状态看看。')
  return {
    title: found?.name ?? who,
    nav: '',
    head: `<h1 class="person" tabindex="-1">${esc(found?.name ?? who)}</h1>${signs.length ? `<p>署名写作 ${signs.map(esc).join('、')}。</p>` : ''}${own ? `<p>${news}这是你的主页，别人只看得到公开的。${state}${own.suspended ? '<b>这个账号停用了，只能看。</b>' : ''}</p>` : ''}`,
    html: `${own ? ways(own) : ''}${sums(p)}
${open.length ? `<h2>还没公开的</h2>${unlisted(open)}` : ''}
${es.length ? `${open.length ? '<h2>公开的</h2>' : ''}${tabs(es, tab, here, '/')}<p class="found">新的在前。</p>` : ''}${whole.join('')}
${hit.length ? list(hit, false, (e) => (mine.has(e.id) ? '#mine-' + e.id : '#' + e.id)) : own && open.length && !es.length ? '' : none}
${own && es.length + open.length ? '<p class="next"><a class="btn" href="#submit">再交一份</a></p>' : ''}
${own ? asking(own) : ''}`,
    after() {
      wireAsking()
      // Whoever closed the page while a file was played finds what came of it here. Not under a form that is filled in.
      const here = document.querySelector('.ways')
      void playNow(open, () => !!here?.isConnected && !document.querySelector('.asking[open]'))
    },
  }
}
