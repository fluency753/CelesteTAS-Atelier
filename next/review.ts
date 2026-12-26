// What was sent in: the pages for whoever sent it, and for the reviewers. For everybody else it is not there.
import { again, header, signIn } from './account.js'
import type { Index } from './api.js'
import { Refused, ask, whoami } from './ask.js'
import { CLOUD, HOLDS, type Decision, type Review, type Sent, type SentPage, type Simulated } from './desk.js'
import {
  $,
  CHAPTERS,
  INDEX,
  byId,
  date,
  day,
  empty,
  esc,
  here,
  link,
  moment,
  named,
  placeList,
  placeName,
  setIndex,
  stamp,
  type Html,
} from './parts.js'
import { placeOf } from './place.js'
import { complain, sheet, told, visit } from './send.js'

const titled = (e: Sent) => `${e.chapter} ${placeName(e.rooms)}`
/** What visitors see has changed: fetches the list again. Only answers that go with their number are kept on
 *  the way, so this one comes from the server itself. */
export const relist = () =>
  ask<Index>('index.json?quick=1&rev=now').then(setIndex, () => {
    // Then the old one stays until the page is loaded again.
  })
/** Somebody let it in or took it back since the list was fetched. */
export const moved = (e: Sent) => (e.stage === 'listed') !== !!byId(e.id)

/* ---------- files that can be played at once ---------- */
/** Those that were asked about since this page was loaded. Once is enough: without an answer they are played later. */
const asked = new Set<string>()
const turn = (e: Sent) => `${e.id} ${e.rev}`
/** Nobody has played it yet, and it can be asked for. */
export const unplayed = (e: Sent) =>
  !!INDEX.at_once &&
  e.mine &&
  e.kind === 'tas' &&
  e.stage === 'waiting' &&
  !e.simulated &&
  !asked.has(turn(e))
/** Has them played, one after the other, and then shows the page anew, if `still` it is the one that is open. */
export async function playNow(list: Sent[], still: () => boolean) {
  const todo = list.filter(unplayed)
  for (const e of todo) asked.add(turn(e))
  for (const e of todo)
    await ask(`submissions/${e.id}/judge`, {}).catch(() => {
      // Then it is as if it could not be played now.
    })
  if (!todo.length) return
  void header()
  if (still()) again()
}

/** Its rooms can be drawn: the simulator let it in, or it is a lead with keys, and nothing of that kind is there yet. */
const undrawn = (e: SentPage) =>
  !!INDEX.at_once &&
  e.stage === 'listed' &&
  (e.kind === 'lead' ? !!e.file : e.simulated?.is === 'passed') &&
  CHAPTERS.includes(e.chapter) &&
  !!e.entry?.compare.some((r) => r.versions.some((v) => v.id === 'new' && !v.route && !v.unreached))
/** Has them drawn, and then shows the page anew. */
async function drawNow(e: SentPage, still: () => boolean) {
  if (!undrawn(e) || asked.has('draw ' + e.id)) return
  asked.add('draw ' + e.id)
  const { drawn } = await ask<{ drawn: boolean }>(`submissions/${e.id}/draw`, {}).catch(() => ({
    drawn: false,
  }))
  if (!drawn && !e.mine) return
  if (drawn) await relist()
  // Whoever went on to the public page in the meantime sees it come there.
  if (still() || (drawn && location.hash === '#' + e.id)) again()
}

/* ---------- lists ---------- */
/** How far it has come: in words, with the colour of the row and the dot before the words. */
function stands(e: Sent): [text: string, color: string, dot: string] {
  if (e.stage === 'waiting') return ['待审', 'out', 'idle']
  if (e.stage === 'returned') return ['退回', 'back', 'back']
  if (e.stage === 'withdrawn') return [e.replaced_by ? '收起来了' : '已撤回', 'gone', 'gone']
  if (e.kind === 'lead') return ['已进列表', 'lead', 'lead']
  return e.played ? ['实机验过', 'fast', 'verified'] : ['待实机', 'wait', 'unverified']
}
const outcome = (s: Simulated) =>
  `自动审核${s.is === 'failed' ? '没通过' : s.reason?.startsWith(HOLDS) ? '' : '没核成'}`
