// The pages. Each has its own address after the #, filters included. What they show comes from
// /api/next; the rules are in core.ts. Whatever the old site had an address for ends here, too.
import {
  get,
  look,
  type ChapterPage,
  type ChapterView,
  type Head,
  type Index,
  type Share,
  type Spot,
  type Status,
  type Updates,
} from './api.js'
import { account, header, login, passing, recover, register, second, unsaved, wire } from './account.js'
import { admin } from './admin.js'
import { archive } from './archive.js'
import { baseline } from './baselines.js'
import type { Timing } from './core.js'
import {
  beside,
  file,
  fill,
  isKind,
  kind as ofKind,
  kinds,
  others,
  ourUpdates,
  rest,
  scaled,
  updates,
} from './files.js'
import { copy } from './keys.js'
import {
  $,
  CHAPTERS,
  CHECK,
  REPOSITORY,
  INDEX,
  SAY,
  TONE,
  all,
  bare,
  byId,
  change,
  checked,
  date,
  day,
  did,
  empty,
  esc,
  ext,
  few,
  here,
  gist,
  isOpen,
  key,
  marked,
  credit,
  behind,
  named,
  titled,
  of,
  onPage,
  open,
  order,
  paint,
  partOf,
  place as opened,
  rev,
  placeList,
  placeName,
  short,
  saves,
  setIndex,
  signed,
  stamp,
  moment,
  state,
  status,
  tile,
  tone,
  when,
  written,
  zoned,
  type Html,
  type State,
  sender,
  roomName,
} from './parts.js'
import { clear, place } from './place.js'
import { person } from './person.js'
import { desk } from './review.js'
import { submit } from './send.js'
import { tokens } from './tokens.js'
import { notice } from './notice.js'
import { EN, QUERY, swap, t, the, word } from './words.js'

const HOUR = 3600e3
const main = $('#main')
{
  // The header has the name of the other language, in that language.
  const a = $<HTMLAnchorElement>('#lang')
  if (EN) {
    a.textContent = '中文'
    a.lang = a.hreflang = 'zh-CN'
    a.href = '/?lang=zh'
  }
  a.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    swap()
  }
}

/* ---------- addresses of the old site ---------- */
/** What to say on the first page to somebody who came by one of them. */
let moved = ''
{
  const { pathname, search, hash } = location
  // /next is where this site was before. The server leads from there to / already.
  const own = /^\/(?:(?:next|index\.html)(?:\/.*)?)?$/.test(pathname)
  if (!own || /[?&](?:view|map|room|category|baseline_id|q)=/.test(search)) {
    const id = /^\/[co]\/([co]_[\w-]+)\/?$/.exec(pathname)?.[1]
    moved = `<p class="note">${t`旧版已经关闭，旧内容在<a href="#archive${id ? '-' + id : ''}">归档</a>。`}</p>`
  }
  if (pathname + search !== '/' + QUERY) history.replaceState(null, '', '/' + QUERY + hash)
}

/* ---------- lists ---------- */
const TABS = [
  ['all', t`全部`],
  ['real', t`实机验过§筛选`, 'verified'],
  ['wait', t`待实机§筛选`, 'unverified'],
  ['lead', t`线索§多`, 'lead'],
]
type Tab = 'all' | 'real' | 'wait' | 'lead'
const isIn = (e: Head, tab: string) =>
  tab === 'all' || (tab === 'lead' ? isOpen(e) : e.status === TABS.find((t) => t[0] === tab)![2])
const tabs = (es: Head[], now: Tab, to: string, between = '-') =>
  `<ul class="tabs" aria-label="${t`按状态筛选`}">${TABS.map(([k, text]) => {
    const at = k === now ? ' aria-current="true"' : ''
    const n = es.filter((e) => isIn(e, k)).length
    return `<li><a href="${esc(to)}${k === 'all' ? '' : between + k}"${at}>${text}<i>${n}</i></a></li>`
  }).join('')}</ul>`
const HEAD = [t`房间`, t`省几帧`, t`状态`, t`怎么省的`, t`谁`, t`上传时间`]
  .map((t) => `<span>${t}</span>`)
  .join('')
