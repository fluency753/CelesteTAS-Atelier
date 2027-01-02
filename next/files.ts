// The official files of every other kind than the 25 chapters: a page for each kind, where they are called
// what the official repository calls them, and a page for each file, which says it in Chinese as well.
import {
  get,
  type FileHead,
  type FileList,
  type FilePage,
  type FileStep,
  type Head,
  type OurStep,
  type Share,
} from './api.js'
import { BASELINES, CATEGORIES, baseline, type Baseline, type Category } from './baselines.js'
import {
  REPOSITORY,
  SAY,
  besides,
  byId,
  change,
  colourOf,
  date,
  empty,
  esc,
  ext,
  here,
  key,
  minute,
  moment,
  named,
  onPage,
  rev,
  placeList,
  signed,
  tile,
  titled,
  zoned,
  type Html,
  fullName,
} from './parts.js'
import { minus } from './core.js'
import { t, word } from './words.js'

/** Those with a page. */
const TABS: Category[] = ['side', 'collect', 'golden', 'full']
/** These few stand on the first page: the first one next to its chapter, the others under all of them. */
const BESIDE: Category = 'nmg'
const UNDER: Category[] = ['dashless', 'other']
const onFirst = (kind: Category) => ['side', BESIDE, ...UNDER].includes(kind)
const address = (kind: Category) => '#' + (onFirst(kind) ? 'home' : kind)
export const isKind = (h: string): h is Category => TABS.slice(1).includes(h as Category)
export const kinds = (now: Category) =>
  `<ul class="tabs" aria-label="${t`按种类看`}">${TABS.map((k) => {
    const at = k === now ? ' aria-current="true"' : ''
    return `<li><a href="${address(k)}"${at}>${word(CATEGORIES[k].title)}</a></li>`
  }).join('')}</ul>`

/** Lists have the short name. What it means comes up under the mouse. */
function to(id: string) {
  const b = baseline(id)!
  const name = fullName(b)
  return `href="#c-${id.toLowerCase()}"${name === b.short ? '' : ` title="${name}"`}`
}
export const link = (id: string) => `<a class="n" ${to(id)}>${baseline(id)!.short}</a>`
/** The other files of the same chapter. */
export function others(id: string) {
  const { of, kind } = baseline(id)!
  const list = BASELINES.filter((b) => of && b.of === of && b.id !== id)
  if (!list.length) return ''
  const which = kind === 'side' ? t`这一章` : of + ' '
  return `<p class="others">${t`${which}还有 ${list.map((b) => link(b.id)).join(' ')}`}</p>`
}
/** Who made it faster, and for a whole run in which of its files. */
const who = ({ by, through }: { by: string; through?: string[] }) =>
  signed(by) + (through ? t` 的 ${through.map((id) => esc(baseline(id)!.short)).join(t`、`)}` : '')

type Step = { frames: number; change: number }
/** The newest ones, first of all the last. */
const newest = <T extends Step>(steps: T[], whole: boolean) => steps.slice(whole ? 0 : -24).reverse()
/** Both lists of a page have one scale: they begin at the same frame, and a frame is as long in one as in the other. */
export const scaled = (whole: boolean, ...lists: Step[][]) =>
  ruler(lists.flatMap((l) => newest(l, whole)).flatMap((s) => [s.frames, s.frames - s.change]))
type Scale = ReturnType<typeof ruler>
function bar(s: Step, scale: Scale) {
  const saved = Math.max(0, -s.change)
  return `<i class="bar"><i style="width:${scale.at(s.frames)}"></i>${saved ? `<i style="width:${scale.at(scale.from + saved)}"></i>` : ''}</i>`
}

