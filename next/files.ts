// The official files of every other kind than the 25 chapters: a page for each kind, where they are called
// what the official repository calls them, and a page for each file, which says it in Chinese as well.
import { get, type FileHead, type FileList, type FilePage, type FileStep } from './api.js'
import { BASELINES, CATEGORIES, baseline, type Baseline, type Category } from './baselines.js'
import { change, date, empty, esc, ext, moment, rev, signed, type Html } from './parts.js'

/** Those with a page. The few files of the last kind stand with the whole runs, which are what they are for. */
const TABS: Category[] = ['side', 'dashless', 'collect', 'golden', 'full']
const address = (kind: Category) =>
  kind === 'side' ? '#home' : '#' + (TABS.includes(kind) ? kind : TABS.at(-1))
export const isKind = (h: string): h is Category => TABS.slice(1).includes(h as Category)
export const kinds = (now: Category) =>
  `<ul class="tabs" aria-label="按种类看">${TABS.map((k) => {
    const at = k === now ? ' aria-current="true"' : ''
    return `<li><a href="${address(k)}"${at}>${CATEGORIES[k].title}</a></li>`
  }).join('')}</ul>`

/** Lists have the short name. What it means comes up under the mouse. */
function to(id: string) {
  const { short, name } = baseline(id)!
  return `href="#c-${id.toLowerCase()}"${name === short ? '' : ` title="${name}"`}`
}
const link = (id: string) => `<a class="n" ${to(id)}>${baseline(id)!.short}</a>`
/** The other files of the same chapter. */
export function others(id: string) {
  const { of, kind } = baseline(id)!
  const list = BASELINES.filter((b) => of && b.of === of && b.id !== id)
  if (!list.length) return ''
  const which = kind === 'side' ? '这一章' : of + ' '
  return `<p class="others">${which}还有 ${list.map((b) => link(b.id)).join(' ')}</p>`
}
/** Who made it faster, and for a whole run in which of its files. */
const who = ({ by, through }: { by: string; through?: string[] }) =>
  signed(by) + (through ? ` 的 ${through.map((id) => esc(baseline(id)!.short)).join('、')}` : '')

