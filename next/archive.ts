// The archive: what the old site held, to read and to download. Its addresses are #archive, #archive-3b,
// #archive-1a-9b for one room of a chapter with thousands of changes, and #archive-<id> for what the old
// site showed at /c/<id> or /o/<id>. The rows are long, so what is inside is drawn when it is opened.
import {
  get,
  type Archive,
  type ArchivePart,
  type OldBase,
  type OldChange,
  type OldEdit,
  type OldPlace,
} from './api.js'
import { INP } from './core.js'
import { action, pad } from './keys.js'
import { $, REPOSITORY, date, empty, esc, ext, few, here, room, type Html, written } from './parts.js'
import { t } from './words.js'

const GRADE = { S: t`立即投入`, A: t`优先尝试`, B: t`值得验证`, C: t`证据偏弱`, D: t`回报很低` }
const SOURCE = { sim: t`模拟器`, native: t`实机`, claim: t`没有验证` }
/** The part of an address that `get` wants. */
const path = (url: string) => here(url).replace('/api/next/', '')
const many = (n: number) => n.toLocaleString('en-US')
const size = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`
const counted = (x: { changes: number; places: number }) => t`${many(x.changes)} 份，${x.places} 处`

/* ---------- all of it ---------- */
function overview(all: Archive): Html {
  const row = (c: Archive['chapters'][number]) => `<tr>
<th scope="row"><a href="#archive-${c.id.toLowerCase()}">${c.id}</a></th><td>${many(c.changes)}</td><td>${c.places}</td><td>${c.reviews || ''}</td>
<td><a href="${esc(here(c.tas.url))}" download aria-label="${t`下载 ${c.id} 的全部 .tas`}">${size(c.tas.bytes)}</a></td></tr>`
  return {
    title: t`归档`,
    head: `<h1>${t`归档`}</h1>
<p>${t`旧版网站的内容都在这里，只能看。${many(all.changes)} 份改法是程序自动登记的，归成 ${all.places} 处。它们只比了一小段，没有一份确认过能让整章变快，所以不在优化点列表里。`}</p>`,
    html: `<table class="tt olds"><thead><tr>${[t`章`, t`改法`, t`几处`, t`AI 评价`, t`全部 .tas`].map((t) => `<th scope="col">${t}</th>`).join('')}</tr></thead>
<tbody>${all.chapters.map(row).join('')}</tbody></table>
<p class="sub after">${t`点章名，看每一处改了什么。最后一栏是那一章的压缩包，里面每一份都是整章的 .tas。`}</p>`,
  }
}

/* ---------- one chapter, or one room of it ---------- */
/** Files made by people are only linked to. */
function version(b: OldBase, chapter: string) {
  const link = b.commit && ext(`${REPOSITORY}/blob/${b.commit}/${chapter}.tas`, t`官方文件§句中`)
  const whence = !link
    ? t`不是官方仓库里的`
    : b.patched
      ? t`在当时的${link}上加了几处改动`
      : t`就是当时的${link}`
  return t`${b.time}（${b.frames} 帧）的一版，${whence}`
}
const from = (bases: OldBase[], chapter: string) =>
  t`改自 ${bases.map((b) => version(b, chapter)).join(t`；和 `)}。`
const download = (c: Archive['chapters'][number]) =>
  `<p class="do"><a class="btn main" href="${esc(here(c.tas.url))}" download>${t`下载 ${c.id} 的全部 .tas`}</a>
<span class="sub">${t`${many(c.changes)} 份，压缩包 ${size(c.tas.bytes)}。按房间分文件夹，文件名是编号。`}</span></p>`
const top = (crumb: string, h1: string, p: string) => `${crumb}<h1 tabindex="-1">${h1}</h1><p>${p}</p>`
const crumb = (to: string, text: string) => `<p class="crumb"><a href="${to}">‹ ${text}</a></p>`

/** A chapter whose rooms have pages of their own. */
const byRoom = (c: Archive['chapters'][number]): Html => ({
  title: t`${c.id} 的旧改法`,
  head: top(
    crumb('#archive', t`归档`),
    t`${c.id} 的旧改法`,
    `${t`${many(c.changes)} 份，归成 ${c.places} 处。`}${from(c.bases, c.id)}`,
  ),
  html: `${download(c)}<h2>${t`按房间看`}</h2>
