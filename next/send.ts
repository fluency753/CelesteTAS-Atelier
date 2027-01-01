// Sending something in. A file is first compared in this browser, and nothing leaves it until the button
// under the comparison is pressed.
import { header, signIn } from './account.js'
import { get, type HistoryPage, type RoomList, type TextPage } from './api.js'
import { ME, Refused, ask, whoami } from './ask.js'
import {
  BASELINES,
  CATEGORIES,
  SENDABLE,
  baseline,
  isDashless,
  isNoGlitch,
  type Category,
} from './baselines.js'
import {
  check,
  clock,
  command,
  dashes,
  flat,
  isWhole,
  rooms,
  split,
  strange,
  whichFile,
  type Collected,
  type Room,
  type Timing,
} from './core.js'
import { HIDDEN, LIMITS, WHOLE_RUN, forbidden, mostOf, type Form, type SentPage } from './desk.js'
import {
  $,
  INDEX,
  byId,
  date,
  esc,
  few,
  fullName,
  link,
  of,
  rev,
  room,
  placeName,
  written,
  type Html,
} from './parts.js'
import { clear, compare } from './place.js'
import { EN, t, the, word } from './words.js'

/** Browsers may still have the answer from before there were others than the chapters in it, under the shorter name. */
const known = () => get<RoomList>(`rooms.json${rev()}&all`)
/** 3SH, with what that is in Chinese where the name does not say it. */
const called = (id: string) => {
  const b = baseline(id)!
  const [short, name] = [b.short, fullName(b)]
  return name === short ? short : t`${short}（${name}）`
}
const option = (value: string, text = value, is = false) =>
  `<option value="${esc(value)}"${is ? ' selected' : ''}>${esc(text)}</option>`
/** Every file that something can be sent in for, by kind. `first`: those it can be, ahead of the others. */
function choices(now = '', first: string[] = []) {
  const group = (title: string, ids: string[]) =>
    ids.length
      ? `<optgroup label="${title}">${ids.map((id) => option(id, called(id), id === now)).join('')}</optgroup>`
      : ''
  const kinds = Object.keys(CATEGORIES) as Category[]
  const all = kinds.map((k) => {
    const ids = BASELINES.filter((b) => b.kind === k && SENDABLE.includes(b.id)).map((b) => b.id)
    return group(word(CATEGORIES[k].title), ids)
  })
  return option('', t`选一份`) + group(t`多半是这几份`, first) + all.join('')
}
const tabs = (lead: boolean) =>
  `<ul class="tabs"><li><a href="#submit"${lead ? '' : ' aria-current="true"'}>${t`交改好的 .tas`}</a></li>
<li><a href="#submit-lead"${lead ? ' aria-current="true"' : ''}>${t`只交一条线索`}</a></li></ul>`
const zone = (say: string) => `${say && `<p class="after">${say}</p>`}
<div class="drop" id="drop"><p class="do"><input type="file" id="file" class="vh" accept=".tas,.txt,text/plain"><label for="file" class="btn main">${t`选一份 .tas`}</label><span class="sub pc">${t`或者拖到这里`}</span></p>
<details><summary>${t`没有文件，直接贴全文`}</summary><label class="vh" for="paste">${t`.tas 全文`}</label><textarea id="paste" spellcheck="false"></textarea><p class="after"><button id="read">${t`看看这份`}</button></p></details></div>
<div id="res" role="status"></div>`
const WHOLE = t`传整份文件就行，不用挑出改了哪几行。`
const BOTH = t`写的字中英两种都要。不会写另一种，用翻译工具或者让 AI 翻一下就行。`
/** Two boxes beside each other, first the one in the language of the page. */
const pair = (box: (english: boolean) => string) =>
  `<div class="g2 both">${[EN, !EN].map((english) => `<div>${box(english)}</div>`).join('')}</div>`
const TAKEN = `<br><span class="sub">${t`单章、无冲、收集、金草莓都收。`}${word(WHOLE_RUN)}</span>`
/** A file was chosen, dropped, or pasted as text. */
function dropped(look: (text: string, name: string) => void) {
  const drop = $('#drop')
  const input = $<HTMLInputElement>('#file')
  const take = (f?: File) => void f?.text().then((t) => look(t, f.name))
  input.onchange = () => {
    take(input.files![0])
    input.value = '' // so that the same file can be chosen again once it was put right
  }
  $('#read').onclick = () => look($<HTMLTextAreaElement>('#paste').value, '')
  drop.ondragover = (e) => {
    e.preventDefault()
    drop.classList.add('over')
  }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = (e) => {
    e.preventDefault()
    drop.classList.remove('over')
    take(e.dataTransfer!.files[0])
  }
}