/** What the simulator had against a file that still waits. */
const against = ({ stage, simulated: s }: Sent) =>
  stage !== 'waiting' || !s || s.is === 'passed' ? '' : `<b>${outcome(s)}：</b>${esc(s.reason)}。`
const said = (e: Sent) => against(e) && against(e) + '<br>'
const dotted = ([text, , dot]: string[]) => `<span class="st ${dot}">${text}</span>`
const saves = (e: Sent) =>
  e.pending
    ? '<span class="fr wait">待算</span>'
    : e.kind === 'lead'
      ? `<span class="fr lead">${e.frames ? `<small>可能省</small> ${e.frames}f` : ''}</span>`
      : `<span class="fr${e.stage === 'withdrawn' ? ' out' : e.played ? '' : ' wait'}">-${e.frames}f</span>`
const row = (to: string, color: string, e: Sent, mark: string, how: string, who = '', time = e.sent) =>
  `<li><div class="row" data-s="${color}"><a class="rm to" href="#${to}-${e.id}"><b>${e.chapter}</b> ${placeList(e.rooms)}</a>${saves(e)}
<span class="how">${how}</span><span class="meta"><span class="stc">${mark}</span>${who && `<span class="who">${who}</span>`}${stamp(time)}</span></div></li>`
const list = (heads: string[], rows: string[]) =>
  `<div class="${heads.length < 6 ? 'nowho' : ''}"><div class="list"><div class="lh" aria-hidden="true">${heads.map((t) => `<span>${t}</span>`).join('')}</div></div>
<ul class="list">${rows.join('')}</ul></div>`

/** What somebody sent in that others do not see: what waits or came back, then what they took back. */
export function unlisted(items: Sent[]) {
  const how = (e: Sent) =>
    e.stage === 'withdrawn' && !e.replaced_by
      ? '文件和写的字都删掉了。'
      : `${e.replaced_by ? `<b>你后来交的 ${esc(e.replaced_by)} 省得更多，换成那一条了。</b><br>` : ''}${said(e)}${e.reason ? `<b>退回的原因：${esc(e.reason)}</b><br>` : ''}${esc(e.how)}`
  const by = (e: Sent) => (e.agent ? `<span class="mk has">${esc(e.agent)} 交的</span>` : '')
  const rows = (gone: boolean) =>
    items
      .filter((e) => (e.stage === 'withdrawn') === gone)
      .map((e) => row('mine', stands(e)[1], e, dotted(stands(e)) + by(e), how(e)))
  const heads = ['房间', '省几帧', '到哪一步', '怎么省的', '交的时间']
  const [open, gone] = [rows(false), rows(true)]
  return `${open.length ? list(heads, open) : ''}${gone.length ? `<details class="older"><summary>撤回的和换掉的 ${gone.length} 条</summary>${list(heads, gone)}</details>` : ''}`
}
async function review(): Promise<Html> {
  const { waiting, listed } = await ask<Review>('review.json')
  if (listed.some(moved)) await relist()
  const heads = (state: string, time: string) => ['房间', '省几帧', state, '怎么省的', '交的人', time]
  const mark = (e: Sent) =>
    `<span class="st ${e.kind === 'lead' ? 'lead' : 'unverified'}">${e.kind === 'lead' ? '线索' : '文件'}</span>${e.kind === 'tas' && !e.simulated ? '<span class="mk has">还没自动审核</span>' : ''}${e.mine ? '<span class="mk has">自己交的，要另一位审</span>' : ''}`
  const todo = waiting.filter((e) => !e.mine).length
  const own = waiting.length - todo
  const done = listed.map((e) =>
    row('review', stands(e)[1], e, dotted(stands(e)), esc(e.how), named(e.sender, e.person), e.listed),
  )
  const recent = (rows: string[]) => list(heads('状态', '进列表'), rows)
  return {
    title: '审核',
    head: `<h1 tabindex="-1">审核</h1><p>${told()}<b>${todo ? `${todo} 条等你审。` : '没有等你审的。'}</b>${own ? `你自己交的 ${own} 条，要另一位审。` : ''}</p>`,
    html: `${
      waiting.length
        ? list(
            heads('交的是', '交的时间'),
            waiting.map((e) =>
              row(
                'review',
                e.mine ? 'out' : 'lead',
                e,
                mark(e),
                said(e) + esc(e.how),
                named(e.sender, e.person),
              ),
            ),
          )
        : empty('都审完了', '有人再交，会列在这里，先交的在前。')
    }
<h2>最近进列表的</h2>
${done.length ? recent(done.slice(0, 10)) : '<p class="sub">还没有。</p>'}
${done.length > 10 ? `<details class="older"><summary>更早的 ${done.length - 10} 条</summary>${recent(done.slice(10))}</details>` : ''}`,
  }
}