/** What one saves in a whole file, and beside it how many it saves in its own where that is another number. */
const savesHere = ({ frames }: Share) => (frames ? change(-frames) : '<span class="fr out">0f</span>')
function elsewhere({ frames, through = [] }: Share, e: Head) {
  const some = [
    frames === e.frames ? '' : t`在 ${short(e.chapter)} 里 -${e.frames}f`,
    through.length > 1 ? t`${through.map(short).join(t`、`)} 都用上了` : '',
  ].filter(Boolean)
  return some.length ? `<small>${some.join(t`，`)}</small>` : ''
}
function line(e: Head, inChapter: boolean, to: string, part?: Share) {
  const first = e.done_by ? t`已做成，见 ${titled(e.done_by)}` : e.gap && bare(e.gap, e.gap_en)
  const gap = first ? `<b>${t`${first}。`}</b>` : ''
  return `<li><div class="row" data-s="${tone(e)}"><a class="rm to" href="${to}">${inChapter ? '' : `<b>${short(e.chapter)}</b> `}${placeList(e.rooms)}${partOf(e)}</a>${part ? savesHere(part) : saves(e)}
<span class="how">${gap}${gist(e)}${part ? elsewhere(part, e) : ''}</span><span class="meta">
<span class="stc">${status(e.status, e.plays_through)}${marked(e.official)}</span>
<span class="who">${credit(e)}</span>${stamp(e.uploaded)}</span></div></li>`
}
/** A place that is nothing of ours, or that the list has no more: it leads nowhere, and nobody is named. */
const bareLine = (part: Share, of: string) =>
  `<li><div class="row" data-s="${TONE.verified}"><span class="rm"><b>${part.through?.map(short).join(t`、`) || esc(of)}</b> ${placeList(part.rooms)}</span>${savesHere(part)}
<span class="how">${part.say ? bare(part.say, part.say_en) + open(part.say, part.say_en) : t`那时候在里面的一处改动，后来换掉了`}</span><span class="meta">
<span class="stc">${status('verified')}</span></span></div></li>`
const listed = (rows: string[], inChapter = false) =>
  `<div class="${inChapter ? 'nochap' : ''}"><div class="list"><div class="lh" aria-hidden="true">${HEAD}</div></div>
<ul class="list more">${rows.join('')}</ul></div>`
const list = (es: Head[], inChapter = false, to = (e: Head) => '#' + e.id) =>
  listed(
    es.map((e) => line(e, inChapter, to(e))),
    inChapter,
  )
/** Where the frames of a file come from. `of`: what that file is called. */
const parts = (all: Share[], of: string) =>
  listed(
    all.map((part) => {
      const e = byId(part.id ?? '')
      return e ? line(e, false, '#' + e.id, part) : bareLine(part, of)
    }),
  )
const sorted = (tab: Tab) =>
  `<p class="found">${tab === 'lead' ? t`差得最少的在前，不按像素算的排最后。` : t`新的在前。`}</p>`

/* ---------- home: the chapters, and the few files that stand with them. The changes are listed once one is opened ---------- */
function home(): Html {
  const cell = (c: string) => {
    const es = of(c)
    const n = (s: Status) => es.filter((e) => e.status === s).length
    return tile({
      ...{ name: c, to: `href="#c-${c.toLowerCase()}"`, state: state(c), ahead: INDEX.chapters[c].faster_by },
      ...{ done: n('verified'), waiting: n('unverified'), leads: es.filter(isOpen).length },
    })
  }
  const row = (n: string) =>
    `<li>${CHAPTERS.filter((c) => c[0] === n)
      .map((c) => cell(c) + beside(c))
      .join('')}</li>`
  const leads = all().filter(isOpen).length
  return {
    title: t`优化点`,
    head: `<h1>${t`《蔚蓝》TAS 优化点`}</h1>
<p>${t`这里记的是探索时发现的、还能省帧的地方：有的已经做成，有的只差一点。人和 AI 都可以查，拿去整合。官方版在 ${ext(REPOSITORY, t`CelesteTAS 官方仓库`)}。`}</p>`,
    html: `${moved}${kinds('side')}
${key(SAY)}
<ol class="chs"><li class="side" aria-hidden="true"><span>${t`A 面`}</span><span>${t`B 面`}</span><span>${t`C 面`}</span></li>${[...'123456789'].map(row).join('')}</ol>
${rest()}
<p class="found">${t`不分章看：<a href="#all">全部 ${all().length} 处</a>，<a href="#all-lead">只看线索 ${leads} 条</a>`}</p>`,
    after: () => void fill(),
  }
}
function everything(tab: Tab): Html {
  const hit = all()
    .filter((e) => isIn(e, tab))
    .sort(order)
  return {
    title: t`全部优化点`,
    nav: 'home',
    head: `<p class="crumb"><a href="#home">${t`‹ 全部章节`}</a></p>
<h1 tabindex="-1">${tab === 'lead' ? t`还没做成的线索` : t`全部优化点`}</h1>`,
    html: `${tabs(all(), tab, '#all')}
${hit.length ? sorted(tab) + list(hit) : empty(t`没有等实机的`, t`做成的改动，都已经在真实游戏里跑过。`)}`,
  }
}

/* ---------- one chapter ---------- */
const why = ({ fastest: f }: ChapterView) =>
  (f.note && written(f.note, f.note_en)) ??
  { pass: '', fail: t`跑过，没对上`, unknown: t`这一版还没跑` }[f.game_check]