/** Every time the timing of a file changed, the newest first. */
export function updates(steps: FileStep[], whole: boolean, history: string, note: string) {
  const all = [...steps].reverse()
  const shown = all.slice(0, whole ? all.length : 24)
  const scale = ruler(shown.flatMap((s) => [s.frames, s.frames - s.change]))
  const early = steps[0].date > '2019' ? `文件里从 ${date(steps[0].date)} 起才写计时，更早的看不出。` : ''
  return `<h2>官方TAS更新记录</h2>
<p class="sub">只列计时变了的更新，最新的在上。条越长越慢，${scale.from ? `从 ${scale.from} 帧画起` : '从 0 画起'}，绿的一截是那次省掉的。${note}${early}</p>
<ol class="stairs">${shown
    .map((s) => {
      const saved = Math.max(0, -s.change)
      return `<li>${date(s.date)}<span>${who(s)}</span>${s.change ? change(s.change) : '<span></span>'}<span class="n">${s.frames}</span><i class="bar"><i style="width:${scale.at(s.frames)}"></i>${saved ? `<i style="width:${scale.at(scale.from + saved)}"></i>` : ''}</i></li>`
    })
    .join('')}</ol>
${all.length > shown.length ? `<p class="after"><button data-act="more">显示全部 ${all.length} 次</button></p>` : ''}
<p class="sub after">${ext(history, '在官方仓库看每次改动')}</p>`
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

/** All of one kind. */
export async function kind(k: Category): Promise<Html> {
  const { files } = await get<FileList>('official.json' + rev())
  // Green like a chapter nobody found anything in, and the whole strip leads to its page.
  const row = (f: FileHead) => `<li><a class="row" data-s="none" ${to(f.id)}>
<span class="n">${f.name}${f.trip ? ` <small>${f.trip}</small>` : ''}</span>
<span class="a">${f.time ? `<span class="n">${f.time}</span> <span class="sub">${f.frames} 帧</span>` : '<span class="sub">官方没写计时</span>'}</span>
${f.change ? change(f.change) : '<span class="fr"></span>'}
<span class="sub">${f.date ? `${date(f.date)}${f.by ? `，${who(f)}` : ''}` : ''}</span></a></li>`
  const table = (list: FileHead[]) => {
    // A little room between two chapters.
    const groups = [...new Set(list.map((f) => f.chapter?.[0]))].map((n) =>
      list.filter((f) => f.chapter?.[0] === n),
    )
    const titles = ['稿子', '官方计时', '上次变化', '日期和作者'].map((t) => `<span>${t}</span>`).join('')
    return `<div class="files"><div class="lh" aria-hidden="true">${titles}</div>${groups.map((g) => `<ul class="list">${g.map(row).join('')}</ul>`).join('')}</div>`
  }
  const of = (x: Category) => files.filter((f) => f.kind === x)
  const mine = of(k)
  const timed = (kind: string) => mine.filter((f) => f.timing === kind).map((f) => f.name)
  const [whole, alone] = [timed('文件计时'), timed('章节计时')]
  const notes = [
    whole.length && alone.length
      ? `${alone.join('、')} 的计时是 ChapterTime（本章计时），别的是 FileTime（存档的总计时），两种不能互相比。`
      : '',
    mine.some((f) => f.trip) ? '1/3 是三趟里的第一趟，几趟合起来才拿得全，单看一趟的计时说明不了快慢。' : '',
  ].filter(Boolean)
  const rest = k === TABS.at(-1) ? of('other') : []
  return {
    title: CATEGORIES[k].title,
    head: `<h1 tabindex="-1">${CATEGORIES[k].title}</h1><p>${CATEGORIES[k].about}这里只有官方版的计时，还没有收录改动。</p>`,
    html: `${kinds(k)}
${mine.length ? table(mine) : empty('还没有数据', '过一阵再来。')}
${notes.length ? `<p class="sub after">${notes.join('')}</p>` : ''}
${rest.length ? `<h2>${CATEGORIES.other.title}</h2>${table(rest)}` : ''}`,
  }
}

/** One file. */
export async function file(b: Baseline, whole: boolean): Promise<Html> {
  const [f, { files }] = await Promise.all([
    get<FilePage>(`official/${b.id.toLowerCase()}.json${rev()}`),
    b.kind === 'full' ? get<FileList>('official.json' + rev()) : { files: [] },
  ])
  const list = (ids: string[]) => ids.map(link).join('、')
  const timing = f.timing === '文件计时' ? 'FileTime，存档的总计时' : f.timing ? 'ChapterTime，本章计时' : ''
  const about = [
    timing ? `计时是官方文件里写的 ${timing}。` : '官方文件里没写计时。',
    b.trip ? `要跑 ${b.trip[2]} 趟才拿得全，这是第 ${b.trip[0]} 趟，单看它的计时说明不了快慢。` : '',
    f.reads.length ? `里面有几段直接用 ${list(f.reads)} 的按键，那边快了，这一份多半跟着快。` : '',
    `最近一次改动 ${moment(f.updated)}。`,
  ]
  const part = ({ id, from, to }: NonNullable<FilePage['parts']>[number]) => {
    const stretch = [from && `从 ${esc(from)} 起`, to && `到 ${esc(to)} 为止`].filter(Boolean).join('，')
    const time = files.find((x) => x.id === id)?.time
    return `<li>${link(id)}<span>${stretch || time || '官方没写计时'}</span></li>`
  }
  const note = f.parts
    ? '整局的计时由程序重写，快在哪一份、是谁的，照它用到的稿子推，加起来对得上才写。'
    : '提交里没写是谁省的，就写提交的人。'
  return {
    title: b.name === b.short ? b.name : `${b.short} ${b.name}`,
    head: `<p class="crumb"><a href="${address(b.kind)}">‹ ${CATEGORIES[isKind(b.kind) ? b.kind : 'full'].title}</a></p>
<div class="chead"><h1 class="n chn" data-s="none" tabindex="-1">${b.short}</h1>
<p class="times">${b.name === b.short ? '' : `<span class="zh">${b.name}</span>`}${f.time ? `<span>官方版<b class="n">${f.time}</b><small>${f.frames} 帧</small></span>` : ''}</p></div>`,
    html: `<p class="note">${about.join('')} ${ext(f.url, `去看 ${esc(b.path)}`)}</p>
${others(b.id)}
${f.parts?.length ? `<h2>由这些拼成</h2><ol class="pieces">${f.parts.map(part).join('')}</ol>` : ''}
${f.steps.length ? updates(f.steps, whole, f.history, note) : `<p class="after">${ext(f.history, '在官方仓库看每次改动')}</p>`}`,
  }
}