<ul class="oldr">${c.parts.map((p) => `<li><a class="btn" href="#archive-${p.id}">${room(p.room!)}<span class="sub">${counted(p)}</span></a></li>`).join('')}</ul>`,
})

/** Most titles name the room first, or after a mark in brackets. It stands before them here. */
function titled(p: OldPlace) {
  const [mark] = /^(?:\[.*?\] )?/.exec(p.title)!
  const rest = p.title.slice(mark.length)
  return written(mark + (rest.startsWith(p.room + ' · ') ? rest.slice(p.room.length + 3) : rest))
}
function place(p: OldPlace) {
  const grades = [...'SABCD'].filter((g) => p.reviews.some((r) => r.grade === g))
  return `<details class="oldp" id="${esc(p.id)}"><summary>${room(p.room)}<span><span class="t">${titled(p)}</span> <span class="sub">${t`${p.changes.length} 份${grades.length ? t`，评 ${grades.join(t`、`)}` : ''}`}</span></span></summary></details>`
}
const quote = (label: string, text: string, by: string, time: string) =>
  `<blockquote><p><b>${label}</b> ${written(text)}</p>${t`<small>${esc(by)}，${date(time)}</small></blockquote>`}`
const inside = (p: OldPlace) =>
  [
    ...p.reviews.map((r) =>
      quote(
        `${r.grade} ${GRADE[r.grade]}`,
        r.reason,
        r.by + (typeof r.model === 'string' ? t`，${r.model}` : ''),
        r.time,
      ),
    ),
    ...p.changes.map(
      (c) =>
        `<details class="oldc" id="${esc(c.id)}"><summary><span class="t">${written(c.advantage)}</span><code>${esc(c.id)}</code></summary></details>`,
    ),
  ].join('')

const lines = (list: string[], changed = '') =>
  list
    .map((l) => {
      const keys = INP.exec(l)?.[2] ?? ''
      return `<span${changed && ` class="${changed}"`}><u>${esc(pad(l))}</u><b>${esc(action(keys.trim()))}</b></span>`
    })
    .join('')
const NOTHING = `<span class="c"><u>${t`（没有）`}</u></span>`
const side = (title: string, e: OldEdit, own: string[]) =>
  `<div><h3>${title}</h3><pre class="nonum" tabindex="0">${lines(e.above)}${lines(own, 'c') || NOTHING}${lines(e.below)}</pre></div>`
const edit = (e: OldEdit) =>
  `<p class="sub">${t`${room(e.room)}，从全章第 ${e.start} 帧输入起：`}</p>