/** What to know about the fastest version, beyond its time. */
function remarks(c: ChapterView, updates?: ChapterPage['updates']) {
  const out: string[] = []
  if (c.behind) {
    const u = updates?.at(-1)
    const what = u
      ? t`${u.who ? t`，` + signed(u.who) : ''}，动了 ${u.rooms
          .slice(0, 4)
          .map(esc)
          .join(t`、`)}`
      : ''
    out.push(
      updates
        ? t`官方版有新改动，还没合进来（${day(u?.date ?? c.official.updated)}${what}）。合起来会不会更快，还没试。`
        : t`官方版 ${day(c.official.updated)} 有新改动，还没合进来`,
    )
  }
  for (const w of c.waiting) out.push(t`另有一份 ${w.time}（${w.frames} 帧）只过了模拟器，待实机，不算。`)
  for (const w of c.overtaken)
    out.push(
      w.level && w.frames === c.official.frames
        ? t`收录版 ${w.time}（${w.frames} 帧）和官方版一样快，里面的改动都是 -0f。`
        : t`收录版 ${w.time}（${w.frames} 帧）已经被官方版追上，留作记录。`,
    )
  return out
}
async function chapter(id: string, tab: Tab, whole: boolean): Promise<Html> {
  const c = await get<ChapterPage>(`chapters/${id.toLowerCase()}.json${rev()}`)
  const best = c.fastest
  const o = c.official
  const ours = best.from === 'atelier'
  const es = of(id).sort(onPage)
  const hit = es.filter((e) => isIn(e, tab))
  const line = (title: string, v: { time: string; frames: number }, tail: string, file: string, s = '') =>
    `<div${s && ` data-s="${s}"`}><dt>${title}</dt><dd><span class="n">${v.time}</span><span class="sub">${t`${v.frames} 帧`}</span></dd><p>${tail}</p><dd>${file}</dd></div>`
  const official = ext(o.url, t`去看 ${id}.tas`)
  const nothing = () => {
    if (!es.length) return empty(t`${id} 暂无线索`, t`也还没有做成的改动。`)
    if (tab === 'wait')
      return empty(
        t`没有等实机的`,
        es.some((e) => e.status !== 'lead') ? t`做成的改动，都已经在真实游戏里跑过。` : t`换个状态看看。`,
      )
    return empty(tab === 'lead' ? t`${id} 暂无线索` : t`${id} 还没有做成的`, t`换个状态看看。`)
  }
  const missing = c.rooms_without_route
  const scale = scaled(whole, c.steps, c.versions)
  return {
    title: t`${id} 的优化点`,
    nav: 'home',
    head: `<p class="crumb"><a href="${parent}">‹ ${parent === '#records' ? t`各章记录` : t`全部章节`}</a></p>
<div class="chead"><h1 class="n chn" data-s="${state(id)}" tabindex="-1">${id}</h1>
<p class="times"><span>${t`目前最快<b class="n">${best.time}</b><small>${best.frames} 帧，${ours ? t`收录版` : t`官方版`}</small>`}</span>${
      ours
        ? `<span>${t`官方版<b class="n">${o.time}</b><small>${o.frames} 帧</small>`}</span><span class="n up">-${c.faster_by}f<span class="vh">${t`，收录版比官方版快 ${c.faster_by} 帧`}</span></span>`
        : ''
    }</p></div>`,
    html: `${remarks(c, c.updates)
      .map((t) => `<p class="note">${t}</p>`)
      .join('')}
${es.length ? tabs(es, tab, '#c-' + id.toLowerCase()) : ''}
${hit.length ? (tab === 'lead' ? sorted(tab) : '<div class="gap-s"></div>') + list(hit, true) : nothing()}
${
  missing === null
    ? `<p class="sub after">${t`官方现在这一版的路线还没导出，对比时先只比按键。`}</p>`
    : missing.length
      ? `<p class="sub after">${t`这几间没有路线，只能比按键：${few(missing, 8)}。`}</p>`
      : ''
}
<h2>${t`计时和整份下载`}</h2>
<dl class="vs">${line(
      t`目前最快`,
      best,
      t`来自${the(ours ? t`收录版` : t`官方版`)}，最近更新 ${when(moment(best.date), best.by, ours ? id : '')}。<br>实机验证结果 ${checked(best.game_check)} ${why(c)}`,
      ours
        ? `<a class="btn main" href="${esc(here(best.file))}" download>${t`下载 ${id}.tas`}</a>`
        : official,
      state(id),
    )}${
      ours
        ? line(
            t`官方版`,
            o,
            `${t`最近更新 ${when(moment(o.date), o.by)}。`}${o.updated !== o.date ? t`${date(o.updated)} 又改过一次，计时没变。` : ''}`,
            official,
          )
        : ''
    }</dl>
<p class="sub">${t`都是${word(o.timing)}。`}${
      ours
        ? t`收录版是官方版（${date(best.made_on.date)} 的）加上上面做成的改动${best.needs.length ? t`，要和官方的 ${best.needs.join(t`、`)} 放在一起` : ''}。`
        : ''
    }</p>
${others(id)}
${updates(c.steps, whole, scale, o.history, t`提交里没写是谁省的，就写提交的人。`)}
${ourUpdates(c.versions, whole, scale)}`,
  }
}

/* ---------- every chapter's time ---------- */
const lookedAt = () =>
  `${t`${INDEX.maybe_outdated ? `<b>${t`可能已经过时。`}</b>` : ''}上次查官方仓库：`}${stamp(INDEX.official_checked)}`