/* ---------- while nothing is taken: compares in this browser, sends nothing ---------- */
function shut(lead: boolean): Html {
  const head = `<h1>${t`提交`}</h1>
<p><b>${t`现在不收。`}</b>${lead ? t`先看看一条线索要写什么，开放以后再填。` : t`可以先拿自己的文件和官方版比一比，只在你的浏览器里比，不会发出去。`}</p>`
  if (lead)
    return {
      title: t`提交线索`,
      nav: 'submit',
      head,
      html: `${tabs(lead)}<form class="form"><fieldset disabled><legend class="vh">${t`一条线索要写什么`}</legend>
<div class="g2"><div><label for="lc">${t`哪一份`}</label><input id="lc"></div><div><label for="lr">${t`哪间房`}</label><input id="lr"></div></div>
<label for="lh">${t`一句话说清怎么省的 <small>比如：早 1 帧出房时人还低 0.1 像素</small>`}</label><textarea id="lh"></textarea>
<p class="sub">${BOTH}</p>
<div class="g2"><div><label for="lg">${t`还差多少 <small>可以不填</small>`}</label><input id="lg"></div><div><label for="ln">${t`可能省几 f <small>可以不填</small>`}</label><input id="ln"></div></div>
<label for="lt">${t`试过什么 <small>可以不填，一行一条</small>`}</label><textarea id="lt"></textarea>
<label for="lf">${t`附一份 .tas <small>可以不附</small>`}</label><input id="lf">
<label for="lw">${t`你的名字 <small>会写在条目上</small>`}</label><input id="lw">
<p class="after"><button type="button">${t`现在不收`}</button></p></fieldset></form>`,
    }
  return {
    title: t`提交`,
    head,
    html: tabs(lead) + zone(WHOLE + TAKEN),
    after: () => dropped((text, name) => void examine(text, name)),
  }
}

/* ---------- once things are taken ---------- */
let news = { at: '', say: '' }
/** Opens a page at its top, the way a click on a link does. `say`: what it tells first. */
export function visit(to: string, say = '') {
  news = { at: to, say }
  const a = document.createElement('a')
  a.href = to
  document.body.append(a)
  a.click()
  a.remove()
}
/** What just happened, for the page that was opened to say it. */
export function told() {
  const { at, say } = news
  news = { at: '', say: '' }
  return at === location.hash ? esc(say) : ''
}
/** What is being filled in, by the names of the fields. It is kept in this tab, because signing in can lead
 *  away from the site and back. */
function kept(key: string, now: Record<string, string>) {
  try {
    Object.assign(now, JSON.parse(sessionStorage.getItem(key) ?? '{}'))
  } catch {
    // Not allowed to look: then it starts anew.
  }
  return {
    now,
    put(more: Record<string, string>) {
      Object.assign(now, more)
      try {
        sessionStorage.setItem(key, JSON.stringify(now))
      } catch {
        // Not allowed, or no room: then it lasts as long as the page.
      }
    },
    drop() {
      try {
        sessionStorage.removeItem(key)
      } catch {
        // Then there is nothing either.
      }
    },
  }
}

/** Says beside the button what the server has against it, or below the field that it is about. */
export function complain(form: HTMLElement, e: Refused) {
  const said = form.querySelector<HTMLElement>('.said')!
  const named = e.field && CSS.escape(e.field)
  const field = named && form.querySelector<HTMLElement>(`[name="${named}"], [data-field="${named}"]`)
  const ids = e.ids.map((id) => (byId(id) ? link(id) : `<a href="#mine-${esc(id)}">${t`我交的那一条`}</a>`))
  const again = e.code === 'CHANGED' || e.code === 'NOT_NOW'
  const html = `<span>${esc(e.say)}${ids.length ? t`看 ${ids.join(t`、`)}。` : ''}</span>${again ? `<button type="button" class="again">${t`刷新`}</button>` : ''}`
  if (field) {
    field.insertAdjacentHTML('afterend', `<p class="err" id="wrong" role="alert">${html}</p>`)
    field.setAttribute('aria-invalid', 'true')
    field.setAttribute('aria-describedby', 'wrong')
    field.focus()
  } else {
    said.innerHTML = html
    said.scrollIntoView({ block: 'nearest' })
  }
  if (again) form.querySelector<HTMLElement>('.again')!.onclick = () => visit(location.hash)
}
function calm(form: HTMLElement) {
  form.querySelector('.said')!.textContent = ''
  form.querySelector('#wrong')?.remove()
  for (const field of form.querySelectorAll('[aria-invalid]')) {
    field.removeAttribute('aria-invalid')
    field.removeAttribute('aria-describedby')
  }
}