/* ---------- one of them ---------- */
/** The page visitors see or would see, with something on top of it. */
const shown = (e: SentPage, crumb: string, top: string) =>
  placeOf(
    e.entry!,
    crumb,
    {},
    `${top}<h2>${e.stage === 'listed' ? '公开的是这些' : e.replaced_by ? '收起来以前，公开的是这些' : '通过以后，公开的是这些'}</h2>`,
  )
/** Where it is at and what can be done about it, then what there is to know. */
const card = (color: string, label: string, first: string, buttons: string, more = '') =>
  `<section class="use desk" data-s="${color}" aria-label="${label}"><div class="ok"><p>${first}</p><div class="do">${buttons}</div></div>
<p class="err said" role="alert"></p>${more && `<div class="more">${more}</div>`}</section>`

function own(e: SentPage): Html {
  const crumb = '<p class="crumb"><a href="#mine">‹ 我交的</a></p>'
  const [before, last] = e.log.slice(-2).map((x) => x.what)
  const out = before === 'listed' || before === 'played' || before === 'back'
  const lead = e.kind === 'lead'
  const sim = e.simulated?.is
  const cloud = !!e.simulated?.sim.startsWith(CLOUD)
  const now = unplayed(e)
  const waits =
    lead || sim === 'unsure'
      ? '等管理员看，通过以后才公开。'
      : sim === 'failed'
        ? cloud
          ? '改了马上能再交，几秒就有结果。不改的话，等管理员看。'
          : '改好再交，会重新审一遍。不改的话，等管理员看。'
        : sim === 'passed'
          ? cloud
            ? '模拟器里从头放到尾，没死，计时也对得上。并进收录版快几帧要另外算，有时要等几个小时，算好自动进列表，不用再交。'
            : '模拟器里从头放到尾过了，正在算并进收录版快几帧，算完就公开。'
          : now
            ? '正在用模拟器从头放一遍，一般几秒出结果，最多一分钟。'
            : INDEX.at_once
              ? '这会儿放不了，晚点会自动审，不用再交。'
              : '会自动用模拟器从头放一遍，一般几分钟出结果，有时要等几个小时。放通过就公开，没通过再等管理员看。'
  const state = !CHAPTERS.includes(e.chapter)
    ? ''
    : !undrawn(e)
      ? '画面做好了，就在下面。'
      : asked.has('draw ' + e.id)
        ? lead
          ? '画面这次没做成。'
          : '画面要等实机放过再有。'
        : '画面正在做，几秒就好。'
  const picture = state && `<span role="status">${state}</span>`
  const at = cloud && sim === 'failed' ? '没放通过。' : cloud && sim === 'passed' ? '放过了。' : '待审。'
  const first = {
    waiting: `<b>${told() || at}</b><span role="status">${waits}</span>`,
    returned: `<b>${last === 'failed' ? '实机没对上，' : ''}${out ? '从列表里撤下来了' : '退回了'}。</b>改好再交，会再审一遍。`,
    listed: lead
      ? `<b>进列表了。</b>谁都看得到。${INDEX.at_once && e.file ? picture : ''}`
      : e.played
        ? '<b>进列表了，实机验过。</b>'
        : cloud && sim === 'passed'
          ? `<b>过了，快 ${e.frames} 帧，已经进列表。</b>还差在真实游戏里从头放一遍，放过了会标成实机验过。${picture}`
          : `<b>进列表了，待实机。</b>${sim === 'passed' ? '模拟器里从头放到尾过了，' : ''}等人在真实游戏里从头跑一遍。`,
    withdrawn: e.replaced_by
      ? `<b>收起来了。</b>你后来交的 ${link(e.replaced_by)} 在同一处省得更多。旧网址会跳到那一条。`
      : '<b>已撤回。</b>文件和你写的字都从库里删掉了，备份里还会留一阵。',
  }[e.stage]
  if (!e.entry)
    return {
      title: titled(e),
      head: `${crumb}<h1 class="place" tabindex="-1"><b>${e.chapter}</b> ${placeList(e.rooms)}</h1>`,
      html: card('out', '到哪一步', first, '<a class="btn" href="#submit">再交一份</a>'),
    }
  const back = e.stage === 'returned' || (cloud && e.stage === 'waiting' && sim === 'failed')
  const buttons = [
    e.stage === 'listed' ? `<a class="btn main" href="#${e.id}">看公开的那一页</a>` : '',
    e.can.edit
      ? `<a class="btn${back ? ' main' : ''}" href="#edit-${e.id}">${back ? '改了再交' : '改'}</a>`
      : '',
    e.can.withdraw ? '<button id="undo">撤回</button>' : '',
  ].join('')
  const more = [
    e.reason ? `<p class="alert"><b>退回的原因：</b>${esc(e.reason)}</p>` : '',
    against(e) && `<p class="alert">${against(e)}</p>`,
    e.stage === 'listed' && e.can.withdraw ? '<p>要改的话，撤回再重新交。</p>' : '',
  ].join('')
  const q = shown(e, crumb, card(stands(e)[1], '到哪一步', first, buttons, more))
  return {
    ...q,
    after() {
      q.after!()
      const desk = $('.desk')
      void playNow([e], () => desk.isConnected)
      void drawNow(e, () => desk.isConnected)
      const undo = document.querySelector<HTMLButtonElement>('#undo')
      if (!undo) return
      let asked = 0
      undo.onclick = async () => {
        if (!asked) {
          asked = Date.now()
          undo.textContent = '真的撤回'
          undo.classList.add('sure')
          $('.said').textContent =
            e.stage === 'listed'
              ? '撤回以后，列表和更新记录里都没有它，文件和你写的字从库里删掉，备份里还会留一阵。再点一次就撤回。'
              : '撤回以后，文件和你写的字从库里删掉，备份里还会留一阵。再点一次就撤回。'
          return
        }
        // The second click of a double click is not an answer to that.
        if (Date.now() - asked < 600) return
        undo.disabled = true
        try {
          await ask(`submissions/${e.id}/withdraw`, { rev: e.rev })
          void header()
          if (e.stage === 'listed') await relist()
          if (!undo.isConnected) return
          visit('#mine', `${titled(e)} 撤回了。`)
        } catch (x) {
          undo.disabled = false
          undo.focus()
          complain(desk, x as Refused)
        }
      }
    },
  }
}