/** Every time the timing of a file changed, the newest first. */
export function updates(steps: FileStep[], whole: boolean, scale: Scale, history: string, note: string) {
  if (!steps.length) return `<p class="after">${ext(history, t`在官方仓库看每次改动`)}</p>`
  const shown = newest(steps, whole)
  const early = steps[0].date > '2019' ? t`文件里从 ${date(steps[0].date)} 起才写计时，更早的看不出。` : ''
  return `<h2>${t`官方TAS更新记录`}</h2>
<p class="sub">${t`只列计时变了的更新，最新的在上。条越长越慢，${scale.from ? t`从 ${scale.from} 帧画起` : t`从 0 画起`}，绿的一截是那次省掉的。${note}${early}`}</p>
<ol class="stairs">${shown
    .map(
      (s) =>
        `<li>${date(s.date)}<span>${who(s)}</span>${s.change ? change(s.change) : '<span></span>'}<span class="n">${s.frames}</span>${bar(s, scale)}</li>`,
    )
    .join('')}</ol>
${steps.length > shown.length ? `<p class="after"><button data-act="more">${t`显示全部 ${steps.length} 次`}</button></p>` : ''}
<p class="sub after">${ext(history, t`在官方仓库看每次改动`)}</p>`
}
/** What is new in one of our files, against the one before. */
function news(s: OurStep, first: boolean) {
  const at = (e: OurStep['places'][number]) => {
    const text = placeList(e.rooms) + (e.part ? ' ' + esc(word(e.part)) : '')
    return byId(e.id) ? `<a href="#${e.id}">${text}</a>` : text
  }
  const all = (es: OurStep['places']) => es.map(at).join(t`，`)
  const faster = s.places.filter((e) => e.frames > (e.was ?? 0))
  const level = s.places.filter((e) => e.by_room && e.was === undefined)
  const less = s.places.filter((e) => e.frames < (e.was ?? 0))
  const same = s.places.filter((e) => e.was === e.frames)
  const [labels, keys] = [true, undefined].map((is) => same.filter((e) => e.label === is))
  const { onto } = s
  return [
    s.early ? t`网站上线以前做成的` : '',
    first ? t`第一版，和当时的官方版比` : '',
    faster
      .map((e) => `${at(e)} -${e.frames}f${e.was === undefined ? '' : t`（原来 -${e.was}f）`}`)
      .join(t`，`),
    level
      .flatMap((e) => e.by_room!.map((x) => `${at({ ...e, rooms: [x.room] })} ${minus(x.frames)}`))
      .join(t`，`),
    less.length
      ? `${t`官方追上了一部分：`}${less.map((e) => t`${at(e)} 现在 -${e.frames}f（原来 -${e.was}f）`).join(t`，`)}`
      : '',
    s.change || first ? '' : t`计时没变`,
    onto
      ? t`挪到官方 ${ext(onto.url, minute(onto.date))} 的新版上${onto.by ? t`（${signed(onto.by)}）` : ''}`
      : '',
    keys.length ? `${t`化简：`}${all(keys)}` : '',
    labels.length ? `${t`只挪了房间标签，按键没变：`}${all(labels)}` : '',
  ]
    .filter(Boolean)
    .join(t`。`)
}
/** Every file that was ever ours, the newest first, also those that are not faster than the one before. */
export function ourUpdates(steps: OurStep[] = [], whole: boolean, scale: Scale) {
  if (!steps.length) return ''
  const shown = newest(steps, whole)
  const row = (s: OurStep) =>
    `<li>${minute(s.date)}<span>${s.by
      .split('、')
      .map((name) => `<b>${named(name, s.people?.[name])}</b>`)
      .join(
        `<i class="vh">${t`、`}</i>`,
      )}</span>${s.change ? change(s.change) : '<span></span>'}<span class="n">${s.frames}</span>${bar(s, scale)}
<p>${t`${news(s, s === steps[0])}。这一版 ${s.time}，<a href="${esc(here(s.file))}" download aria-label="下载 ${minute(s.date).replace(/<[^>]+>/g, '')} 的这一版">下载</a>`}</p></li>`
  return `<h2>${t`收录版更新记录`}</h2>
<p class="sub">${t`一共 ${steps.length} 版，计时没变的也列，最新的在上。条和上面官方的用同一把尺，${scale.from ? t`从 ${scale.from} 帧画起` : t`从 0 画起`}，绿的一截是那次省掉的。${zoned()}。`}</p>
<ol class="stairs ours">${shown.map(row).join('')}</ol>
${steps.length > shown.length ? `<p class="after"><button data-act="more">${t`显示全部 ${steps.length} 版`}</button></p>` : ''}`
}
/** For bars that do not start at zero, because then all of them would look the same. The shortest one still
 *  takes more than half of the room, so that nothing looks like more than it is. */
function ruler(all: number[]) {
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const range = Math.max(1, hi - lo)
  const round = 10 ** Math.floor(Math.log10(range))
  const from = Math.max(0, Math.floor((lo - 1.5 * range) / round) * round)
  return { from, at: (frames: number) => ((100 * (frames - from)) / (hi - from)).toFixed(2) + '%' }
}

