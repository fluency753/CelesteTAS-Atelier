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
  written,
} from './parts.js'
import { placeOf } from './place.js'
import { complain, sheet, told, visit } from './send.js'
import { EN, t } from './words.js'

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
  if (e.stage === 'waiting') return [t`待审`, 'out', 'idle']
  if (e.stage === 'returned') return [t`退回`, 'back', 'back']
  if (e.stage === 'withdrawn') return [e.replaced_by ? t`收起来了` : t`已撤回`, 'gone', 'gone']
  if (e.kind === 'lead') return [t`已进列表`, 'lead', 'lead']
  return e.played ? [t`实机验过`, 'fast', 'verified'] : [t`待实机`, 'wait', 'unverified']
}
const outcome = (s: Simulated) =>
  s.is === 'failed' ? t`自动审核没通过` : s.reason?.startsWith(HOLDS) ? t`自动审核` : t`自动审核没核成`
const reasonOf = (s: Simulated) => written(s.reason ?? '', s.reason_en)
/** What the simulator had against a file that still waits. */
const against = ({ stage, simulated: s }: Sent) =>
  stage !== 'waiting' || !s || s.is === 'passed' ? '' : t`<b>${outcome(s)}：</b>${reasonOf(s)}。`
const said = (e: Sent) => against(e) && against(e) + '<br>'
/** Nobody sent it back. It counts for another file than the one it was sent in as, and whoever sent it should know. */
const counts = ({ moved_from: from, chapter }: Sent) =>
  from ? t`交的是 ${from.chapter}。这几间单章 ${chapter} 也读，换成 ${chapter} 记。` : ''
/** Nobody sent it back for that either. */
const righted = ({ retimed: time }: Sent) =>
  time ? t`末行计时原来写的 ${time.was}，放出来是 ${time.is}，已经改过来了。` : ''
const dotted = ([text, , dot]: string[]) => `<span class="st ${dot}">${text}</span>`
const saves = (e: Sent) =>
  e.pending
    ? `<span class="fr wait">${t`待算`}</span>`
    : e.kind === 'lead'
      ? `<span class="fr lead">${e.frames ? t`<small>可能省</small> ${e.frames}f` : ''}</span>`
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
      ? t`文件和写的字都删掉了。`
      : `${e.replaced_by ? t`<b>你后来交的 ${esc(e.replaced_by)} 省得更多，换成那一条了。</b><br>` : ''}${[counts(e), righted(e)].map((x) => x && `<b>${x}</b><br>`).join('')}${said(e)}${e.reason ? t`<b>退回的原因：${written(e.reason)}</b><br>` : ''}${written(e.how, e.how_en)}`
  const by = (e: Sent) => (e.agent ? `<span class="mk has">${t`${esc(e.agent)} 交的`}</span>` : '')
  const rows = (gone: boolean) =>
    items
      .filter((e) => (e.stage === 'withdrawn') === gone)
      .map((e) => row('mine', stands(e)[1], e, dotted(stands(e)) + by(e), how(e)))
  const heads = [t`房间`, t`省几帧`, t`到哪一步`, t`怎么省的`, t`交的时间`]
  const [open, gone] = [rows(false), rows(true)]
  return `${open.length ? list(heads, open) : ''}${gone.length ? `<details class="older"><summary>${t`撤回的和换掉的 ${gone.length} 条`}</summary>${list(heads, gone)}</details>` : ''}`
}
async function review(): Promise<Html> {
  const { waiting, listed } = await ask<Review>('review.json')
  if (listed.some(moved)) await relist()
  const heads = (state: string, time: string) => [t`房间`, t`省几帧`, state, t`怎么省的`, t`交的人`, time]
  const mark = (e: Sent) =>
    `<span class="st ${e.kind === 'lead' ? 'lead' : 'unverified'}">${e.kind === 'lead' ? t`线索` : t`文件`}</span>${e.kind === 'tas' && !e.simulated ? `<span class="mk has">${t`还没自动审核`}</span>` : ''}${e.mine ? `<span class="mk has">${t`自己交的，要另一位审`}</span>` : ''}`
  const todo = waiting.filter((e) => !e.mine).length
  const own = waiting.length - todo
  const done = listed.map((e) =>
    row(
      'review',
      stands(e)[1],
      e,
      dotted(stands(e)),
      written(e.how, e.how_en),
      named(e.sender, e.person),
      e.listed,
    ),
  )
  const recent = (rows: string[]) => list(heads(t`状态`, t`进列表`), rows)
  return {
    title: t`审核`,
    head: `<h1 tabindex="-1">${t`审核`}</h1><p>${told()}<b>${todo ? t`${todo} 条等你审。` : t`没有等你审的。`}</b>${own ? t`你自己交的 ${own} 条，要另一位审。` : ''}</p>`,
    html: `${
      waiting.length
        ? list(
            heads(t`交的是`, t`交的时间`),
            waiting.map((e) =>
              row(
                'review',
                e.mine ? 'out' : 'lead',
                e,
                mark(e),
                said(e) + written(e.how, e.how_en),
                named(e.sender, e.person),
              ),
            ),
          )
        : empty(t`都审完了`, t`有人再交，会列在这里，先交的在前。`)
    }
<h2>${t`最近进列表的`}</h2>
${done.length ? recent(done.slice(0, 10)) : `<p class="sub">${t`还没有。`}</p>`}
${done.length > 10 ? `<details class="older"><summary>${t`更早的 ${done.length - 10} 条`}</summary>${recent(done.slice(10))}</details>` : ''}`,
  }
}