const footer = () => t`${lookedAt()}。${zoned()}。`
function records(): Html {
  const row = (id: string) => {
    const c = INDEX.chapters[id]
    const best = c.fastest
    const ours = best.from === 'atelier'
    const say = remarks(c)
    return `<tr data-s="${state(id)}">
<th scope="row"><a class="n" href="#c-${id.toLowerCase()}">${id}</a></th>
<td class="a"><span class="n">${best.time}</span> <span class="sub r">${t`${best.frames} 帧`}</span></td>
<td class="b">${ours ? `<b>${t`收录版`}</b>` : `<span class="sub">${t`官方版`}</span>`}</td>
<td class="c${ours ? '' : ' same'}" data-l="${t`官方版`}">${ours ? `<span class="n">${c.official.time}</span>` : `<span class="sub">${t`同左`}</span>`}</td>
<td class="d" data-l="${t`最近更新`}">${when(date(best.date), best.by, ours ? id : '')}${say.length ? `<br><span class="why">${say.join('<br>')}</span>` : ''}</td>
<td class="e" data-l="${t`实机验证结果`}">${checked(best.game_check)}${why(c) ? ` <span class="why">${why(c)}</span>` : ''}</td>
<td class="f">${ours ? t`<a href="${esc(here(best.file))}" download aria-label="下载 ${id}.tas">下载</a>` : ext(c.official.url, t`官方文件`)}</td></tr>`
  }
  const groups = [...'123456789'].map((n) =>
    CHAPTERS.filter((id) => id[0] === n)
      .map(row)
      .join(''),
  )
  const byFile = CHAPTERS.filter((id) => INDEX.chapters[id].official.timing === '文件计时')
  const titles = [t`章`, t`目前最快`, t`来自`, t`官方版`, t`最近更新`, t`实机验证结果`, t`文件`]
  return {
    title: t`各章记录`,
    head: `<h1>${t`各章记录`}</h1>
<p>${t`每一章目前最快的一份。收录版是官方版加上这里收的改动。只算在真实游戏里从头跑到尾、计时对得上的，两边一样快时写官方版。`}</p>`,
    html: `<p class="${INDEX.maybe_outdated ? 'alert' : 'sub'}">${t`${lookedAt()}。有人打开网站时会顺手查，一小时最多查一次。`}</p>
<p class="ckkey">${(['pass', 'fail', 'unknown'] as const).map((k) => `<span>${checked(k)} ${CHECK[k][2]}</span>`).join('')}</p>
<table class="tt recs"><thead><tr>${titles.map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead>${groups.map((g) => `<tbody>${g}</tbody>`).join('')}</table>
<p class="sub after">${t`${byFile.join(t`、`)} 的官方文件写的是 FileTime（存档的总计时），其余写的是 ChapterTime（本章计时），两种不能互相比。1 帧是 0.017 秒。最近更新：官方版写的是计时上一次变了的日期和人，收录版写的是这份传上来的日期和人。`}</p>`,
  }
}

/* ---------- what came when ---------- */
type Batch = Updates['batches'][number]
const came = (color: State | 'out', head: string, places: string) =>
  `<section data-s="${color}"><h3>${head}</h3><ul>${places}</ul></section>`
const page = (id: string, name = id) => `<a href="#c-${id.toLowerCase()}">${name}</a>`
const times = ({ was, now }: { was: Timing; now: Timing }) =>
  (was.frames === now.frames ? [now] : [was, now]).map((t) => `${t.time}(${t.frames})`).join(' -> ')
const lost = (f: { was: Timing; now: Timing }) => f.now.frames - f.was.frames
const total = (frames: number) => `<p class="sum">${t`总 ${change(frames)}`}</p>`
const box = (at: string, left: string, right: string) =>
  `<section class="batch"><div><h2>${moment(at)}</h2>${left}</div><div class="came">${right}</div></section>`