/** What was typed as a reason, by submission: it is still there after the page was read again. */
const reasons = new Map<string, string>()
function decide(e: SentPage): Html {
  const entry = e.entry!
  const { base, official } = entry
  const lead = e.kind === 'lead'
  const listed = e.stage === 'listed'
  const lines = (list: SentPage['comments']) =>
    `<ul>${list.map(([n, text]) => `<li>第 ${n} 行 <code>${esc(text)}</code></li>`).join('')}</ul>`
  const [some, more] = [e.comments.slice(0, 8), e.comments.slice(8)]
  /** Two entries about one room have the same name. */
  const which = (id: string) => {
    const one = byId(id)
    return link(id) + (one?.sender ? `（${named(one.sender, one.person)} 交的）` : '')
  }
  const same = e.same ?? []
  const others = e.same_room.filter((id) => !same.includes(id))
  const { simulated: sim } = e
  const by = sim && `（模拟器版本 ${esc(sim.sim)}）`
  const watch = [
    against(e) && `${outcome(sim!)}${by}：${esc(sim!.reason)}。`,
    same.length && !listed ? `按键和已经收的一模一样：${same.map(which).join('、')}。不用再收。` : '',
    some.length ? `文件里多出来 ${e.comments.length} 行注释：${lines(some)}` : '',
    more.length ? `<details><summary>其余 ${more.length} 行注释</summary>${lines(more)}</details>` : '',
    others.length ? `同一间房已经收过：${others.map(which).join('、')}。` : '',
    e.also_waiting.length
      ? `同一间房还有 ${e.also_waiting.length} 份在等：${e.also_waiting.map((id, i) => `<a href="#review-${esc(id)}">第 ${i + 1} 份</a>`).join('、')}。`
      : '',
    {
      unchanged: base.current || lead ? '' : '改自旧版。官方后来改过别处，这里没动。',
      base_changed: '官方版后来改过这间房，要重新对一遍。',
      already_has_it: '官方版已经有这处了。',
      partly_has_it: '官方版已经有这处的一部分了。',
    }[official.state],
    ...(listed ? [] : e.log)
      .filter((x) => x.reason && !x.sim)
      .map((x) => `${day(x.at)} 退回过：${esc(x.reason)}`),
  ].filter(Boolean)
  const from = entry.made_on
    ? `收录版（${entry.made_on.frames} 帧）`
    : base.current
      ? '现在的官方版'
      : ` ${date(base.date)} 的官方版`
  const checked = lead
    ? e.file
      ? `附了一份 .tas，网站只查了格式：是 ${e.chapter} 的稿子，改自${from}，没有官方没用过的指令。没放过，说得对不对，要你看。`
      : '网站只查了官方版里有这间房。说得对不对，要你看。'
    : `网站查过：是 ${e.chapter}，改自${from}，${e.pending ? '并进收录版快几帧还没算' : `计时快 ${e.frames} 帧`}，没有官方没用过的指令${same.length ? '' : '，按键和已经收的不重'}。计时是文件里写的${
        !sim
          ? `，模拟器还没放过，${INDEX.at_once ? '晚点会自动放' : '一般几分钟，有时要等几个小时'}`
          : sim.is === 'passed'
            ? `，在模拟器里从头放到尾也是这么多${by}`
            : listed
              ? `，${outcome(sim)}${by}：${esc(sim.reason)}`
              : ''
      }。`
  const first = listed
    ? `<b>已经在列表里${sim?.is === 'passed' ? '，模拟器自动通过的' : ''}。</b>`
    : e.mine
      ? '<b>自己交的，要另一位管理员来审。</b>'
      : e.can.decide
        ? `<b>等你审。</b>${watch.length ? '有要留意的，在下面。' : ''}`
        : '<b>退回了。</b>等交的人改好再交。'
  const buttons = [
    listed ? `<a class="btn" href="#${e.id}">看公开的那一页</a>` : '',
    e.mine ? `<a class="btn" href="#mine-${e.id}">改或者撤回</a>` : '',
    e.can.decide && !listed ? '<button class="main" id="yes">通过</button>' : '',
  ].join('')
  const since = e.account?.since ? `，${date(e.account.since)} 注册` : ''
  const facts = [
    [
      '交的人',
      `${named(e.sender, e.person)}${e.agent ? `（程序 ${esc(e.agent)}）` : ''}${e.account ? ` <small>账号 ${esc(e.account.id)}${since}</small>` : ''}`,
    ],
    ['交的时间', moment(e.sent)],
    ['归属', esc(e.by)],
    e.video && /^https?:/.test(e.video)
      ? ['录像', `<a href="${esc(e.video)}" target="_blank" rel="noopener nofollow ugc">${esc(e.video)}</a>`]
      : [],
    e.file
      ? ['文件', `<a href="${esc(here(e.file.url))}" download>${esc(e.file.name)}</a>，${e.file.lines} 行`]
      : [],
  ].filter((f) => f.length)
  const no = listed ? '从列表里撤下来' : '退回'
  const refuse = e.can.decide
    ? `<form class="no"><label for="why">${listed ? '要撤下来' : '要退回'}，先写原因 <small>交的人看得到</small></label>
<div><textarea id="why" name="reason" rows="1">${esc(reasons.get(e.id))}</textarea><button disabled>${no}</button></div></form>`
    : ''
  const top = card(
    listed ? stands(e)[1] : e.can.decide ? 'lead' : 'out',
    '审核',
    first,
    buttons,
    `<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
<p>${checked}</p>${watch.length ? `<div class="note"><h3>要留意</h3><ul>${watch.map((t) => `<li>${t}</li>`).join('')}</ul></div>` : ''}${refuse}`,
  )
  const q = shown(e, '<p class="crumb"><a href="#review">‹ 审核</a></p>', top)
  return {
    ...q,
    after() {
      q.after!()
      const desk = $('.desk')
      void drawNow(e, () => desk.isConnected && !document.querySelector<HTMLTextAreaElement>('#why')?.value)
      if (!e.can.decide) return
      const yes = document.querySelector<HTMLButtonElement>('#yes')
      const why = $<HTMLTextAreaElement>('#why')
      const back = $<HTMLButtonElement>('.no button')
      const ready = () => (back.disabled = !why.value.trim())
      why.oninput = () => {
        reasons.set(e.id, why.value)
        ready()
      }
      ready()
      const answer = async (accept: boolean) => {
        const body: Decision = { rev: e.rev, accept, reason: accept ? undefined : why.value }
        for (const b of [yes, back]) if (b) b.disabled = true
        $('.said').textContent = ''
        $('#wrong')?.remove()
        try {
          await ask(`submissions/${e.id}/decision`, body)
          reasons.delete(e.id)
          void header()
          if (accept || listed) await relist()
          if (!back.isConnected) return
          const done = accept
            ? lead
              ? '通过了，已经在列表里。'
              : '通过了，已经在列表里，待实机。'
            : listed
              ? '撤下来了。'
              : '退回了。'
          visit('#review', `${titled(e)} ${done}`)
        } catch (x) {
          const no = x as Refused
          if (yes) yes.disabled = false
          ready()
          ;(accept ? yes : back)?.focus()
          complain(
            desk,
            no.code === 'CHANGED'
              ? new Refused('交的人刚改过，或者另一位已经审了。刷新再看一遍。', no.code)
              : no,
          )
        }
      }
      if (yes) yes.onclick = () => void answer(true)
      $<HTMLFormElement>('.no').onsubmit = (event) => {
        event.preventDefault()
        void answer(false)
      }
    },
  }
}

/* ---------- which page, and whether it is for this reader ---------- */
const alone = (title: string, say: string, buttons = '', after?: () => void): Html => ({
  title,
  head: `<h1 tabindex="-1">${title}</h1><p>${say}</p>`,
  html: `<p>${buttons}<a class="btn" href="#home">回首页</a></p>`,
  after,
})
export async function desk(kind: string, id?: string): Promise<Html> {
  const title = kind === 'review' ? '审核' : '我交的'
  const me = await whoami()
  if (!me?.signed_in)
    return alone(title, '登录以后才看得到。', '<button class="main" id="in">登录</button> ', () => {
      $('#in').onclick = () => signIn()
    })
  if (kind === 'review' && !me.reviewer) return alone(title, '只有管理员能看。')
  try {
    if (!id) return await review()
    const e = await ask<SentPage>(`submissions/${id}.json`)
    if (moved(e)) await relist()
    if (kind === 'review' && e.entry) return decide(e)
    return kind === 'edit' && e.can.edit ? await sheet(e.kind === 'lead', e) : own(e)
  } catch (x) {
    // What the server has to say about it. Without an answer the page offers to try again.
    if (x instanceof Refused && x.status) return alone(title, esc(x.say))
    throw x
  }
}