/** A tile like those of the chapters. Times are on the page of each. */
function one({ id, name, trip, ours }: FileHead) {
  const { state, faster_by, done, places = done.length, apart, waiting, stuck, leads } = ours!
  return tile({
    ...{ name: name + (trip ? ` <small>${trip}</small>` : ''), to: to(id) },
    ...{ state: colourOf(state), ahead: faster_by },
    ...{ done: places + apart.length, waiting: waiting.length, leads: stuck.length + leads.length },
  })
}
let last: FileHead[] = []
/** Until the list has come, a tile says no more than what it is called. A long name may take two lines. */
const tiles = (k: Category, of?: string) =>
  BASELINES.filter((b) => b.kind === k && (!of || b.of === of))
    .map(({ id, short }) => {
      const name = short.replace(/([a-z])([A-Z])/, '$1<wbr>$2')
      const f = last.find((x) => x.id === id)
      if (f) return one({ ...f, name })
      if (last.length) return ''
      return `<a class="ch" data-s="out" ${to(id)}><span class="nm"><span class="n">${name}</span></span><span>&nbsp;</span></a>`
    })
    .join('')
const under = () =>
  UNDER.map((k) => {
    const [title, about] = [CATEGORIES[k].title, CATEGORIES[k].about].map(word)
    const all = tiles(k)
    return all && `<li class="side"><span title="${about}">${title}</span></li><li>${all}</li>`
  }).join('')
/** What stands next to a chapter, in the same line. */
export const beside = (chapter: string) => {
  const all = tiles(BESIDE, chapter)
  return all && `<span class="beside" data-of="${chapter}">${all}</span>`
}
/** What stands under the chapters on the first page, each kind with its name over it. */
export const rest = () => `<ol class="chs under">${under()}</ol>`
/** Nobody waits for the list: the chapters are there without it. */
export async function fill() {
  const before = under() + tiles(BESIDE)
  last = (await get<FileList>('official.json' + rev()).catch(() => ({ files: last }))).files
  if (under() + tiles(BESIDE) === before) return
  const at = document.querySelector('.under')
  if (at) at.innerHTML = under()
  for (const e of document.querySelectorAll<HTMLElement>('.beside')) e.innerHTML = tiles(BESIDE, e.dataset.of)
}

/** All of one kind. */
export async function kind(k: Category): Promise<Html> {
  const { files } = await get<FileList>('official.json' + rev())
  const mine = files.filter((f) => f.kind === k)
  const counted = mine.some((f) => f.ours!.places !== undefined)
  /** A chapter begins on a line of its own, a little apart from the one before. */
  const chapters = [...new Set(mine.map((f) => f.chapter?.[0]))]
  const tiles = chapters.map((n) => {
    const group = mine.filter((f) => f.chapter?.[0] === n)
    return `<li>${group.map(one).join('')}</li>`
  })
  return {
    title: word(CATEGORIES[k].title),
    head: `<h1 tabindex="-1">${word(CATEGORIES[k].title)}</h1><p>${counted ? t`${word(CATEGORIES[k].about)}“做成”数的是这一份里省了帧的地方，别的是单章里找到、这里也用得上的，` : t`${word(CATEGORIES[k].about)}下面数的是单章里找到、这里也用得上的，`}<span class="n">${t`-几f`}</span> ${t`是整份在真实游戏里跑出来的。`}</p>`,
    html: `${kinds(k)}
${key({ ...SAY, fast: t`比官方版快` })}
${mine.length ? `<ol class="chs files${k === 'full' ? ' long' : ''}">${tiles.join('')}</ol>` : empty(t`还没有数据`, t`过一阵再来。`)}
${mine.some((f) => f.trip) ? `<p class="sub after">${t`1/3 是三趟里的第一趟，几趟合起来才拿得全。`}</p>` : ''}
${k === 'collect' && mine.some((f) => baseline(f.id)?.path.startsWith('202/')) ? `<p class="sub after">${t`名字最后带 G 的，是“202 草莓”那一局用的收集。`}</p>` : ''}`,
  }
}