/** Written the way optimizers write to each other: the chapter with its time before and after, then each place. */
function batch(b: Batch) {
  const lead = (e: Spot) => e.status === 'lead'
  const at = (e: Spot) => {
    const spot = e.flag ? ', ' + word(e.flag).replace('～', '~') : e.part ? ' ' + word(e.part) : ''
    // Many rooms take more than one line on a phone. It breaks between two of them, and not at the hyphen of one.
    const rooms = placeName(e.rooms, ', ', ', ').split(', ')
    const text = `[${rooms.map((r) => `<span class="r">${esc(roomName(r))}</span>`).join(', ')}${esc(spot)}]`
    return byId(e.id) ? `<a href="#${e.id}">${text}</a>` : text
  }
  const saves = (n: number) => change(-n)
  const each = (list: Spot[], text: (e: Spot) => string) => list.map((e) => `<li>${text(e)}</li>`).join('')

  const done = b.add.filter((e) => !lead(e))
  const [found, again] = [b.add, b.change].map((list) => (list as Spot[]).filter(lead))
  const [better, same] = [true, false].map((is) =>
    b.change.filter((e) => !lead(e) && (e.was !== e.frames) === is),
  )
  /** Who found it, when that is not who uploaded it. */
  const who = (e: Spot) => {
    const by = e.by.join(', ')
    const more = e.apart ? t` (官方已有)` : e.status === 'unverified' ? t` (待实机)` : ''
    return `${more}${by === b.by ? '' : ` <small>${credit(e, e.by, ', ')}</small>`}`
  }
  /** A -0f is told room by room: where it is earlier, and where it waits for that. */
  const apart = (e: Spot): Spot[] =>
    e.by_room?.map((x) => ({ ...e, rooms: [x.room], part: undefined, frames: x.frames })) ?? [e]
  const spots: Spot[] = [...b.add, ...b.change, ...b.gone]
  /** The chapters, and behind them the files of other kinds that have something of their own. */
  const all = [...new Set([...CHAPTERS, ...[...spots, ...b.files].map((e) => e.chapter)])]
  const news = all.map((c) => {
    const of = <T extends { chapter: string }>(list: T[]) => list.filter((e) => e.chapter === c)
    const places = [
      each(of(done).flatMap(apart), (e) => `${saves(e.frames)} ${at(e)}${e.frames < 0 ? '' : who(e)}`),
      each(of(better), (e) => t`${saves(e.frames)} ${at(e)} (原来 -${(e as (typeof better)[0]).was}f)`),
      each(of(b.gone), (e) => t`去掉 ${at(e)} (-${e.frames}f)`),
      of(same).length ? `<li>${t`化简按键, 帧数不变: ${of(same).map(at).join(' ')}`}</li>` : '',
    ].join('')
    const [f] = of(b.files)
    // One a visitor sent in has the colour it has in its chapter by now.
    if (!f) return places && came(b.sent ? TONE[of(done)[0].status] : 'out', page(c, short(c)), places)
    return came('fast', `${change(lost(f))} ${page(c, short(c))} ${times(f)}`, places)
  })
  const open = all
    .map((c) => {
      const text = (e: Spot) =>
        `${b.sent ? t`线索 ` : ''}${e.frames ? t`可能省 ${e.frames}f ` : ''}${at(e)}${again.includes(e) ? t` (改过)` : ''}${who(e)}`
      const mine = [...found, ...again].filter((e) => e.chapter === c)
      return mine.length ? came('lead', page(c, short(c)), each(mine, text)) : ''
    })
    .join('')
  const count = [found.length && t`新增 ${found.length} 条`, again.length && t`改 ${again.length} 条`]
  // All the times on the right, whatever kind of file they are of. One a visitor sent in changes no time before it
  // goes into our file, so there is nothing to add up. Neither does a batch that brought nothing but leads.
  const counts = b.files.length || (!b.sent && !spots.every(lead))
  const sum = counts ? total(b.files.reduce((n, f) => n + lost(f), 0)) : ''
  const told =
    b.sent || !open
      ? open
      : `<details><summary>${t`线索${count.filter(Boolean).join(', ')}`}</summary>${open}</details>`
  const sent = b.sent && byId(spots[0].id)
  const uploader = sent ? sender(sent) : named(b.by, b.sent ? undefined : behind(b.by))
  return box(b.at, `${sum}<p>${t`上传者 ${uploader}`}</p>`, news.join('') + told)
}
/** What the official version did itself is green, like a chapter where it is the fastest. */
function official(b: Updates['official'][number]) {
  // Files that play others get their new times from a program, and what they gained was told already.
  const own = b.files.filter((f) => b.by || CHAPTERS.includes(f.id))
  const after = b.files.filter((f) => !own.includes(f))
  const rows = own.map((f) => {
    const places = f.rooms.map((r) => `<li>[${esc(roomName(r))}]</li>`)
    const more = places.length > 12 ? `<li>${t`等 ${places.length} 间`}</li>` : ''
    return came(
      'none',
      `${change(lost(f))} ${page(f.id, f.name)} ${times(f)}`,
      places.slice(0, 12).join('') + more,
    )
  })
  if (after.length) {
    const each = after.map((f) => `<li>${change(lost(f))} ${page(f.id, f.name)}</li>`)
    rows.push(came('none', t`跟着更新 ${after.length} 份`, each.join('')))
  }
  const by = b.by ? t` 作者 ${esc(b.by.replaceAll('、', ', '))}` : ''
  const sum = own.length === 1 ? total(lost(own[0])) : ''
  return box(b.at, `${sum}<p>${ext(b.url, t`官方更新`)}${by}</p>`, rows.join(''))
}
/** The game itself: grey, nothing got faster by it. What is only about this site is just a line. */
function byHand(n: Updates['notices'][number]) {
  const lines = n.say.map((s, i) => `<li>${bare(s, n.say_en[i])}</li>`).join('')
  if (n.kind === 'words') return box(n.at, '', `<ul>${lines}</ul>`)
  const rooms = (n.rooms ?? []).map((r) => {
    const files = r.files.map((id) => page(id, short(id))).join(', ')
    const whose = r.ours ? t`只影响收录版的 ${files}` : t`影响 ${files}`
    const head = `${page(r.chapter, short(r.chapter))} [${esc(r.room)}]`
    return came('out', head, `<li>${bare(r.say, r.say_en)}</li><li>${whose}</li>`)
  })
  const kind = n.kind === 'game' ? t`游戏更新` : t`TAS 失效`
  return box(
    n.at,
    `<p>${n.url ? ext(n.url, kind) : kind}</p>`,
    came('out', esc(n.version!), lines) + rooms.join(''),
  )
}
async function news(): Promise<Html> {
  // An answer that was kept from before there were notices has none.
  const { batches, official: theirs, notices: received } = await get<Updates>('updates.json' + rev())
  const notices = Array.isArray(received) ? received : []
  const all = [
    ...batches.map((b) => [b.at, batch(b)]),
    ...theirs.map((b) => [b.at, official(b)]),
    ...notices.map((n) => [n.at, byHand(n)]),
  ]
  return {
    title: t`更新记录`,
    head: `<h1>${t`更新记录`}</h1><p>${t`每一批的时间和内容。绿色是官方更新。${zoned().replace('，', ' ')}。`}</p>`,
    html:
      all
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([, html]) => html)
        .join('') || empty(t`还没有记录`, t`下一批传上来以后，这里会写。`),
  }
}