<div class="two">${side(t`改前`, e, e.before)}${side(t`改后`, e, e.after)}</div>`
function change(c: OldChange, bases: OldBase[]) {
  const base = bases.length > 1 ? t`改自 ${bases[c.base ?? 0].time} 的那一版` : ''
  const longer = c.input_delta
    ? t`，比原来${c.input_delta < 0 ? t`少` : t`多`} ${Math.abs(c.input_delta)} 帧输入`
    : ''
  const facts = [
    [t`还差什么`, written(c.blocker)],
    [t`下一步`, written(c.next_step ?? '')],
    [t`试到哪`, written(c.tested_until ?? '')],
    [t`在哪看到的`, SOURCE[c.source] ?? ''],
    [t`文件`, `<code>${esc(c.file)}</code>${longer}`],
    [t`出处`, [written(String(c.source_credit ?? '')), base].filter(Boolean).join(t`，`)],
  ].filter(([, text]) => text)
  return `<dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl>${c.edits.map(edit).join('')}`
}

async function part(all: Archive, id: string, open = ''): Promise<Html> {
  const c = all.chapters.find((c) => c.parts.some((p) => p.id === id))!
  const about = c.parts.find((p) => p.id === id)!
  const { places, bases } = await get<ArchivePart>(path(about.url))
  const one = c.parts.length < 2
  const name = one ? c.id : `${c.id} ${room(about.room!)}`
  const rooms = [...new Set(places.map((p) => p.room))]
  return {
    title: t`${c.id}${one ? '' : ' ' + about.room} 的旧改法`,
    head: top(
      one ? crumb('#archive', t`归档`) : crumb('#archive-' + c.id.toLowerCase(), t`${c.id} 的旧改法`),
      t`${name} 的旧改法`,
      `${t`${many(about.changes)} 份，归成 ${about.places} 处${rooms.length > 1 ? t`，在 ${few(rooms)}` : ''}。`}${from(bases, c.id)}`,
    ),
    html: `${one ? download(c) : ''}<div class="oldps">${places.map(place).join('')}</div>
${one ? '' : `<p class="sub after">${t`这些 .tas 在 <a href="#archive-${c.id.toLowerCase()}">${c.id} 的压缩包</a>里，文件夹 ${esc(about.room)}。`}</p>`}`,
    after() {
      const list = $('.oldps')
      const byId = new Map(places.flatMap((p) => p.changes).map((c) => [c.id, c]))
      const fill = (d: HTMLDetailsElement) => {
        if (d.childElementCount > 1) return
        const p = places.find((p) => p.id === d.id)
        const html = p ? inside(p) : change(byId.get(d.id)!, bases)
        d.insertAdjacentHTML('beforeend', `<div>${html}</div>`)
        // The only one there is does not have to be opened, too.
        if (p?.changes.length === 1) show(p.changes[0].id)
      }
      const show = (id: string) => {
        const d = document.getElementById(id) as HTMLDetailsElement | null
        if (!d) return
        d.open = true
        fill(d)
        return d
      }
      list.addEventListener(
        'toggle',
        ({ target }) => target instanceof HTMLDetailsElement && target.open && fill(target),
        true,
      )
      if (!open) return
      const home = places.find((p) => p.id === open || p.changes.some((c) => c.id === open))!
      const whole = show(home.id)
      const d = show(open) ?? whole
      // Not before the page was put at its top.
      requestAnimationFrame(() => d?.scrollIntoView({ block: 'start' }))
    },
  }
}

export async function archive(at = ''): Promise<Html> {
  const none = (title: string, text: string): Html => ({
    title: t`归档`,
    head: top(crumb('#archive', t`归档`), title, text),
    html: `<p><a class="btn" href="#archive">${t`看全部归档`}</a></p>`,
  })
  let all: Archive
  try {
    all = await get<Archive>('archive/index.json')
  } catch (e) {
    if ((e as Error).message !== '503') throw e
    return { title: t`归档`, head: `<h1>${t`归档`}</h1>`, html: empty(t`归档还没放上来`, t`过一阵再来看。`) }
  }
  if (!at) return overview(all)
  if (/^[co]_/.test(at)) {
    const ids = await get<Record<string, string[]>>(path(all.ids))
    const id = Object.keys(ids).find((k) => ids[k].includes(at))
    return id ? part(all, id, at) : none(t`归档里没有这一份`, t`网址可能抄漏了，或者它在旧版里没有公开过。`)
  }
  const chapter = all.chapters.find((c) => c.id.toLowerCase() === at)
  if (chapter && chapter.parts.length > 1) return byRoom(chapter)
  const id = chapter?.parts[0].id ?? at
  return all.chapters.some((c) => c.parts.some((p) => p.id === id))
    ? part(all, id)
    : none(t`归档里没有这一页`, t`旧版里这一章没有改法，或者网址抄漏了。`)
}