export const submit = (lead: boolean) => (INDEX.desk ? sheet(lead) : shut(lead))
/** The page to send something in. `old`: it was sent in before, and is put right. */
export async function sheet(lead: boolean, old?: SentPage): Promise<Html> {
  const me = await whoami()
  const paused = INDEX.desk === 'paused'
  const closed = paused ? t`现在暂停收稿` : me?.signed_in && me.suspended ? t`这个账号停用了，不能交` : ''
  const draft = kept(
    `atelier-${old?.id ?? (lead ? 'lead' : 'tas')}`,
    old
      ? {
          text: old.text ?? '',
          name: old.file?.name ?? '',
          video: old.video ?? '',
          rooms: old.rooms.join(t`、`),
          gap: old.gap ?? '',
          gap_en: old.entry?.gap_en ?? '',
          frames: String(old.frames || ''),
          tried: old.tried?.join('\n') ?? '',
          tried_en: old.entry?.tried_en?.map((x) => x ?? '').join('\n') ?? '',
          how: old.how,
          how_en: old.entry?.how_en ?? '',
          by: old.by,
        }
      : {},
  )
  const { now } = draft
  now.by ||= me?.signed_in && me.named ? me.name : ''

  const input = (name: string, label: string, hint = '', more = '') =>
    `<label for="f-${name}">${label}${hint && ` <small>${hint}</small>`}</label><input id="f-${name}" name="${name}" value="${esc(now[name])}"${more}>`
  const area = (name: string, label: string, hint = '', more = '') =>
    `<label for="f-${name}">${label}${hint && ` <small>${hint}</small>`}</label><textarea id="f-${name}" name="${name}"${more}>${esc(now[name])}</textarea>`
  /** The same thing in both languages. `other`: what the second box is called, the one that is not in the language of
   *  the page. */
  const twice = (box: typeof area, name: string, label: string, other: string, hint: string, more = '') =>
    pair((english) =>
      box(english ? name + '_en' : name, english === EN ? label : other, english === EN ? hint : '', more),
    )
  const how = (hint: string) =>
    twice(area, 'how', t`一句话说清怎么省的`, t`怎么省的，英文`, hint, ' required') +
    `<p class="sub">${BOTH}</p>`
  const by = input(
    'by',
    t`归属`,
    t`会写在条目上，比如：名字 with 模型。别人找到的也收，写找到的那个人。`,
    ' required',
  )
  const press = () => (ME?.signed_in ? t`交上去` : t`登录以后交`)
  const end =
    () => `<p class="sub after">${t`通过以后会公开，连同你的账号名。这里的改动有 AI 参与，别提交到人类 TAS 仓库。`}</p>
<p class="send"><button class="main"${closed && ' disabled'}>${closed || press()}</button><span class="err said" role="alert"></span></p>`

  /** Makes the form work once it is on the page. `body` puts together what is sent. */
  function wire(form: HTMLFormElement, body: () => Form) {
    const button = form.querySelector<HTMLButtonElement>('.main')!
    const note = () => draft.put(Object.fromEntries(new FormData(form)) as Record<string, string>)
    form.oninput = note
    form.onsubmit = async (e) => {
      e.preventDefault()
      note()
      if (!ME?.signed_in) return signIn()
      calm(form)
      button.disabled = true
      button.textContent = t`正在查…`
      try {
        const url = 'submissions' + (old ? '/' + old.id : '')
        const { id } = await ask<{ id: string }>(url, { ...body(), rev: old?.rev }, old ? 'PUT' : 'POST')
        draft.drop()
        void header()
        if (!form.isConnected) return
        visit('#mine-' + id, t`交上去了。`)
      } catch (x) {
        const no = x as Refused
        if (no.status === 401) await header()
        button.disabled = false
        button.textContent = press()
        button.focus()
        complain(form, no)
      }
    }
  }
  const words = () => ({ how: now.how, how_en: now.how_en, by: now.by })
  const lines = (text: string) => text.split('\n').filter((t) => t.trim())

  const intro = paused
    ? `<b>${t`现在暂停收稿，过一阵再来交。`}</b>${lead ? '' : t`可以先在你的浏览器里和官方版比。`}`
    : lead
      ? t`还没做成也能交，写清楚哪间房、怎么省，有按键就附一份 .tas。管理员看过才公开。`
      : `${t`先在你的浏览器里和官方版比，点了“交上去”才发出去。`}${
          INDEX.at_once
            ? t`交上来当场用模拟器从头放一遍，一般几秒出结果。放通过就公开，没通过会说死在哪间、差多少，可以马上改了再交。`
            : t`交上来会自动用模拟器放一遍，一般几分钟出结果，有时要等几个小时。放通过就公开，没通过再由管理员看。`
        }`
  const head = old
    ? `<p class="crumb"><a href="#mine-${old.id}">${t`‹ 回到这一条`}</a></p><h1 tabindex="-1">${t`改 ${old.chapter} ${esc(placeName(old.rooms))}`}</h1>
<p>${t`改好再交，${lead ? t`管理员会再看一遍` : t`会重新放一遍`}。`}</p>`
    : `<h1 tabindex="-1">${t`提交`}</h1><p>${intro}${me?.signed_in ? ` <a href="#mine">${t`看我交的`}</a>` : ''}</p>`
  const why = old?.reason ? `<p class="alert"><b>${t`退回的原因：`}</b>${written(old.reason)}</p>` : ''
  const top = old ? why : tabs(lead)
  const title = old ? t`改了再交` : lead ? t`提交线索` : t`提交`

  if (!lead)
    return {
      title,
      head,
      html: top + zone(old ? '' : WHOLE + t`一份只放一处改动。` + TAKEN),
      after() {
        /** `still`: it was there before, so the page stays at its top. */
        const look = (still = false) => {
          const button = $('#drop label')
          button.textContent = t`换一份 .tas`
          button.classList.remove('main')
          const name = $('#drop .do .sub')
          name.classList.remove('pc')
          name.textContent = now.name ? t`现在是 ${now.name}` : t`现在是贴进来的全文`
          const fill = () => {
            $('#fill').innerHTML = closed
              ? `<p class="note"><b>${t`${closed}。`}</b>${paused ? t`过一阵再来交。` : ''}</p>`
              : `<form class="form" novalidate>${how(t`比如：少走 1 帧就起跳`)}${by}${input('video', t`录像链接`, t`可以不填`, ' type="url"')}${end()}</form>`
            const form = $('#fill').querySelector('form')
            const { text, name } = now
            if (form)
              wire(form, () => ({
                ...{ kind: 'tas', ...words(), text, name, chapter },
                video: now.video || undefined,
              }))
          }
          /** Which file it is: what somebody said, or else what the site makes of it. */
          let chapter = old?.chapter ?? now.chapter
          const of = {
            chapter,
            is: (id: string) => (chapter = id),
            pick: old
              ? undefined
              : (id: string) => {
                  draft.put({ chapter: id })
                  look(true)
                },
          }
          void examine(now.text, now.name, { of, fill, still })
        }
        dropped((text, name) => {
          draft.put({ text, name, chapter: '' })
          look()
        })
        if (now.text) look(true)
      },
    }

  const { chapters } = await known()
  if (old) now.chapter = old.chapter
  /** One room. A program can name several: they stay together as long as nothing else is chosen. */
  const places = () => {
    const all = chapters.find((c) => c.id === now.chapter)?.rooms.map(([id]) => id.split('#')[0]) ?? []
    const several = now.rooms?.includes('、') ? [now.rooms] : []
    const names = [...new Set([...several, ...all])].filter(Boolean)
    const first = option('', names.length ? t`选一间` : t`先选哪一份`)
    return first + names.map((r) => option(r, r, r === now.rooms)).join('')
  }
  return {
    title,
    head,
    html: `${top}<form class="form" novalidate><fieldset${closed && ' disabled'}><legend class="vh">${t`一条线索`}</legend>
<div class="g2"><div><label for="f-chapter">${t`哪一份`}</label><select id="f-chapter" name="chapter" required${old ? ' disabled' : ''}>${choices(now.chapter)}</select></div>
<div><label for="f-rooms">${t`哪间房`}</label><select id="f-rooms" name="rooms" required>${places()}</select></div></div>
${how(t`比如：早 1 帧出房时人还低 0.1 像素`)}
${twice(input, 'gap', t`还差多少`, t`还差多少，英文`, t`比如：高度差 0.3 像素`)}
${twice(area, 'tried', t`试过什么`, t`试过什么，英文`, t`可以不填，一行一条`)}
<div class="g2"><div>${input('frames', t`可能省几 f`, t`可以不填`, ' inputmode="numeric"')}</div></div>
<p class="lb">${t`附一份 .tas <small>可以不附。要整份文件，没做完的那几间留着原来的按键</small>`}</p>
<p class="do" data-field="text" tabindex="-1"><input type="file" id="f-file" class="vh" accept=".tas,.txt,text/plain"><label for="f-file" class="btn">${t`选一份§附`}</label><button type="button" id="none">${t`不附了`}</button><span class="sub" id="has" role="status"></span></p>
${by}${end()}</fieldset></form>`,
    after() {
      const form = $<HTMLFormElement>('.form')
      const file = $<HTMLInputElement>('#f-file')
      const none = $<HTMLButtonElement>('#none')
      /** What goes along. It is not played, only shown. */
      const has = (say = now.text ? t`附着 ${now.name || t`一份 .tas`}` : '') => {
        $('#has').textContent = say
        none.hidden = !now.text
        file.nextElementSibling!.textContent = now.text ? t`换一份` : t`选一份§附`
      }
      has()
      file.onchange = async () => {
        const [f] = file.files!
        file.value = '' // so that the same file can be chosen again once it was put right
        if (!f) return
        if (f.size > LIMITS.file) return has(t`${f.name} 太大了，最多 ${LIMITS.file / 1000} KB`)
        draft.put({ text: await f.text(), name: f.name })
        has()
      }
      none.onclick = () => {
        draft.put({ text: '', name: '' })
        has()
        file.focus()
      }
      wire(form, () => ({
        kind: 'lead',
        ...words(),
        chapter: now.chapter,
        rooms: now.rooms ? now.rooms.split('、') : [],
        gap: now.gap || undefined,
        gap_en: now.gap_en || undefined,
        // What is not a number goes along as it is, so that the server can say so.
        frames: (/^\d+$/.test(now.frames.trim()) ? +now.frames : now.frames.trim() || undefined) as number,
        tried: lines(now.tried),
        tried_en: lines(now.tried_en),
        text: now.text || undefined,
      }))
      $<HTMLSelectElement>('#f-chapter').onchange = (e) => {
        draft.put({ chapter: (e.target as HTMLSelectElement).value, rooms: '' })
        $('#f-rooms').innerHTML = places()
      }
    },
  }
}