/* ---------- one of them ---------- */
/** The page visitors see or would see, with something on top of it. */
const shown = (e: SentPage, crumb: string, top: string) =>
  placeOf(
    e.entry!,
    crumb,
    {},
    `${top}<h2>${e.stage === 'listed' ? t`公开的是这些` : e.replaced_by ? t`收起来以前，公开的是这些` : t`通过以后，公开的是这些`}</h2>`,
  )
/** Where it is at and what can be done about it, then what there is to know. */
const card = (color: string, label: string, first: string, buttons: string, more = '') =>
  `<section class="use desk" data-s="${color}" aria-label="${label}"><div class="ok"><p>${first}</p><div class="do">${buttons}</div></div>
<p class="err said" role="alert"></p>${more && `<div class="more">${more}</div>`}</section>`

function own(e: SentPage): Html {
  const crumb = `<p class="crumb"><a href="#mine">${t`‹ 我交的`}</a></p>`
  const [before, last] = e.log.slice(-2).map((x) => x.what)
  const out = ['listed', 'played', 'back', 'restored'].includes(before)
  const lead = e.kind === 'lead'
  const sim = e.simulated?.is
  const cloud = !!e.simulated?.sim.startsWith(CLOUD)
  const now = unplayed(e)
  const waits =
    lead || sim === 'unsure'
      ? t`等管理员看，通过以后才公开。`
      : sim === 'failed'
        ? cloud
          ? t`改了马上能再交，几秒就有结果。不改的话，等管理员看。`
          : t`改好再交，会重新审一遍。不改的话，等管理员看。`
        : sim === 'passed'
          ? cloud
            ? t`模拟器里从头放到尾，没死${e.retimed ? '' : t`，计时也对得上`}。并进收录版快几帧要另外算，有时要等几个小时，算好自动进列表，不用再交。`
            : t`模拟器里从头放到尾过了，正在算并进收录版快几帧，算完就公开。`
          : now
            ? t`正在用模拟器从头放一遍，一般几秒出结果，最多一分钟。`
            : INDEX.at_once
              ? t`这会儿放不了，晚点会自动审，不用再交。`
              : t`会自动用模拟器从头放一遍，一般几分钟出结果，有时要等几个小时。放通过就公开，没通过再等管理员看。`
  const state = !CHAPTERS.includes(e.chapter)
    ? ''
    : !undrawn(e)
      ? t`画面做好了，就在下面。`
      : asked.has('draw ' + e.id)
        ? lead
          ? t`画面这次没做成。`
          : t`画面要等实机放过再有。`
        : t`画面正在做，几秒就好。`
  const picture = state && `<span role="status">${state}</span>`
  const at = cloud && sim === 'failed' ? t`没放通过。` : cloud && sim === 'passed' ? t`放过了。` : t`待审。`
  const gone = out ? t`从列表里撤下来了` : t`退回了`
  const first = {
    waiting: `<b>${told() || at}</b><span role="status">${waits}</span>`,
    returned: t`<b>${last === 'failed' ? t`实机没对上，${gone}` : gone}。</b>改好再交，会再审一遍。`,
    listed: lead
      ? `${t`<b>进列表了。</b>谁都看得到。`}${INDEX.at_once && e.file ? picture : ''}`
      : e.played
        ? `<b>${t`进列表了，实机验过。`}</b>`
        : cloud && sim === 'passed'
          ? `${t`<b>过了，快 ${e.frames} 帧，已经进列表。</b>还差在真实游戏里从头放一遍，放过了会标成实机验过。`}${picture}`
          : t`<b>进列表了，待实机。</b>${sim === 'passed' ? t`模拟器里从头放到尾过了，` : ''}等人在真实游戏里从头跑一遍。`,
    withdrawn: e.replaced_by
      ? t`<b>收起来了。</b>你后来交的 ${link(e.replaced_by)} 在同一处省得更多。旧网址会跳到那一条。`
      : t`<b>已撤回。</b>文件和你写的字都从库里删掉了，备份里还会留一阵。`,
  }[e.stage]
  if (!e.entry)
    return {
      title: titled(e),
      head: `${crumb}<h1 class="place" tabindex="-1"><b>${e.chapter}</b> ${placeList(e.rooms)}</h1>`,
      html: card('out', t`到哪一步`, first, `<a class="btn" href="#submit">${t`再交一份`}</a>`),
    }
  const back = e.stage === 'returned' || (cloud && e.stage === 'waiting' && sim === 'failed')
  const buttons = [
    e.stage === 'listed' ? `<a class="btn main" href="#${e.id}">${t`看公开的那一页`}</a>` : '',
    e.can.edit
      ? `<a class="btn${back ? ' main' : ''}" href="#edit-${e.id}">${back ? t`改了再交` : t`改`}</a>`
      : '',
    e.can.withdraw ? `<button id="undo">${t`撤回`}</button>` : '',
  ].join('')
  const came = (say: string, url: string, chapter: string) =>
    `<p>${say}<a href="${esc(here(url))}" download>${t`下载你交的那份 ${chapter}.tas`}</a></p>`
  const more = [
    e.restored ? `<p>${t`上次退回是流水线量错了，已经放回来了，不用再交。`}</p>` : '',
    e.moved_from ? came(counts(e), e.moved_from.url, e.moved_from.chapter) : '',
    e.retimed ? came(righted(e), e.retimed.url, e.chapter) : '',
    e.reason ? `<p class="alert"><b>${t`退回的原因：`}</b>${written(e.reason)}</p>` : '',
    against(e) && `<p class="alert">${against(e)}</p>`,
    e.stage === 'listed' && e.can.withdraw ? `<p>${t`要改的话，撤回再重新交。`}</p>` : '',
  ].join('')
  const q = shown(e, crumb, card(stands(e)[1], t`到哪一步`, first, buttons, more))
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
          undo.textContent = t`真的撤回`
          undo.classList.add('sure')
          $('.said').textContent =
            e.stage === 'listed'
              ? t`撤回以后，列表和更新记录里都没有它，文件和你写的字从库里删掉，备份里还会留一阵。再点一次就撤回。`
              : t`撤回以后，文件和你写的字从库里删掉，备份里还会留一阵。再点一次就撤回。`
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
          visit('#mine', t`${titled(e)} 撤回了。`)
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
    `<ul>${list.map(([n, text]) => `<li>${t`第 ${n} 行 <code>${esc(text)}</code>`}</li>`).join('')}</ul>`
  const [some, more] = [e.comments.slice(0, 8), e.comments.slice(8)]
  /** Two entries about one room have the same name. */
  const which = (id: string) => {
    const one = byId(id)
    return link(id) + (one?.sender ? t`（${named(one.sender, one.person)} 交的）` : '')
  }
  const same = e.same ?? []
  const others = e.same_room.filter((id) => !same.includes(id))
  const { simulated: sim } = e
  const by = sim && t`（模拟器版本 ${esc(sim.sim)}）`
  const watch = [
    against(e) && t`${outcome(sim!)}${by}：${reasonOf(sim!)}。`,
    same.length && !listed ? t`按键和已经收的一模一样：${same.map(which).join(t`、`)}。不用再收。` : '',
    some.length ? `${t`文件里多出来 ${e.comments.length} 行注释：`}${lines(some)}` : '',
    more.length ? `<details><summary>${t`其余 ${more.length} 行注释`}</summary>${lines(more)}</details>` : '',
    others.length ? t`同一间房已经收过：${others.map(which).join(t`、`)}。` : '',
    e.also_waiting.length
      ? t`同一间房还有 ${e.also_waiting.length} 份在等：${e.also_waiting.map((id, i) => `<a href="#review-${esc(id)}">${t`第 ${i + 1} 份`}</a>`).join(t`、`)}。`
      : '',
    {
      unchanged: base.current || lead ? '' : t`改自旧版。官方后来改过别处，这里没动。`,
      base_changed: t`官方版后来改过这间房，要重新对一遍。`,
      already_has_it: t`官方版已经有这处了。`,
      partly_has_it: t`官方版已经有这处的一部分了。`,
    }[official.state],
    ...(listed ? [] : e.log)
      .filter((x) => x.reason && !x.sim)
      .map((x) => `${t`${day(x.at)} 退回过：`}${written(x.reason!)}`),
  ].filter(Boolean)
  const from = entry.made_on
    ? t`收录版（${entry.made_on.frames} 帧）`
    : base.current
      ? t`现在的官方版`
      : ` ${t`${date(base.date)} 的官方版`}`
  const checked = lead
    ? e.file
      ? t`附了一份 .tas，网站只查了格式：是 ${e.chapter} 的稿子，改自${from}，没有官方没用过的指令。没放过，说得对不对，要你看。`
      : t`网站只查了官方版里有这间房。说得对不对，要你看。`
    : t`网站查过：是 ${e.chapter}，改自${from}，${e.pending ? t`并进收录版快几帧还没算` : t`计时快 ${e.frames} 帧`}，没有官方没用过的指令${same.length ? '' : t`，按键和已经收的不重`}。计时是${
        e.retimed
          ? t`模拟器里从头放到尾的${by}`
          : t`文件里写的${
              !sim
                ? t`，模拟器还没放过，${INDEX.at_once ? t`晚点会自动放` : t`一般几分钟，有时要等几个小时`}`
                : sim.is === 'passed'
                  ? t`，在模拟器里从头放到尾也是这么多${by}`
                  : listed
                    ? `${t`，${outcome(sim)}${by}：`}${reasonOf(sim)}`
                    : ''
            }`
      }。`
  const first = listed
    ? `<b>${t`已经在列表里${sim?.is === 'passed' ? t`，模拟器自动通过的` : ''}。`}</b>`
    : e.mine
      ? `<b>${t`自己交的，要另一位管理员来审。`}</b>`
      : e.can.decide
        ? `<b>${t`等你审。`}</b>${watch.length ? t`有要留意的，在下面。` : ''}`
        : t`<b>退回了。</b>等交的人改好再交。`
  const buttons = [
    listed ? `<a class="btn" href="#${e.id}">${t`看公开的那一页`}</a>` : '',
    e.mine ? `<a class="btn" href="#mine-${e.id}">${t`改或者撤回`}</a>` : '',
    e.can.decide && !listed ? `<button class="main" id="yes">${t`通过`}</button>` : '',
  ].join('')
  // The page below has it in one language. Whoever lets it in should see all of what everybody can read then.
  const other = (
    EN ? [e.how, e.gap, ...(e.tried ?? [])] : [e.how_en, e.gap_en, ...(e.tried_en ?? [])]
  ).filter((x) => !!x)
  const since = e.account?.since ? t`，${date(e.account.since)} 注册` : ''
  const facts = [
    [
      t`交的人`,
      `${named(e.sender, e.person)}${e.agent ? t`（程序 ${esc(e.agent)}）` : ''}${e.account ? ` <small>${t`账号 ${esc(e.account.id)}${since}`}</small>` : ''}`,
    ],
    [t`交的时间`, moment(e.sent)],
    [t`归属`, esc(e.by)],
    e.how_en
      ? [
          EN ? 'Chinese' : 'English',
          `<span lang="${EN ? 'zh-CN' : 'en'}">${other.map(esc).join('<br>')}</span>`,
        ]
      : [],
    e.video && /^https?:/.test(e.video)
      ? [t`录像`, `<a href="${esc(e.video)}" target="_blank" rel="noopener nofollow ugc">${esc(e.video)}</a>`]
      : [],
    e.moved_from
      ? [
          t`交的是`,
          `<a href="${esc(here(e.moved_from.url))}" download>${esc(e.moved_from.chapter)}.tas</a> <small>${t`这几间单章 ${e.chapter} 也读，换成 ${e.chapter} 记。`}</small>`,
        ]
      : [],
    e.retimed
      ? [
          t`交的是`,
          `<a href="${esc(here(e.retimed.url))}" download>${esc(e.chapter)}.tas</a> <small>${righted(e)}</small>`,
        ]
      : [],
    e.file
      ? [t`文件`, t`<a href="${esc(here(e.file.url))}" download>${esc(e.file.name)}</a>，${e.file.lines} 行`]
      : [],
  ].filter((f) => f.length)
  const no = listed ? t`从列表里撤下来` : t`退回§动作`
  const refuse = e.can.decide
    ? `<form class="no"><label for="why">${t`${listed ? t`要撤下来` : t`要退回`}，先写原因 <small>交的人看得到</small>`}</label>
<div><textarea id="why" name="reason" rows="1">${esc(reasons.get(e.id))}</textarea><button disabled>${no}</button></div></form>`
    : ''
  const top = card(
    listed ? stands(e)[1] : e.can.decide ? 'lead' : 'out',
    t`审核`,
    first,
    buttons,
    `<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>
<p>${checked}</p>${watch.length ? `<div class="note"><h3>${t`要留意`}</h3><ul>${watch.map((t) => `<li>${t}</li>`).join('')}</ul></div>` : ''}${refuse}`,
  )
  const q = shown(e, `<p class="crumb"><a href="#review">${t`‹ 审核`}</a></p>`, top)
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
              ? t`通过了，已经在列表里。`
              : t`通过了，已经在列表里，待实机。`
            : listed
              ? t`撤下来了。`
              : t`退回了。`
          visit('#review', `${titled(e)} ${done}`)
        } catch (x) {
          const no = x as Refused
          if (yes) yes.disabled = false
          ready()
          ;(accept ? yes : back)?.focus()
          complain(
            desk,
            no.code === 'CHANGED'
              ? new Refused(t`交的人刚改过，或者另一位已经审了。刷新再看一遍。`, no.code)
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
  html: `<p>${buttons}<a class="btn" href="#home">${t`回首页`}</a></p>`,
  after,
})
export async function desk(kind: string, id?: string): Promise<Html> {
  const title = kind === 'review' ? t`审核` : t`我交的`
  const me = await whoami()
  if (!me?.signed_in)
    return alone(title, t`登录以后才看得到。`, `<button class="main" id="in">${t`登录`}</button> `, () => {
      $('#in').onclick = () => signIn()
    })
  if (kind === 'review' && !me.reviewer) return alone(title, t`只有管理员能看。`)
  try {
    if (!id) return await review()
    const e = await ask<SentPage>(`submissions/${id}.json`)
    // An old number leads to what it became.
    if (e.id !== id) history.replaceState(null, '', `#${kind}-${e.id}`)
    if (moved(e)) await relist()
    if (kind === 'review' && e.entry) return decide(e)
    return kind === 'edit' && e.can.edit ? await sheet(e.kind === 'lead', e) : own(e)
  } catch (x) {
    // What the server has to say about it. Without an answer the page offers to try again.
    if (x instanceof Refused && x.status) return alone(title, esc(x.say))
    throw x
  }
}