/** One file. `parts`: the same list, with what each saves in this file. */
export async function file(
  b: Baseline,
  whole: boolean,
  list: (es: Head[]) => string,
  parts: (all: Share[], of: string) => string,
): Promise<Html> {
  const every = () => get<FileList>('official.json' + rev())
  const [f, { files }] = await Promise.all([
    get<FilePage>(`official/${b.id.toLowerCase()}.json${rev()}`),
    b.kind === 'full' ? every() : { files: [] },
  ])
  const names = (ids: string[]) => ids.map(link).join(t`、`)
  const name = fullName(b)
  const timing =
    f.timing === '文件计时' ? t`FileTime，存档的总计时` : f.timing ? t`ChapterTime，本章计时` : ''
  const about = [
    timing ? t`计时是官方文件里写的 ${timing}。` : t`官方文件里没写计时。`,
    f.ours!.official
      ? t`<b>文件里写的计时旧了：</b>官方后来改快了，没有重写，还是 ${f.time}（${f.frames} 帧）。上面的官方版是在真实游戏里放出来的，快几帧照它算。`
      : '',
    b.trip ? t`要跑 ${b.trip[2]} 趟才拿得全，这是第 ${b.trip[0]} 趟，单看它的计时说明不了快慢。` : '',
    f.reads.length ? t`里面有几段直接用 ${names(f.reads)} 的按键，那边快了，这一份多半跟着快。` : '',
    t`最近一次改动 ${moment(f.updated)}。`,
  ]
  const part = ({ id, from, to }: NonNullable<FilePage['parts']>[number]) => {
    const stretch = [from && t`从 ${esc(from)} 起`, to && t`到 ${esc(to)} 为止`].filter(Boolean).join(t`，`)
    const time = files.find((x) => x.id === id)?.time
    return `<li>${link(id)}<span>${stretch || time || t`官方没写计时`}</span></li>`
  }
  const { state, faster_by, run, official = f, done, apart, waiting, stuck, leads } = f.ours!
  const scale = scaled(whole, f.steps, f.versions ?? [])
  /** Those of one sort, group by group, the newest first in each. All of them stand open, however many there are. */
  const found = (title: string, unit: string, groups: string[][], about = '') => {
    const es = groups.flatMap((ids) => ids.flatMap((id) => byId(id) ?? []).sort(onPage))
    if (!es.length) return ''
    return `<h2>${title} ${es.length} ${unit}</h2>${about && `<p class="sub">${about}</p>`}${list(es)}`
  }
  const { shares } = f
  /** The newest ones first, and behind them what has no page. */
  const inOrder = (all: Share[]) => {
    const own = (x: Share) => byId(x.id ?? '')
    const ours = all.filter(own).sort((x, y) => onPage(own(x)!, own(y)!))
    return [...ours, ...all.filter((x) => !own(x))]
  }
  const within = (x: Share) => byId(x.within ?? '')?.id
  const some = inOrder((shares ?? []).filter((x) => x.frames))
  const none = inOrder((shares ?? []).filter((x) => !x.frames))
  const idle = none.filter((x) => !within(x))
  /** Those that count with another one, under what that one saves here. */
  const counted = [...new Set(none.flatMap((x) => within(x) ?? []))].map((id) => {
    const its = none.filter((x) => within(x) === id)
    const frames = some.find((x) => x.id === id)?.frames ?? 0
    return `<h2>${t`用上了，已经算在 ${titled(id)} 那 ${frames} 帧里的 ${its.length} 处`}</h2>${parts(its, b.short)}`
  })
  const made = !shares
    ? found(t`做成`, t`处`, [done])
    : [
        some.length && `<h2>${t`做成`} ${some.length} ${t`处`}</h2>${parts(some, b.short)}`,
        ...counted,
        idle.length && `<h2>${t`用上了，在这份里不省帧的 ${idle.length} 处`}</h2>${parts(idle, b.short)}`,
      ]
        .filter(Boolean)
        .join('')
  /** Where the frames come from: this file, others of these kinds that it plays, or the chapters. */
  const from = (shares ? some.flatMap((x) => x.id ?? []) : done).map((id) => byId(id)?.chapter ?? b.id)
  // Before it had an address of its own, all that is known of such a change is that some file got faster.
  if (run && !shares && !from.length) {
    const others = (files.length ? files : (await every()).files).filter((x) => x.ours?.run)
    const plays = [...f.reads, ...(f.parts ?? []).map((x) => x.id)]
    from.push(...plays.filter((id) => others.some((x) => x.id === id)))
    if (!from.length) from.push(b.id)
  }
  const went = run && t`${date(run.date)} 在真实游戏里从头跑到尾，快 ${faster_by} 帧。`
  const theirs = [...new Set(from)].filter((id) => id !== b.id && baseline(id)!.kind !== 'side')
  const whose = [
    from.some((id) => baseline(id)!.kind === 'side') ? t`单章里` : '',
    theirs.length ? t`${names(theirs)} 里` : '',
    from.includes(b.id) ? t`这一份自己` : '',
  ].filter(Boolean)
  const only = whose.length === 1 && from.includes(b.id)
  const { file: own, zip } = f
  const rest = `${zip || (own && only) ? '' : t`换好的稿子还没放上来，`}${shares ? t`下面写的是每一处在这份里省几帧，加起来就是 ${faster_by} 帧。` : done.length ? t`下面每一处都能点进去看。` : ''}`
  const swapped =
    whose.length &&
    t`${only ? t`这一份自己有改动` : t`把${theirs.length && whose.length === 1 ? ' ' : ''}${whose.join(t`、§都有`)}做成的改动换进去`}，`
  const passed = went && `${swapped || ''}${went}${rest.replace(/，$/, '。')}`
  const beside = own ? besides(b.path, own.needs) : ''
  const button = (url: string, text: string, about: string) =>
    `<p class="after"><a class="btn main" href="${esc(here(url))}" download>${text}</a></p>${about && `<p class="sub">${about}</p>`}`
  /** All that was played, or the one file with what is new in it. */
  const download = zip
    ? button(
        zip.url,
        t`下载换好的 ${zip.files} 份（${Math.ceil(zip.bytes / 1024)} KB）`,
        t`只有和官方不一样的，盖到官方仓库 ${ext(`${REPOSITORY}/tree/${zip.commit}`, zip.commit.slice(0, 7))} 这次提交上就能放。怎么用写在里面的 说明.txt。`,
      )
    : run && own
      ? button(own.url, t`下载 ${esc(own.name)}`, beside)
      : ''
  const ownWaiting = waiting.filter((id) => byId(id)?.chapter === b.id)
  const more = waiting.length > ownWaiting.length
  const untried = [
    ownWaiting.length
      ? more
        ? t`前 ${ownWaiting.length} 处是这一份自己的改动，还没在真实游戏里从头放过。`
        : t`这一份自己的改动，还没在真实游戏里从头放过。`
      : '',
    more
      ? ownWaiting.length
        ? t`其余的按键和这一份里的一样，还没换进来整份跑过。状态写的是在它自己那份里的。`
        : t`按键和这一份里的一样，还没换进来整份跑过。状态写的是在它自己那份里的。`
      : '',
  ].join('')
  const note = f.parts
    ? t`整局的计时由程序重写，快在哪一份、是谁的，照它用到的稿子推，加起来对得上才写。`
    : t`提交里没写是谁省的，就写提交的人。`
  return {
    title: name === b.short ? name : `${b.short} ${name}`,
    head: `<p class="crumb"><a href="${address(b.kind)}">‹ ${onFirst(b.kind) ? t`全部章节` : word(CATEGORIES[b.kind].title)}</a></p>
<div class="chead"><h1 class="n chn" data-s="${colourOf(state)}" tabindex="-1">${b.short}</h1>
<p class="times">${name === b.short ? '' : `<span class="zh">${name}</span>`}${run ? `<span>${t`换上我们的<b class="n">${run.time}</b><small>${run.frames} 帧</small>`}</span>` : ''}${f.time ? `<span>${t`官方版<b class="n">${official.time}</b><small>${official.frames} 帧</small>`}</span>` : ''}${run ? `<span class="n up">-${faster_by}f<span class="vh">${t`，比官方版快 ${faster_by} 帧`}</span></span>` : ''}</p></div>`,
    html: `<p class="note">${about.join('')} ${ext(f.url, t`去看 ${esc(b.path)}`)}</p>
${passed ? `<p class="note">${passed}</p>` : ''}${download}
${others(b.id)}
${made}
${found(t`做成，还没合在一起放`, t`处`, [apart], t`在这一份里从头放过了，还没和别的改动合在一起放。`)}
${found(t`待实机`, t`处`, [ownWaiting, waiting.filter((id) => !ownWaiting.includes(id))], untried)}
${found(t`线索§多`, t`条`, [stuck, leads], stuck.length ? t`前 ${stuck.length} 条在单章里做成了，直接换进这一份走不通，要重新接。` : '')}
${f.parts?.length ? `<h2>${t`由这些拼成`}</h2><ol class="pieces">${f.parts.map(part).join('')}</ol>` : ''}
${updates(f.steps, whole, scale, f.history, note)}
${ourUpdates(f.versions, whole, scale)}`,
  }
}