/* ---------- a file against the official version ---------- */
let looked = 0
/** `chapter`: which file it is, when somebody said so. `is` hears what it is taken for, and `pick` what somebody
 *  chooses instead. */
type Of = { chapter?: string; is?: (id: string) => void; pick?: (id: string) => void }
/** `fill` puts the form below a file that can be sent. Without it nothing is taken yet. */
async function examine(
  text: string,
  file: string,
  { of = {}, fill, still = false }: { of?: Of; fill?: () => void; still?: boolean } = {},
) {
  const box = $('#res')
  const mine = ++looked
  /** Another file was chosen meanwhile, or another page. */
  const late = () => mine !== looked || !box.isConnected
  const show = (html: string, done = true) => {
    if (late()) return
    box.innerHTML = `<div class="res">${html}</div>`
    if (done && !still) box.scrollIntoView({ block: 'start' })
  }
  clear()
  show(`<p class="wait">${t`正在和官方版比…`}</p>`, false)
  if (fill && new Blob([text]).size > LIMITS.file)
    return show(
      `<h2>${t`文件太大了`}</h2><p>${t`最多 ${LIMITS.file / 1000} KB。官方最长的一份也就 36 KB。换一份再试。`}</p>`,
    )
  try {
    const { chapters } = await known()
    const lines = split(text)
    if (isWhole(lines)) return show(`<h2>${t`这是整局的稿子`}</h2><p>${word(WHOLE_RUN)}</p>`)
    const which = whichFile(lines, chapters, file)
    const id = of.chapter || which.id
    /** What it is taken for, and the way to say that it is another one. */
    const named = (say: string) => {
      if (!of.pick) return ''
      return `<p class="which"><label for="which">${t`这是`}</label> <select id="which">${choices(id ?? '', of.chapter ? [] : which.near.slice(id ? 1 : 0))}</select> <span class="sub">${say}</span></p>`
    }
    const listen = () => {
      const pick = box.querySelector<HTMLSelectElement>('#which')
      if (pick) pick.onchange = () => of.pick!(pick.value)
    }
    if (!id && which.near.length) {
      show(
        `<h2>${t`看不出是哪一份`}</h2>${named(t`选了才能比。`)}<p>${t`这几份的房间差不多，光看文件分不清：${which.near.map(called).join(t`、`)}。`}</p>`,
      )
      return listen()
    }
    const found = rooms(flat(lines))
    const labels = found.filter((r) => r.id).map((r) => r.id)
    if (!id) {
      const reason = !found.some((r) => r.n)
        ? t`里面没有一行按键，多半不是 .tas 文件。`
        : !labels.length
          ? t`里面没有房间标记。官方版每间房开头都有一行，比如 <code>#lvl_a-00</code>，网站靠它认是哪一份。`
          : t`房间标记（${few(labels)}）和官方的哪一份都对不上。`
      show(
        `<h2>${t`认不出这是哪一份`}</h2><p>${file ? t`<b>${esc(file)}</b>：` : ''}${reason}</p>${named(t`知道是哪一份，就在这里选。`) || ''}<p>${t`不然换一份文件再试。`}</p>`,
      )
      return listen()
    }
    of.is?.(id)
    const h = await get<HistoryPage>(`history/${id.toLowerCase()}.json${rev()}`)
    const official = await get<TextPage>(`text/${id.toLowerCase()}/${h.now.commit}.json`)
    const uses = [official.lines, ...Object.values(official.reads)].flat().map(command)
    const odd = fill ? [] : strange(lines, [...h.commands, ...uses])
    if (odd.length) {
      const some = odd.slice(0, 3).map(([n, line]) => t`第 ${n} 行 <code>${esc(line.slice(0, 60))}</code>`)
      show(`<h2>${t`${id}，里面有官方版没用过的指令`}</h2>
<p>${t`${some.join(t`，`)}${odd.length > 3 ? t`，一共 ${odd.length} 行` : ''}。`}</p>
<p>${t`有的指令能让游戏执行代码，所以只认官方文件里出现过的。去掉这几行再试。`}</p>`)
      return
    }
    const now = rooms(flat(official.lines, official.reads, official.path))
    const [html, fine] = fill ? await judge(id, text, h, now, official) : verdict(id, text, h, now, official)
    if (late()) return
    show(named(of.chapter ? t`你选的。` : t`照房间和按键认出来的，不对就改。`) + html)
    listen()
    if (fine) fill!()
    const { yours, from } = check(text, { rooms: now, ...h.now }, h.history, official.reads, h.collected)
    if (yours.length && box.querySelector('#cmp')) {
      const was = new Map(now.map((r) => [r.id, r]))
      const way = { source: 'official' as const, text: '', hash: '' }
      // What it was made on stands beside it.
      const sha = from?.sha.slice(0, 12)
      const ours = sha && (await get<TextPage>(`text/${id.toLowerCase()}/${sha}.json`))
      const there = new Map(ours ? rooms(flat(ours.lines, ours.reads, ours.path)).map((r) => [r.id, r]) : [])
      if (late()) return
      const collected = (room: string) => {
        const r = there.get(room)
        return r
          ? [
              {
                ...way,
                id: 'on',
                name: t`${nameOf(from!, h)}（${from!.frames} 帧）`,
                raw: r.raw,
                first: r.line,
              },
            ]
          : []
      }
      compare(
        yours.slice(0, 16).map((r) => ({
          room: r.id,
          start: 0,
          others: [],
          never: false,
          versions: [
            // The official version of today can have this room no more.
            ...[was.get(r.id)].flatMap((o) =>
              o ? [{ ...way, id: 'official', name: t`官方版`, raw: o.raw, first: o.line }] : [],
            ),
            ...collected(r.id),
            { ...way, id: 'new', name: t`你这份`, raw: r.raw, first: r.line },
          ],
          against: there.has(r.id) ? 'on' : undefined,
        })),
        { chapter: id, fresh: true },
      )
    }
  } catch {
    show(`<h2>${t`没比成`}</h2><p>${t`官方版的数据没取到。检查一下网络，再选一次文件。`}</p>`)
  }
}
/** What is on the site already of what a file changes. */
function already(id: string, h: HistoryPage, yours: Room[]) {
  const mine = yours.map((r) => r.id)
  const ours = new Map(h.ours)
  const twins = yours.flatMap((r) => {
    const exact = h.entries.find((e) => e.after.some(([a, b]) => a === r.id && b === r.h))
    if (exact) return [[r.id, exact.id]]
    // A room in the combined file may differ from every entry that contributed to it.
    return ours.get(r.id) === r.h && h.entries.some((e) => e.after.some(([a]) => a === r.id))
      ? [[r.id, '']]
      : []
  })
  const fresh = mine.filter((r) => !twins.some(([t]) => t === r))
  const near = of(id).filter((e) => e.status !== 'lead' && e.rooms.some((r) => fresh.includes(r)))
  const same = mine.length > 0 && !fresh.length
  const theSame = twins.length
    ? t`${same ? '' : t`其中 `}${twins
        .map(([r, e]) =>
          e ? t`${room(r)} 和已经收的 ${link(e)} 按键一模一样` : t`${room(r)} 和收录版按键一模一样`,
        )
        .join(t`；`)}。`
    : ''
  const others = near.length
    ? t`${near.map((e) => t`${link(e.id)}（-${e.frames}f）`).join(t`、`)} 已经收过一种改法，按键和你的不一样。`
    : ''
  return { fresh, same, know: theSame + others }
}
const timingOf = (h: HistoryPage) => (h.now.kind === '文件计时' ? 'FileTime' : 'ChapterTime')
const DIFF = `<h2 class="far">${t`你改了什么`}</h2><div id="cmp"></div>`

