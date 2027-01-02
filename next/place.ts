// One place: what to do with it, and its rooms side by side.
import { get, type Page } from './api.js'
import { baseline } from './baselines.js'
import { mount, type Compared, type Options, firstOf } from './compare.js'
import { shared } from './core.js'
import { link as fileLink } from './files.js'
import { pad } from './keys.js'
import {
  $,
  INDEX,
  REPOSITORY,
  byId,
  date,
  day,
  esc,
  ext,
  goesOn,
  here,
  gist,
  how,
  link,
  moment,
  name,
  behind,
  besides,
  named,
  titled,
  partOf,
  rev,
  placeList,
  saves,
  short,
  signed,
  slug,
  status,
  tone,
  type Html,
  bare,
  open,
  stop,
  written,
  sender,
  roomName,
} from './parts.js'
import { EN, counted, t, the, word } from './words.js'

let comparer: ReturnType<typeof mount> | null = null
/** A page has one comparison. A new one takes the place of the last. */
export function compare(rooms: Compared[], options: Options) {
  clear()
  comparer = mount($('#cmp'), rooms, options)
}
export function clear() {
  comparer?.destroy()
  comparer = null
}
type Change = NonNullable<Page['changes']>[number]
const span = (c: Change) => (c.from === c.to ? t`第 ${c.from} 行` : t`第 ${c.from}–${c.to} 行`)
/** A page as the server sends it, or one that is not public yet: its new keys come with it. */
type Place = Omit<Page, 'compare'> & { compare: Compared[] }
function alertOf(e: Place) {
  const o = e.official
  const by = (u: { commit?: string; date?: string; by?: string }) =>
    u.commit && u.date ? day(u.date) + (u.by ? t`（${signed(u.by)}）` : ' ') : ''
  const saved = (n?: number | null) => (n && n > 0 ? t`，省了 ${n} 帧` : '')
  const c = e.caught_up
  if (o.state === 'unchanged')
    return c
      ? `<p class="alert has">${t`<b>原来快 ${c.was_frames} 帧。</b>官方版 ${by(c)}也改了 ${placeList(c.rooms)}${saved(c.frames)}，这里只算剩下的 ${e.frames} 帧。`}</p>`
      : ''
  const who = by(o)
  if (o.state === 'partly_has_it') {
    const rest = e.rooms.filter((r) => !o.rooms!.some((x) => x.split('#')[0] === r))
    return `<p class="alert has">${t`<b>官方已有 ${placeList(o.rooms!)}。</b>官方版 ${who}改了这${o.rooms!.length > 1 ? t`几间` : t`一间`}${saved(o.frames)}，${placeList(rest)} 没改。收录版现在用官方的写法，这一处整个没再用。`}</p>`
  }
  if (o.state === 'already_has_it')
    return `<p class="alert has"><b>${t`官方已有。`}</b>${
      o.same_inputs
        ? t`官方版 ${who}已经改成一样的按键，不用再套。`
        : o.same_find
          ? e.by_room
            ? t`官方版 ${who}用另一种按键做了同样的改动，不用再套。`
            : o.frames === e.frames
              ? t`官方版 ${who}用另一种按键做出了同样的 ${e.frames} 帧，不用再套。`
              : t`官方版 ${who}改了同一间${saved(o.frames)}。收录版现在用官方的写法，不用再套。`
          : t`官方版 ${who}在这间房自己也省了 ${o.frames} 帧，走法和这里不一样。两种能不能叠起来，还没试过。`
    }</p>`
  return `<p class="alert">${t`<b>底稿变了。</b>官方版 ${who}改过这间房${
    o.frames && o.frames > 0 ? t`，省了 ${o.frames} 帧` : t`，没有省帧`
  }。`}${
    e.status === 'lead'
      ? t`下面是照旧版写的，差多少要重新量。`
      : t`下面是照旧版改的，不能直接替换，要重新对一遍。`
  }</p>`
}
const fileOf = (e: Place) => baseline(e.chapter)!.path.replace(/^.*\//, '')
/** Said first of every change, whoever found it and whatever it was made on. */
const IN_OURS = {
  now: t`已经并进收录版。`,
  before: t`以前并进过收录版，这里现在换成了别的走法。`,
  not_yet: t`还没并进收录版。`,
}
/** The new keys: the buttons that copy them or download the file, and where they go for whoever puts them in by hand.
 *  `main`: one of the buttons is what the page is for. */
function keysOf(e: Place, main: boolean): [buttons: string, steps: string] {
  const changes = e.changes!
  const on = e.made_on
  const fits = e.official.state === 'unchanged'
  const several = <K extends 'file' | 'room'>(k: K) => new Set(changes.map((c) => c[k])).size > 1
  /** Every button has its own keys with it. Another page can be made while this one is on the screen. */
  const keys = (c: Change) => `data-copy="${esc(c.new.map(pad).join('\n') + '\n')}"`
  const at = (c: Change) =>
    `${several('room') ? esc(roomName(c.room)) + t`，` : ''}${several('file') ? esc(c.file) + ' ' : ''}${span(c)}`
  const download = (first: boolean) =>
    `<a class="btn${first && main ? ' main' : ''}" href="${esc(here(e.download!.url))}" download>${t`下载${e.status === 'lead' ? t`这份` : t`改好的`} ${fileOf(e)}`}</a>`
  const old = fits ? '' : t`照旧版算，`
  const [one] = changes
  const take = on ? t`先<a href="${esc(here(on.file))}" download>下载那份收录版</a>，` : ''
  const gone = (c: Change) => `<code>${esc(c.old.join(' / '))}</code>`
  const others = shared(changes, baseline(e.chapter)!.path)
  const care = others.length
    ? `<p>${t`${others.map(esc).join(t`、`)} 不只这一份在用，照这样改会连别的一起变。只要这一份的话，下载${e.status === 'lead' ? t`这份` : t`改好的`} ${fileOf(e)} 就行。`}</p>`
    : ''
  if (changes.length > 1) {
    const there = several('file') ? '' : ` ${one.file} `
    const say = !on
      ? t`${old}官方版${there}里要换 ${changes.length} 段`
      : several('file')
        ? t`${old}${take}连它读的文件一共要换 ${changes.length} 段`
        : others.length
          ? t`${old}${take}它读的官方版 ${one.file} 里要换 ${changes.length} 段`
          : t`${old}${take}里面要换 ${changes.length} 段`
    const all = changes.map(
      (c) =>
        `<li><span>${at(c)}${c.new.length ? t`，换成 ${c.new.length} 行` : t`，删掉（${gone(c)}）`}</span>${
          c.new.length
            ? `<button ${keys(c)} aria-label="${t`复制新按键，${at(c)}`}">${t`复制新按键`}</button>`
            : ''
        }</li>`,
    )
    const ol = `<ol>${all.join('')}</ol>`
    // Dozens of them are folded away: whoever wants all that takes the file.
    const many = all.length > 12
    return [
      download(!!on || many || !!care),
      many
        ? `<p>${t`自己换的话，${say}。`}</p><details><summary>${t`看是哪 ${all.length} 段`}</summary>${ol}</details>${care}`
        : `<p>${t`${say}：`}</p>${ol}${care}`,
    ]
  }
  /** Made on our file the lines are in there, or else in an official one that it reads. */
  const where = on && !others.length ? t`里面` : ''
  const into = !on
    ? t`打开官方版 ${one.file}，`
    : take + (others.length ? t`打开它读的官方版 ${one.file}，` : '')
  if (one.new.length)
    return [
      `${on ? download(true) : ''}<button${fits && !on && main ? ' class="main"' : ''} ${keys(one)}>${t`复制新按键（${one.new.length} 行）`}</button>${on ? '' : download(false)}`,
      `<p>${t`${old}${into}把${where}${span(one)}（${one.old.length} 行）换成复制的这些。`}</p>${care}`,
    ]
  return [
    download(true),
    `<p>${t`或者自己改：${old}${into}删掉${where}${span(one)}（${gone(one)}）。`}</p>${care}`,
  ]
}
/** The rooms with other keys than in the file it was made from. */
const roomsOf = (e: Place) => [...new Set(e.compare.map((r) => r.room.split('#')[0]))]
/** What to do with a change: copy the keys, or download a file with it put in. */
function use(e: Place, own: boolean) {
  const file = e.download!
  const on = e.made_on
  const others = file.includes
  const fits = e.official.state === 'unchanged'
  const total = e.frames + others.reduce((n, id) => n + (byId(id)?.frames ?? 0), 0)
  const alone = () => {
    if (e.official.state === 'already_has_it')
      return t`<b>不用再套，官方已有。</b>想看这种走法，可以在旧版上换。`
    if (e.official.state === 'partly_has_it')
      return t`<b>不能直接套，有一部分官方已有。</b>想看这种走法，可以在旧版上换。`
    if (!fits) return t`<b>不能直接套，底稿变了。</b>可以先在旧版上看。`
    if (e.pending) return t`<b>还没算并进收录版快几帧。</b>算完就公开。`
    const ran =
      e.status === 'verified'
        ? ''
        : file.replayed
          ? t`模拟器里从头放到尾过，还没过实机。`
          : t`还没过实机，帧数照交的人的计时。`
    return `<b>${IN_OURS[state]}</b>${how()}${ran}${next()}`
  }
  const state = e.merged?.state ?? 'not_yet'
  const all = baseline(e.chapter)!.kind === 'side' ? t`整章` : t`整份`
  /** What a -0f does is said above, room by room. */
  const even = e.by_room ? t`${all}计时不变（-0f）。` : ''
  /** Where somebody goes on with it. */
  const next = () => {
    const leads = goesOn(e.id).map((l) => link(l.id) + (l.gap ? t`（${bare(l.gap, l.gap_en)}）` : ''))
    return leads.length ? t`再凑几帧就能真快，见线索 ${leads.join(t`、`)}。` : ''
  }
  /** How to take it: on which file, and what the whole chapter saves with it. */
  const how = () => {
    const together = (list: string[]) => list.map(link).join(t`、`)
    if (e.alone === false)
      return t`不能单独套，要和 ${together(others)} 一起套在官方版上，整章快 ${total} 帧。` + even
    if (!e.alone)
      return `${t`没单独试过。`}${e.checked_with!.length ? t`实机验的是和 ${together(e.checked_with!)} 一起。` : ''}${even}`
    // Not those that are only another way in our file with it: there its keys are the official ones.
    const n = roomsOf(e).length
    const base = on
      ? t`${state === 'not_yet' ? '' : t`并进来以前的`}收录版（${on.frames} 帧）`
      : the(t`官方版`)
    const saved = (on ?? e.base).frames - file.frames
    const own =
      e.alone_note && !/^.+间要一起套，整章快 \d+ 帧$/.test(e.alone_note)
        ? bare(e.alone_note, e.alone_note_en) + stop(e.alone_note, e.alone_note_en)
        : ''
    const put = e.pieces
      ? t`这 ${e.pieces.length} 条一起套在${base}上`
      : n > 1
        ? t`${counted(n)}间要一起套在${base}上`
        : t`单独套在${base}上就行`
    if (e.by_room) return `${put}${t`。`}${even}${own}`
    return (
      t`${put}，${all}快 ${saved} 帧。` + (saved === e.frames ? '' : t`并进收录版快 ${e.frames} 帧。`) + own
    )
  }
  const [do_, steps] = keysOf(e, true)
  const ran = file.replayed
    ? { game: t`在真实游戏里从头跑到尾过`, simulator: t`在模拟器里从头放到尾过，还没单独上实机` }[
        file.replayed
      ]
    : e.sender
      ? t`计时是交的人写的`
      : t`还没跑过，时间是照算的`
  const has = e.pieces
    ? t`里 ${e.pieces.length} 条都套好了`
    : others.length
      ? t`里 ${others.length + 1} 处都套好了`
      : t`只改了这一处`
  const what = [
    t`下载的${on ? t`是${e.sender ? t`交来的` : ''}整份，别的房间都和那份收录版一样` : t`整份${has}`}，${ran}：${file.time}（${file.frames} 帧）。`,
    e.base.current ? '' : t`用的是 ${day(e.base.date)} 的官方版，没有官方后来的改动。`,
    besides(e.base.file, file.needs),
  ].join('')
  return card(
    fits && e.alone !== false ? tone(e) : 'out',
    t`拿去用`,
    alone(),
    do_,
    `${fits && !e.alone && e.alone_note ? `<p>${bare(e.alone_note, e.alone_note_en)}${stop(e.alone_note, e.alone_note_en)}${open(e.alone_note, e.alone_note_en)}</p>` : ''}${steps}<p class="sub">${what}</p>
<p class="sub" role="status" id="did"></p>`,
    e,
    own,
  )
}
/** What matters first, with its buttons beside it. Then how to go about it, and where it comes from. */
function card(
  color: string,
  label: string,
  first: string,
  buttons: string,
  more: string,
  e: Place,
  own: boolean,
) {
  const lines = (e.official_lines ?? []).map((q) => {
    const url = `${REPOSITORY}/blob/HEAD/${q.file}#L${q.from}-L${q.to}`
    return `${t`${esc(roomName(q.room))}：`}${ext(url, t`${q.file} 第 ${q.from}–${q.to} 行`)}`
  })
  const lead = e.status === 'lead'
  const facts = [
    [t`状态`, status(e.status, e.plays_through) + (!lead ? '' : e.done_by ? t`，已经做成` : t`，还没做成`)],
    [t`谁`, e.by.map((by) => named(by, e.sender ? e.person : behind(by))).join(t`、`)],
    ...(e.sender && e.sender !== e.by[0]
      ? [[t`交的人`, sender(e) + (e.proxy ? t` <small>代交的账号，不是本人交的</small>` : '')]]
      : []),
    ...(e.sent_with
      ? [
          [
            t`一起交的`,
            t`第 ${e.sent_with.nth} 条，一共 ${e.sent_with.of} 条，<a href="#${esc(e.sent_with.whole)}">总的那一页</a>`,
          ],
        ]
      : []),
    ...(own ? [] : [[t`上传时间`, moment(e.uploaded)]]),
    ...(e.made_on
      ? [[t`改自`, t`<a href="${esc(here(e.made_on.file))}" download>收录版</a>，${e.made_on.frames} 帧`]]
      : []),
    [
      e.made_on ? t`底下的官方版` : t`改自`,
      t`${ext(e.base.url, t`官方版 ${e.base.file}`)}，${date(e.base.date)}${e.base.by ? t`（${esc(e.base.by)}）` : ''}`,
    ],
    ...(e.flag ? [[t`位置`, t`${esc(word(e.flag))}附近`]] : []),
    ...(lines.length ? [[t`在哪几行`, lines.join(t`，`)]] : []),
    ...(e.video && /^https?:/.test(e.video)
      ? [
          [
            t`录像`,
            `<a href="${esc(e.video)}" target="_blank" rel="noopener nofollow ugc">${esc(new URL(e.video).hostname)}</a>`,
          ],
        ]
      : []),
    ...(own ? [] : [[t`给 AI`, `<a href="${esc(here(e.json))}">${t`同样的内容，JSON`}</a>`]]),
  ]
  return `<section class="use" data-s="${color}" aria-label="${label}"><div class="ok"><p>${first}</p><div class="do">${buttons}</div></div>
<div class="more">${more}</div>
<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></section>`
}
/** The whole runs and the other files that play the same rooms. */
function alsoIn({ done, stuck, waiting }: NonNullable<Page['also_in']>) {
  const row = (label: string, ids: string[]) =>
    ids.length ? `<div><dt>${label}</dt><dd>${ids.map(fileLink).join(' ')}</dd></div>` : ''
  return `<h2>${t`放进别的种类`}</h2>
${done.length ? `<p class="sub">${t`用上了的，整份都在真实游戏里从头跑到尾过。`}</p>` : ''}<dl class="kinds">${row(t`用上了`, done)}${row(t`换进去走不通`, stuck)}${row(t`还没整份放过`, waiting)}</dl>`
}
/** What was sent in at once and turned out to be several changes, each of which works without the others. */
function inPieces(ids: string[]) {
  const row = (id: string) => {
    const e = byId(id)
    return e ? `<li><a href="#${e.id}">${placeList(e.rooms)}</a>${saves(e)}</li>` : ''
  }
  return `<h2>${t`拆成了 ${ids.length} 条`}</h2>
<p class="sub">${t`每一条单独套也走得完，各有自己的按键和下载，列表里放的是这几条。下面是交来的整份。`}</p>
<ol class="pieces split">${ids.map(row).join('')}</ol>`
}
type View = { a?: string; b?: string; at?: string; pick?: (address: string) => void }
export const place = async (id: string, crumb: string, view: View) =>
  placeOf(await get<Page>(`${id}.json${rev()}`), crumb, view)
/** `top`: what stands above a page that is not public, for the one who sent it or has to decide. */
export function placeOf(e: Place, crumb: string, view: View = {}, top?: string): Html {
  const own = top !== undefined
  const lead = e.status === 'lead'
  const drawn = e.compare.some((r) => r.map && r.versions.filter((v) => v.route).length > 1)
  const others = [...new Set(e.compare.flatMap((r) => r.others))]
  const missing = () => {
    const gap = e.gap && bare(e.gap, e.gap_en)
    const far = e.gap && gap + stop(e.gap, e.gap_en)
    const early = byId(e.zero_by ?? '')?.by_room?.reduce((n, x) => n + Math.max(0, x.frames), 0)
    const more = [
      e.changes && `<b>${t`线索，没做成，没核过。`}</b>`,
      e.gap && (e.changes ? far : `<b>${far}</b>`) + open(e.gap, e.gap_en),
      e.frames && t`补上以后可能省 ${e.frames}f。`,
      early && t`早的 ${early} 帧已经以 -0f 并进收录版，见 ${link(e.zero_by!)}。`,
    ]
    const [color, label, first, button] = e.done_by
      ? [
          'out',
          t`已经做成`,
          t`<b>已做成。</b>下面是当时写的。`,
          `<a class="btn main" href="#${esc(e.done_by)}">${t`去看 ${titled(e.done_by)}`}</a>`,
        ]
      : [
          'lead',
          t`还差多少`,
          more.filter(Boolean).join('') || t`还差多少没写。`,
          own
            ? ''
            : `<a class="btn" href="#submit">${t`做出来了，${INDEX.desk ? t`交上来` : t`先拿来比一比`}`}</a>`,
        ]
    const said = (zh?: string, en?: string) => zh && written(zh, en) + open(zh, en)
    const was = e.done_by && gap && t`当时写的差距：${gap}。`
    const then = [was, said(e.detail, e.detail_en), said(e.sure, e.sure_en)]
    const words = then.map((x) => (x ? `<p>${x}</p>` : '')).join('')
    if (!e.changes) return card(color, label, first, button, words, e, own)
    const [take, steps] = keysOf(e, false)
    const from = e.made_on ? t`收录版（${e.made_on.frames} 帧）` : t`${day(e.base.date)} 的官方版`
    const file = [
      t`下载的是整份，照${from}改的，只换了这条线索的几处。`,
      e.plays_through ? t`放得到底，总计时不变（-0f）：前面早出房，后面又等了回去。` : t`不一定放得到底。`,
      besides(e.base.file, e.download!.needs),
    ].join('')
    const all = `${words}${steps}<p class="sub">${file}</p>
<p class="sub" role="status" id="did"></p>`
    return card(color, label, first, button + take, all, e, own)
  }
  /** With a full stop, unless it ends with something else already. */
  const whole = (html: string, zh: string, en?: string) =>
    html + (/[！？!?]$/.test((EN && en) || zh) ? '' : stop(zh, en))
  const near = others.map(link).join(t`、`)
  const met = e.compare.filter((r) => r.others.length)
  const shared = new Set(met.map((r) => r.room.split('#')[0]))
  /** Not together with the others in our file, but as it was found. */
  const apart =
    e.sender || e.made_on || met.every((r) => r.versions.find((v) => v.id === 'new')?.name !== '收录版')
  const same = lead ? [] : e.rooms.filter((r) => !roomsOf(e).includes(r))
  const where =
    e.rooms.length > 1
      ? ` ${[...shared]
          .map(roomName)
          .map(esc)
          .join(t`、`)} `
      : t`这间房`
  const also = apart
    ? t`${where.trimStart()}还收过别的改法：${near}。`
    : t`收录版在${where}还有${others.length > 1 ? t`几` : t`另一`}处改动：${near}。下面的收录版里都有，画面从这一处开始放。`
  const say = e.sent_with
    ? t`和另外 ${e.sent_with.of - 1} 条<a href="#${esc(e.sent_with.whole)}">一起交的</a>，说明在总的那一页。`
    : whole(how(e), e.how, e.how_en) + open(e.how, e.how_en)
  const by = e.short_by && ` <small>${ext(e.short_by.url, t`用了 ${esc(e.short_by.name)} 的原话`)}</small>`
  return {
    title: name(e),
    head: `${crumb}
<h1 class="place" tabindex="-1"><b>${short(e.chapter)}</b> ${placeList(e.rooms)}${partOf(e)}${saves(e)}</h1>
${
  e.short
    ? `<p class="say">${e.by_room ? gist(e) : whole(gist(e), e.short, e.short_en)}${by ?? ''}</p>${e.how ? `\n<details class="full"><summary>${t`详细说明`}</summary><p>${say}</p></details>` : ''}`
    : `<p class="say">${say}</p>`
}`,
    html: `<article>${top ?? ''}${e.pieces ? inPieces(e.pieces) : ''}${alertOf(e)}${lead ? missing() : use(e, own)}
${e.also_in ? alsoIn(e.also_in) : ''}
${e.tried?.length ? `<h2>${t`试过什么`}</h2><ul class="tried">${e.tried.map((zh, i) => `<li>${written(zh, e.tried_en?.[i])}${open(zh, e.tried_en?.[i])}</li>`).join('')}</ul>` : ''}
<h2>${lead && !e.changes ? t`官方版现在怎么走` : drawn ? t`两条路线` : t`新旧按键`}</h2>
${others.length && !lead ? `<p class="sub">${also}</p>` : ''}${
      same.length
        ? `<p class="sub">${t`另外 ${same.length} 间（${same
            .map(roomName)
            .map(esc)
            .join(t`、`)}）按键和${the(e.made_on ? t`收录版` : t`官方版`)}一样，这里不比。`}</p>`
        : ''
    }<div id="cmp"></div>
${own ? '' : `<p class="next"><a class="btn" href="#c-${e.chapter.toLowerCase()}">${baseline(e.chapter)!.kind === 'side' ? t`${e.chapter} 的其他优化点` : t`回到 ${short(e.chapter)}`}</a></p>`}</article>`,
    after() {
      compare(e.compare, {
        chapter: e.chapter,
        base: e.base.date,
        today:
          ['already_has_it', 'partly_has_it'].includes(e.official.state) &&
          !('same_inputs' in e.official && e.official.same_inputs),
        room: e.compare.find((r) => slug(r.room) === view.at)?.room,
        a: view.a,
        b: view.b,
        onPick(a, b, at) {
          const where = e.compare.length > 1 && at !== firstOf(e.compare).room ? '-at-' + slug(at) : ''
          view.pick?.(`#${e.id}-vs-${a}-${b}${where}`)
        },
      })
    },
  }
}