/* ---------- the page for AIs ---------- */
function forAI(): Html {
  const api = location.origin + '/api/next/'
  const url = (path: string) => `<a href="/api/next/${path}">${api}${path}</a>`
  // Any finished change will do as the example.
  const e = all().find((x) => x.status === 'verified') ?? all()[0]
  const rows = [
    [t`全部优化点，各章目前最快的一份`, url('index.json')],
    [
      t`一处的全部内容：怎么省的、换哪几行、新旧按键、能不能单独用、要和谁一起、差多少、试过什么`,
      url(`${e.id}.json`),
    ],
    [t`一章：官方版每次变快、整份 .tas 的下载网址`, url(`chapters/${e.chapter.toLowerCase()}.json`)],
    [t`每一批是什么时候传上来的，带来了什么，这段时间官方更新了什么`, url('updates.json')],
    [t`官方仓库里各种类的稿子：无冲、收集、金草莓、整局，各要多久`, url('official.json')],
    [t`旧版网站的四千多份局部改法，只读`, url('archive/index.json')],
  ]
  const sending = `<h2>${t`让 AI 交`}</h2>
<p>${t`AI 也能交，算在你名下，一样要模拟器放通过，或者管理员看过。先<a href="#tokens">建一个令牌</a>给它。令牌只显示一次，别放到公开的地方。`}</p>
<pre class="code">${esc(`POST ${api}submissions
${t`Authorization: Bearer <令牌>`}
Content-Type: application/json

${t`{"kind": "tas", "text": "整份 .tas", "how": "怎么省的，中文一句话", "how_en": "the same in English", "by": "归属，比如 某某 with 某模型"}`}

${t`{"kind": "lead", "chapter": "${e.chapter}", "rooms": ["${e.rooms[0]}"], "how": "怎么省的", "how_en": "…", "by": "归属", "gap": "还差多少", "gap_en": "…", "frames": 1, "tried": ["试过什么"], "tried_en": ["…"], "text": "整份 .tas，可以不附"}`}`)}</pre>
<p class="after">${t`<code>how</code>、<code>gap</code>、<code>tried</code> 写中文，后面加 <code>_en</code> 的写英文，两种都要，少一种不收。<code>tried</code> 一行对一行。`}</p>
<p>${t`不收的时候，回答里的 <code>error.details.say</code> 写着为什么。交过的用同一个令牌取 <code>submissions.json</code>，一条的全部内容在 <code>submissions/编号.json</code>，模拟器放得怎样写在 <code>simulated</code> 里。${INDEX.at_once ? t`交上来当场就放，一般几秒。要等结果，交完再 POST 一次 <code>submissions/编号/judge</code>，放完它才答。` : ''}退回来的改好以后，用 PUT 交到 <code>submissions/编号</code>，带上看到的 <code>rev</code>。`}</p>`
  return {
    title: t`给 AI`,
    head: `<h1>${t`给 AI`}</h1><p>${t`页面上看得到的，都有一份同样内容的 JSON。不用登录，直接取。里面的时间都是 UTC。`}</p>`,
    html: `<table class="tt stack"><thead><tr><th scope="col">${t`要什么`}</th><th scope="col">${t`网址`}</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>
<p class="after">${t`写给它的完整说明在 <a href="/join.zh.txt">join.zh.txt</a>，每个网址收什么、答什么在 <a href="/openapi.json">openapi.json</a>。`}</p>
<h2>${t`给 AI 的一句话`}</h2><p>${t`可以直接把这句发给它：`}</p>
<pre class="code" id="prompt">${t`打开 ${api}index.json，找出 ${e.chapter} 里 status 是 verified、official.state 是 unchanged 的条目，再逐个打开它们的 json 网址，按 changes 把 ${e.chapter}.tas 改好。`}</pre>
<p class="after"><button data-copytext="#prompt">${t`复制这句`}</button> <span class="sub" role="status" id="did"></span></p>
${INDEX.desk === 'open' ? sending : ''}`,
  }
}