const names = (list: string[]) => few(list.map((r) => r || t`开头`), 12) // prettier-ignore
/** How the rooms of a file differ from those of the one it was made from. Nothing when they do not. */
function misfit(rooms: Room[], order: string[]) {
  const lost = order.filter((r) => !rooms.some((x) => x.id === r))
  const more = rooms.filter((r) => !order.includes(r.id)).map((r) => r.id)
  if (!lost.length && rooms.every((r, i) => r.id === order[i])) return ''
  const what = [lost.length ? t`少了 ${names(lost)}` : '', more.length ? t`多了 ${names(more)}` : '']
  return t`${what.filter(Boolean).join(t`，`) || t`先后次序不一样`}。要交整份文件。`
}

/** What the server would say to a file, as far as this browser can tell, in the order it looks. */
async function judge(
  id: string,
  text: string,
  h: HistoryPage,
  now: Room[],
  official: TextPage,
): Promise<[html: string, fine: boolean]> {
  const k = check(text, { rooms: now, ...h.now }, h.history, official.reads, h.collected)
  const { base, time, from } = k
  const answer = (fine: boolean, title: string, ...say: string[]): [string, boolean] => [
    `<h2>${t`${id}，${title}§题`}</h2>${say.map((s) => s && `<p>${s}</p>`).join('')}${fine ? '<div id="fill"></div>' : ''}${base && k.yours.length ? DIFF : ''}`,
    fine,
  ]
  const no = (title: string, ...say: string[]) => answer(false, title, ...say)
  if (!base) return no(t`认不出改自哪一版`, t`和官方的哪一版都差太多。在官方版或者收录版上改，再来交。`)
  if (!h.now.time)
    return no(
      t`官方没写计时`,
      t`官方的 ${id} 没写计时，比不出省了几帧。`,
      t`先交一条<a href="#submit-lead">线索</a>，说清楚怎么省的。`,
    )
  const current = base.commit === h.now.commit
  const made = current ? official : await get<TextPage>(`text/${id.toLowerCase()}/${base.commit}.json`)
  const odd = forbidden(split(text), made, made.path)
  if (odd.length) {
    const show = ([n, line]: [number, string]) => {
      if (HIDDEN.test(line)) return t`第 ${n} 行有看不见的字符`
      if (line.length > LIMITS.line) return t`第 ${n} 行太长，一行最多 ${LIMITS.line} 个字`
      return t`第 ${n} 行${line.startsWith('***') ? t`是断点` : ` <code>${esc(line.slice(0, 60))}</code>`}`
    }
    return no(
      t`里面有不能收的行`,
      t`${odd
        .slice(0, 3)
        .map(show)
        .join(t`，`)}${odd.length > 3 ? t`，一共 ${odd.length} 行` : ''}。`,
      t`删掉再来交。只收按键、注释和你改的那一版官方文件里有的指令。`,
    )
  }

  const was = from ? new Map(from.rooms) : base.rooms
  const apart = misfit(k.rooms, [...was.keys()])
  if (apart)
    return no(
      t`房间和${the(from ? t`收录版` : t`官方版`)}对不上`,
      apart,
      t`走的房间要是真的不一样，先交一条<a href="#submit-lead">线索</a>说清楚。`,
    )
  const changed = k.rooms.filter((r) => was.get(r.id) !== r.h).map((r) => r.id)
  if (!changed.length)
    return from
      ? no(t`这些已经收过了`, t`和收录版一模一样，一间都没改。换一份改过的再来。`)
      : no(t`没有改动`, t`按键和官方版一样，一间都没改。换一份改过的再来。`)
  const what = t`改了 ${changed.length} 间：${names(changed)}。`
  const most = mostOf(id).rooms
  if (changed.length > most)
    return no(t`改得太多了`, t`${what}最多 ${most} 间。一份只收一处，改了几处就分几份交。`)
  if (isDashless(id)) {
    const fine = new Set(now.filter(dashes).map((r) => r.id))
    const pressed = k.rooms.filter((r) => changed.includes(r.id) && dashes(r) && !fine.has(r.id))
    if (pressed.length)
      return no(t`这一份是无冲的`, t`${names(pressed.map((r) => r.id))} 里按了冲刺键，官方版这里没有。`)
  }

  const timing = timingOf(h)
  if (!time)
    return no(
      t`看不出省了几帧`,
      t`${what}文件里没有 ${timing} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来交。`,
    )
  if (base.frames === null)
    return no(t`看不出省了几帧`, t`你改的那一版官方文件没写计时。搬到现在的官方版上，再来交。`)
  const before = from?.frames ?? (current ? h.now.played : undefined) ?? base.frames
  const which = from ? nameOf(from, h) : current ? t`官方版` : t`你改的那一版`
  const say = t`你这份 ${time.time}（${time.frames} 帧），${which} ${clock(before)}（${before} 帧）。`
  const saved = before - time.frames
  if (time.time !== clock(time.frames) || saved > LIMITS.frames || saved > before / 2)
    return no(t`计时那一行不对`, say, t`在 CelesteTAS 里重新跑一遍，让它自己写 ${timing} 那一行，再来交。`)
  if (saved <= 0)
    return no(
      t`没有省帧`,
      `${say}${saved < 0 ? t`慢了 ${-saved} 帧。` : t`一样快。`}${what}`,
      t`要是其实省了，先在 CelesteTAS 里从头跑到尾一遍，让文件末尾 ${timing} 那一行更新，再来交。`,
    )
  const today = new Map(now.map((r) => [r.id, r.h]))
  const gone = changed.filter((r) => !today.has(r))
  if (gone.length)
    return no(t`要先搬到现在的官方版上`, t`现在的官方版里没有 ${names(gone)}，请先在新版上核对改动。`)
  if (k.yours.every((r) => today.get(r.id) === r.h))
    return no(t`官方版已经有了`, t`现在的官方版就是这样按的，不用再交。`)
  const moved = changed.filter((r) => k.moved.includes(r))
  if (moved.length)
    return no(
      t`要先搬到现在的官方版上`,
      from
        ? t`你改的那份收录版，底下是 ${date(base.date)} 的官方版，${names(moved)} 官方后来也改过。把你的改动搬过去，再来交。`
        : t`你改的是 ${date(base.date)} 的官方版，${names(moved)} 官方后来也改过。把你的改动搬过去，再来交。`,
    )
  const { same, know } = already(id, h, k.yours)
  if (same) return no(changed.length > 1 ? t`这些已经收过了` : t`这处已经收过了`, say + what, know)
  const on = from ? madeOn(from, time, base, h) : ''
  const old =
    k.moved.length && !from
      ? changed.length > 1
        ? t`你是在 ${date(base.date)} 的官方版上改的，官方后来没动过这几间，照样能交。`
        : t`你是在 ${date(base.date)} 的官方版上改的，官方后来没动过这间，照样能交。`
      : ''
  const look = isNoGlitch(id) ? t`这一份放通过了还不会公开：用没用大漏洞，要管理员看过。` : ''
  return answer(true, t`快 ${saved} 帧`, say + what, on, old, know, look)
}