/* ---------- addresses ---------- */
let address = ''
let lastList = ''
let parent = '#home'
let kind = ''
/** The address a click leads to: a page opened by a click starts at its top, back and forward do not. */
let clicked: string | null = null
let turn = 0
const scrolled: Record<string, number> = {}
const focused: Record<string, string> = {}
const whole = new Set<string>()
/** The list a place was opened from. Another chapter's list does not hold it: then its own chapter. */
function back(e: Head) {
  const own = '#c-' + e.chapter.toLowerCase()
  const other = lastList.startsWith('#c-') && !(lastList + '-').startsWith(own + '-')
  return lastList && !other ? lastList : own
}
function backTo(e: Head) {
  const to = back(e)
  if (to.startsWith('#c-'))
    return t`返回 ` + (baseline(to.slice(3))?.short ?? to.slice(3).split('-')[0].toUpperCase())
  return to.startsWith('#all') || lastList.startsWith('#u-') ? t`返回列表` : t`全部章节`
}
/** Another pair of versions was picked on the page of a place: the address says which. */
const pick = (to: string) => {
  address = to
  history.replaceState(history.state, '', to)
}
type Where = { page: string; nav?: string; make: () => Html | Promise<Html> }
function where(): Where {
  const h = opened().slice(1)
  const tab = (s?: string) => (s ?? 'all') as Tab
  if (unsaved) return { page: 'door', nav: '', make: unsaved }
  if (INDEX.desk) {
    const m = /^login(?:-([a-z_]+))?(?:-to-([\p{L}\p{N}_/-]+))?$/u.exec(h)
    if (m) return { page: 'door', nav: '', make: () => login(m[1], m[2]) }
    if (h === 'register') return { page: 'door', nav: '', make: register }
    if (h === 'recover') return { page: 'door', nav: '', make: recover }
    if (h === 'me') return { page: 'me', nav: '', make: account }
    if (h === 'me-password' || h === 'me-join')
      return { page: 'me', nav: '', make: () => second(h === 'me-join') }
    if (h === 'tokens') return { page: 'me', nav: '', make: tokens }
    if (h === 'admin') return { page: 'admin', nav: '', make: admin }
  }
  // The one of its kind had a page of its own for an hour.
  if (h === 'home' || h === 'main' || h === 'dashless') return { page: 'home', make: home }
  if (h === 'records') return { page: 'records', make: records }
  if (h === 'updates') return { page: 'updates', make: news }
  if (h === 'ai') return { page: 'ai', make: forAI }
  if (h === 'submit' || h === 'submit-lead') return { page: 'submit', make: () => submit(h !== 'submit') }
  const old = /^archive(?:-(.+))?$/.exec(h)
  if (old) return { page: 'archive', make: () => archive(old[1]) }
  const about = INDEX.desk && (h === 'mine' ? [] : /^u-([\p{L}\p{N}_-]+)(?:\/(real|wait|lead))?$/u.exec(h))
  if (about)
    return { page: 'person', nav: '', make: () => person(about[1], tab(about[2]), { isIn, tabs, list }) }
  const sent = INDEX.desk && /^(?:(review)|(mine|edit|review)-(\d[a-z0-9-]*))$/.exec(h)
  if (sent) return { page: 'submit', make: () => desk(sent[1] ?? sent[2], sent[3]) }
  let m = /^all(?:-(real|wait|lead))?$/.exec(h)
  if (m) return { page: 'all', nav: 'home', make: () => everything(tab(m![1])) }
  m = /^c-(\d[abc]?)(?:-(real|wait|lead))?$/.exec(h)
  const id = m?.[1].toUpperCase()
  if (id && CHAPTERS.includes(id))
    return { page: 'chapter', nav: 'home', make: () => chapter(id, tab(m![2]), whole.has('#' + h)) }
  if (isKind(h)) return { page: 'kind', nav: 'home', make: () => ofKind(h) }
  const b = baseline(/^c-([a-z0-9-]+)$/.exec(h)?.[1] ?? '')
  if (b && b.kind !== 'side')
    return { page: 'file', nav: 'home', make: () => file(b, whole.has('#' + h), list, parts) }
  const [entry, pair = ''] = h.split('-vs-')
  const e = byId(entry)
  if (e) {
    const [ways, at] = pair.split('-at-')
    const [a, b] = ways.split('-')
    return {
      page: 'entry',
      nav: 'home',
      make: () =>
        place(e.id, `<p class="crumb"><a href="${back(e)}">‹ ${backTo(e)}</a></p>`, { a, b, at, pick }),
    }
  }
  return {
    page: 'lost',
    nav: '',
    make: () => ({
      title: t`没有这一页`,
      head: `<h1 tabindex="-1">${t`没有这一页`}</h1><p>${t`网址可能抄漏了，或者这一条已经撤掉。`}</p>`,
      html: `<p><a class="btn" href="#home">${t`回首页`}</a></p>`,
    }),
  }
}
async function show(keep = false) {
  const h = opened()
  const now = INDEX.moved?.[h.slice(1).split('-vs-')[0]]
  if (now) {
    // A better one took its place.
    if (clicked === h) clicked = '#' + now
    return location.replace('#' + now)
  }
  const isNew = clicked === h || (!!clicked && !address)
  const was = address
  const mine = ++turn
  main.setAttribute('aria-busy', 'true')
  const from = document.activeElement?.getAttribute('href')
  clicked = null
  address = h
  clear()
  const { page, nav, make } = where()
  if (page !== 'home') moved = ''
  if (page === 'chapter' && kind !== 'chapter' && kind !== 'entry')
    parent = kind === 'records' ? '#records' : '#home'
  if (page === 'home' || page === 'all' || page === 'chapter' || page === 'person') lastList = h
  passing(h)
  const slow = setTimeout(() => {
    if (mine === turn && !keep)
      main.innerHTML = paint('', `<p class="wait" role="status">${t`正在取数据…`}</p>`)
  }, 150)
  let q: Html
  try {
    q = await make()
  } catch {
    q = {
      title: t`没取到`,
      head: `<h1 tabindex="-1">${t`数据没取到`}</h1><p>${t`检查一下网络，再点重试。`}</p>`,
      html: `<p><button class="main" data-act="retry">${t`重试`}</button> <a class="btn" href="#home">${t`回首页`}</a></p>`,
    }
  }
  clearTimeout(slow)
  if (mine !== turn) return
  const y = scrollY
  main.dataset.page = page
  main.innerHTML = paint(q.head, q.html)
  main.setAttribute('aria-busy', 'false')
  document.title = t`${q.title}，CelesteTAS Atelier`
  for (const a of document.querySelectorAll('nav a'))
    if (a.getAttribute('href') === '#' + (nav ?? page)) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  $('#checked').innerHTML = footer()
  void header(false)
  q.after?.()
  const again = isNew && page === kind && from
  const filter = again && main.querySelector<HTMLElement>(`.tabs a[href="${CSS.escape(from)}"]`)
  kind = page
  if (keep) scrollTo(0, y)
  else if (filter)
    filter.focus({ preventScroll: true }) // another filter: stay where you are
  else if (isNew || !(h in scrolled)) {
    scrollTo(0, 0)
    if (was) (main.querySelector('h1') ?? main).focus({ preventScroll: true })
  } else {
    scrollTo(0, scrolled[h])
    const a = focused[h] && main.querySelector<HTMLElement>(`a[href="${CSS.escape(focused[h])}"]`)
    if (a) a.focus({ preventScroll: true })
  }
  if (landed && document.activeElement === document.body)
    (main.querySelector<HTMLElement>('h1[tabindex]') ?? main).focus({ preventScroll: true })
  landed = false
  scrolled[h] ??= 0
}
/** Somebody has just signed in or out. The page they come to is read out from its heading. */
let landed = false
wire((to) => {
  landed = true
  if (to && to !== address) return location.replace(to)
  clicked = address
  void show()
})
addEventListener('scroll', () => address && (scrolled[address] = scrollY), { passive: true })
addEventListener('hashchange', () => {
  if (INDEX && opened() !== address) void show()
})
document.addEventListener('click', async (e) => {
  const target = e.target as Element
  const a = target.closest('a[href^="#"]')
  const b = target.closest('button')
  if (a) {
    const h = a.getAttribute('href')!
    if (h === '#main') {
      e.preventDefault()
      main.focus()
    } else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
      focused[address] = h
      clicked = h
      if (h !== address) return
      e.preventDefault()
      void show()
    }
    return
  }
  if (!b) return
  const { copy: text, copytext, act } = b.dataset
  if (text) {
    const ok = await copy(text)
    did(
      ok
        ? t`已复制 ${text.trim().split('\n').length} 行，去粘贴就行。`
        : t`浏览器没让复制，可以在下面手动选。`,
    )
    if (!ok) return
    const label = b.textContent
    b.textContent = t`已复制`
    setTimeout(() => b.isConnected && (b.textContent = label), 1600)
  } else if (copytext) {
    const ok = await copy($(copytext).textContent!)
    did(ok ? t`已复制` : t`浏览器没让复制，请手动选。`)
  } else if (act === 'more') {
    whole.add(address)
    void show(true)
  } else if (act === 'retry') void start()
})

const index = (at = '') => get<Index>('index.json?quick=1' + at)
/** Shows what is here at once, then has the site look at the official repository if that is due. */
async function start() {
  try {
    setIndex(await index())
  } catch {
    main.innerHTML = paint(
      `<h1 tabindex="-1">${t`列表没取到`}</h1><p>${t`检查一下网络，再点重试。`}</p>`,
      `<p><button class="main" data-act="retry">${t`重试`}</button></p>`,
    )
    return
  }
  history.scrollRestoration = 'manual'
  address = ''
  void header()
  await show()
  if (Date.now() - Date.parse(INDEX.official_checked) < HOUR) return
  const answer = await look().catch(() => null)
  if (!answer) return
  if (answer.rev !== INDEX.rev) {
    setIndex(await index('&rev=' + answer.rev))
    // Not under a file that is being compared, or a form that is being filled in.
    if (!main.querySelector('input, textarea')) await show(true)
  } else INDEX.official_checked = answer.checked
  INDEX.maybe_outdated = Date.now() - Date.parse(INDEX.official_checked) > 24 * HOUR
  $('#checked').innerHTML = footer()
}
notice()
void start()