/** Ours can have become a better one since. */
const nameOf = (on: Collected, h: HistoryPage) =>
  on.sha === h.collected[0].sha ? t`收录版` : t`以前的收录版`
/** Of a file that was made on ours only what is new counts. */
const madeOn = (on: Collected, time: Timing, base: { frames: number | null }, h: HistoryPage) => {
  const frames = on.commit === h.now.commit ? (h.now.played ?? base.frames) : base.frames
  const whole =
    frames === null || frames <= time.frames
      ? ''
      : on.commit === h.now.commit
        ? t`，比官方版快 ${frames - time.frames} 帧`
        : t`，比当时的官方版快 ${frames - time.frames} 帧`
  return (
    t`<b>你是在${the(nameOf(on, h))}（${on.frames} 帧）上改的</b>，整份 ${time.frames} 帧${whole}。` +
    t`列出来只算你新改的这几间、新快的 ${on.frames - time.frames} 帧，收录版原来就有的不算。` +
    (on.sha === h.collected[0].sha ? '' : t`现在的收录版已经是 ${h.collected[0].frames} 帧了，照样能交。`)
  )
}

/** What the comparison says while nothing is taken, in the order a person would ask. */
function verdict(
  id: string,
  text: string,
  h: HistoryPage,
  now: ReturnType<typeof rooms>,
  official: TextPage,
): [html: string, fine?: false] {
  const k = check(text, { rooms: now, ...h.now }, h.history, official.reads, h.collected)
  const mine = k.yours.map((r) => r.id)
  if (!k.base) {
    const title = t`认不出改自哪一版`
    const help = t`和官方的哪一版都差太多。在官方版或者收录版上改，再来交。`
    return [`<h2>${t`${id}，${title}§题`}</h2><p>${help}</p>${mine.length ? DIFF : ''}`]
  }
  const { fresh, same, know } = already(id, h, k.yours)
  const { time } = k
  if (!h.now.time)
    return [`<h2>${t`${id}，官方没写计时`}</h2><p>${t`比不出省了几帧。`}</p>${mine.length ? DIFF : ''}`]
  const on = k.from
  const was = on ? new Map(on.rooms) : k.base.rooms
  const today = new Map(now.map((r) => [r.id, r.h]))
  const edits = k.rooms.filter((r) => was.get(r.id) !== r.h)
  const stop = (title: string, why: string): [string] => [
    `<h2>${t`${id}，${title}§题`}</h2><p>${why}</p>${mine.length ? DIFF : ''}`,
  ]
  const odd = misfit(k.rooms, [...was.keys()])
  if (odd) return stop(t`房间和${the(on ? t`收录版` : t`官方版`)}对不上`, odd)
  // An official version of old, just as it was, is told below which one it is.
  if (!edits.length && (on || k.base.commit === h.now.commit))
    return on
      ? stop(t`这些已经收过了`, t`和收录版一模一样，一间都没改。换一份改过的再来。`)
      : stop(t`没有改动`, t`按键和官方版一样，一间都没改。换一份改过的再来。`)
  const gone = edits.filter((r) => !today.has(r.id)).map((r) => r.id)
  if (gone.length)
    return stop(t`要先搬到现在的官方版上`, t`现在的官方版里没有 ${names(gone)}，请先在新版上核对改动。`)
  if (edits.length && edits.every((r) => today.get(r.id) === r.h))
    return stop(t`官方版已经有了`, t`现在的官方版就是这样按的，不用再交。`)
  const moved = edits.filter((r) => k.moved.includes(r.id)).map((r) => r.id)
  if (on && moved.length)
    return stop(
      t`要先搬到现在的官方版上`,
      t`你改的那份收录版，底下是 ${date(k.base.date)} 的官方版，${names(moved)} 官方后来也改过。把你的改动搬过去，再来交。`,
    )
  if (k.base.frames === null)
    return stop(t`看不出省了几帧`, t`你改的那一版官方文件没写计时。搬到现在的官方版上，再来交。`)
  const before = on?.frames ?? (k.base.commit === h.now.commit ? h.now.played : undefined) ?? k.base.frames
  if (
    time &&
    (time.time !== clock(time.frames) || before - time.frames > Math.min(LIMITS.frames, before / 2))
  )
    return stop(t`计时那一行不对`, t`在 CelesteTAS 里重新跑一遍，让它自己写 ${timingOf(h)} 那一行，再来交。`)
  const what = on ? nameOf(on, h) : t`官方版`
  const played = h.now.played
  const against = on ?? (played === undefined ? h.now : { frames: played, time: clock(played) })
  const saved = time && against.frames !== null ? against.frames - time.frames : 0
  const say = time
    ? t`你这份 ${time.time}（${time.frames} 帧），${what} ${against.time}（${against.frames} 帧）。`
    : ''
  const changed = mine.length
    ? t`改了 ${mine.length} 间：${few(mine, 12)}。`
    : t`按键和${the(what)}一样，一间都没改。`
  const timing = timingOf(h)
  const diff = mine.length ? DIFF : ''
  const good = `<p class="note">${t`<b>现在不收。</b>开放以后，再写一句怎么省的、留个名字，就能交。`}</p>`
  const base = k.base.commit === h.now.commit || on ? null : k.base
  if (base) {
    const gain = time && base.frames ? base.frames - time.frames : 0
    const clash = moved
    const move = clash.length
      ? t`其中 ${few(clash)} 官方后来也改过，要在新版上重新对。`
      : mine.length > 1
        ? t`这几间官方后来没动过，把你的按键搬到现在的官方版就行。`
        : t`这间官方后来没动过，把你的按键搬到现在的官方版就行。`
    const dates = k.moved.length
      ? t`你是在 <b>${date(base.date)}</b> 的官方版上改的，现在的官方版是 <b>${date(h.now.date)}</b>，中间官方又改过 ${k.moved.length} 间：${few(k.moved, 10)}。`
      : t`你是在 <b>${date(base.date)}</b> 的官方版上改的，现在的官方版是 <b>${date(h.now.date)}</b>。`
    const relative =
      gain > 0 ? t`比你改的那一版快 ${gain} 帧。` : gain < 0 ? t`比你改的那一版慢 ${-gain} 帧。` : ''
    return [
      `<h2>${t`${id}，改的不是现在的官方版`}</h2>
<p>${dates}</p>
${mine.length ? `<p>${changed}${relative}${move}</p>` : `<p>${t`你自己没有改动，这就是那时候的官方版。`}</p>`}
${know ? `<p>${know}</p>` : ''}
${time && saved < 0 ? `<p class="sub">${t`整份 ${time.time}，比现在的官方版 ${against.time} 慢 ${-saved} 帧。`}</p>` : ''}
${fresh.length && gain > 0 && !clash.length ? good : ''}${diff}`,
    ]
  }
  if (same)
    return [
      `<h2>${mine.length > 1 ? t`${id}，这些已经收过了` : t`${id}，这处已经收过了`}</h2><p>${say}${changed}</p><p>${know}</p>${diff}`,
    ]
  if (!time)
    return [
      `<h2>${t`${id}，看不出省了几帧`}</h2><p>${t`${changed}文件里没有 ${timing} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来比。`}</p>${diff}`,
    ]
  if (saved <= 0)
    return [
      `<h2>${t`${id}，没有省帧`}</h2><p>${say}${saved < 0 ? t`慢了 ${-saved} 帧。` : t`一样快。`}${changed}</p>
<p>${mine.length ? t`要是其实省了，先在 CelesteTAS 里从头跑到尾一遍，让文件末尾 ${timing} 那一行更新，再来比。` : t`换一份改过的再来。`}</p>${diff}`,
    ]
  return [
    `<h2>${t`${id}，快 ${saved} 帧`}</h2><p>${say}${on && time ? madeOn(on, time, k.base, h) : t`改自现在的官方版。`}</p>
<p>${changed}${k.lost.length ? t`少了 ${few(k.lost)}。` : ''}${know}</p>${good}${diff}`,
  ]
}
