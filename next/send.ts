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
import { $, INDEX, byId, date, esc, few, link, of, rev, room, placeName, type Html } from './parts.js'
import { clear, compare } from './place.js'

/** Browsers may still have the answer from before there were others than the chapters in it, under the shorter name. */
const known = () => get<RoomList>(`rooms.json${rev()}&all`)
/** 3SH, with what that is in Chinese where the name does not say it. */
const called = (id: string) => {
  const { short, name } = baseline(id)!
  return name === short ? short : `${short}（${name}）`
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
    return group(CATEGORIES[k].title, ids)
  })
  return option('', '选一份') + group('多半是这几份', first) + all.join('')
}
const tabs = (lead: boolean) =>
  `<ul class="tabs"><li><a href="#submit"${lead ? '' : ' aria-current="true"'}>交改好的 .tas</a></li>
<li><a href="#submit-lead"${lead ? ' aria-current="true"' : ''}>只交一条线索</a></li></ul>`
const zone = (say: string) => `${say && `<p class="after">${say}</p>`}
<div class="drop" id="drop"><p class="do"><input type="file" id="file" class="vh" accept=".tas,.txt,text/plain"><label for="file" class="btn main">选一份 .tas</label><span class="sub pc">或者拖到这里</span></p>
<details><summary>没有文件，直接贴全文</summary><label class="vh" for="paste">.tas 全文</label><textarea id="paste" spellcheck="false"></textarea><p class="after"><button id="read">看看这份</button></p></details></div>
<div id="res" role="status"></div>`
const WHOLE = '传整份文件就行，不用挑出改了哪几行。'
const TAKEN = '<br><span class="sub">单章、无冲、收集、金草莓都收。' + WHOLE_RUN + '</span>'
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
  const head = `<h1>提交</h1>
<p><b>现在不收。</b>${lead ? '先看看一条线索要写什么，开放以后再填。' : '可以先拿自己的文件和官方版比一比，只在你的浏览器里比，不会发出去。'}</p>`
  if (lead)
    return {
      title: '提交线索',
      nav: 'submit',
      head,
      html: `${tabs(lead)}<form class="form"><fieldset disabled><legend class="vh">一条线索要写什么</legend>
<div class="g2"><div><label for="lc">哪一份</label><input id="lc"></div><div><label for="lr">哪间房</label><input id="lr"></div></div>
<label for="lh">一句话说清怎么省的 <small>比如：早 1 帧出房时人还低 0.1 像素</small></label><textarea id="lh"></textarea>
<div class="g2"><div><label for="lg">还差多少 <small>可以不填</small></label><input id="lg"></div><div><label for="ln">可能省几 f <small>可以不填</small></label><input id="ln"></div></div>
<label for="lt">试过什么 <small>可以不填，一行一条</small></label><textarea id="lt"></textarea>
<label for="lf">附一份 .tas <small>可以不附</small></label><input id="lf">
<label for="lw">你的名字 <small>会写在条目上</small></label><input id="lw">
<p class="after"><button type="button">现在不收</button></p></fieldset></form>`,
    }
  return {
    title: '提交',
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
  const ids = e.ids.map((id) => (byId(id) ? link(id) : `<a href="#mine-${esc(id)}">我交的那一条</a>`))
  const again = e.code === 'CHANGED' || e.code === 'NOT_NOW'
  const html = `<span>${esc(e.say)}${ids.length ? `看 ${ids.join('、')}。` : ''}</span>${again ? '<button type="button" class="again">刷新</button>' : ''}`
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
  const closed = paused ? '现在暂停收稿' : me?.signed_in && me.suspended ? '这个账号停用了，不能交' : ''
  const draft = kept(
    `atelier-${old?.id ?? (lead ? 'lead' : 'tas')}`,
    old
      ? {
          text: old.text ?? '',
          name: old.file?.name ?? '',
          video: old.video ?? '',
          rooms: old.rooms.join('、'),
          gap: old.gap ?? '',
          frames: String(old.frames || ''),
          tried: old.tried?.join('\n') ?? '',
          how: old.how,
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
  const how = (hint: string) => area('how', '一句话说清怎么省的', hint, ' required')
  const by = input('by', '归属', '会写在条目上，比如：名字 with 模型', ' required')
  const press = () => (ME?.signed_in ? '交上去' : '登录以后交')
  const end =
    () => `<p class="sub after">通过以后会公开，连同你的账号名。这里的改动有 AI 参与，别提交到人类 TAS 仓库。</p>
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
      button.textContent = '正在查…'
      try {
        const url = 'submissions' + (old ? '/' + old.id : '')
        const { id } = await ask<{ id: string }>(url, { ...body(), rev: old?.rev }, old ? 'PUT' : 'POST')
        draft.drop()
        void header()
        if (!form.isConnected) return
        visit('#mine-' + id, '交上去了。')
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
  const words = () => ({ how: now.how, by: now.by })

  const intro = paused
    ? `<b>现在暂停收稿，过一阵再来交。</b>${lead ? '' : '可以先在你的浏览器里和官方版比。'}`
    : lead
      ? '还没做成也能交，写清楚哪间房、怎么省，有按键就附一份 .tas。管理员看过才公开。'
      : `先在你的浏览器里和官方版比，点了“交上去”才发出去。${
          INDEX.at_once
            ? '交上来当场用模拟器从头放一遍，一般几秒出结果。放通过就公开，没通过会说死在哪间、差多少，可以马上改了再交。'
            : '交上来会自动用模拟器放一遍，一般几分钟出结果，有时要等几个小时。放通过就公开，没通过再由管理员看。'
        }`
  const head = old
    ? `<p class="crumb"><a href="#mine-${old.id}">‹ 回到这一条</a></p><h1 tabindex="-1">改 ${old.chapter} ${esc(placeName(old.rooms))}</h1>
<p>改好再交，${lead ? '管理员会再看一遍' : '会重新放一遍'}。</p>`
    : `<h1 tabindex="-1">提交</h1><p>${intro}${me?.signed_in ? ' <a href="#mine">看我交的</a>' : ''}</p>`
  const why = old?.reason ? `<p class="alert"><b>退回的原因：</b>${esc(old.reason)}</p>` : ''
  const top = old ? why : tabs(lead)
  const title = old ? '改了再交' : lead ? '提交线索' : '提交'

  if (!lead)
    return {
      title,
      head,
      html: top + zone(old ? '' : WHOLE + '一份只放一处改动。' + TAKEN),
      after() {
        /** `still`: it was there before, so the page stays at its top. */
        const look = (still = false) => {
          const button = $('#drop label')
          button.textContent = '换一份 .tas'
          button.classList.remove('main')
          const name = $('#drop .do .sub')
          name.classList.remove('pc')
          name.textContent = now.name ? `现在是 ${now.name}` : '现在是贴进来的全文'
          const fill = () => {
            $('#fill').innerHTML = closed
              ? `<p class="note"><b>${closed}。</b>${paused ? '过一阵再来交。' : ''}</p>`
              : `<form class="form" novalidate>${how('比如：少走 1 帧就起跳')}${by}${input('video', '录像链接', '可以不填', ' type="url"')}${end()}</form>`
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
    const first = option('', names.length ? '选一间' : '先选哪一份')
    return first + names.map((r) => option(r, r, r === now.rooms)).join('')
  }
  return {
    title,
    head,
    html: `${top}<form class="form" novalidate><fieldset${closed && ' disabled'}><legend class="vh">一条线索</legend>
<div class="g2"><div><label for="f-chapter">哪一份</label><select id="f-chapter" name="chapter" required${old ? ' disabled' : ''}>${choices(now.chapter)}</select></div>
<div><label for="f-rooms">哪间房</label><select id="f-rooms" name="rooms" required>${places()}</select></div></div>
${how('比如：早 1 帧出房时人还低 0.1 像素')}
<div class="g2"><div>${input('gap', '还差多少', '比如：高度差 0.3 像素')}</div><div>${input('frames', '可能省几 f', '可以不填', ' inputmode="numeric"')}</div></div>
${area('tried', '试过什么', '可以不填，一行一条')}
<p class="lb">附一份 .tas <small>可以不附。要整份文件，没做完的那几间留着原来的按键</small></p>
<p class="do" data-field="text" tabindex="-1"><input type="file" id="f-file" class="vh" accept=".tas,.txt,text/plain"><label for="f-file" class="btn">选一份</label><button type="button" id="none">不附了</button><span class="sub" id="has" role="status"></span></p>
${by}${end()}</fieldset></form>`,
    after() {
      const form = $<HTMLFormElement>('.form')
      const file = $<HTMLInputElement>('#f-file')
      const none = $<HTMLButtonElement>('#none')
      /** What goes along. It is not played, only shown. */
      const has = (say = now.text ? `附着 ${now.name || '一份 .tas'}` : '') => {
        $('#has').textContent = say
        none.hidden = !now.text
        file.nextElementSibling!.textContent = now.text ? '换一份' : '选一份'
      }
      has()
      file.onchange = async () => {
        const [f] = file.files!
        file.value = '' // so that the same file can be chosen again once it was put right
        if (!f) return
        if (f.size > LIMITS.file) return has(`${f.name} 太大了，最多 ${LIMITS.file / 1000} KB`)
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
        // What is not a number goes along as it is, so that the server can say so.
        frames: (/^\d+$/.test(now.frames.trim()) ? +now.frames : now.frames.trim() || undefined) as number,
        tried: now.tried.split('\n').filter((t) => t.trim()),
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
  show('<p class="wait">正在和官方版比…</p>', false)
  if (fill && new Blob([text]).size > LIMITS.file)
    return show(
      `<h2>文件太大了</h2><p>最多 ${LIMITS.file / 1000} KB。官方最长的一份也就 36 KB。换一份再试。</p>`,
    )
  try {
    const { chapters } = await known()
    const lines = split(text)
    if (isWhole(lines)) return show(`<h2>这是整局的稿子</h2><p>${WHOLE_RUN}</p>`)
    const which = whichFile(lines, chapters, file)
    const id = of.chapter || which.id
    /** What it is taken for, and the way to say that it is another one. */
    const named = (say: string) => {
      if (!of.pick) return ''
      return `<p class="which"><label for="which">这是</label> <select id="which">${choices(id ?? '', of.chapter ? [] : which.near.slice(id ? 1 : 0))}</select> <span class="sub">${say}</span></p>`
    }
    const listen = () => {
      const pick = box.querySelector<HTMLSelectElement>('#which')
      if (pick) pick.onchange = () => of.pick!(pick.value)
    }
    if (!id && which.near.length) {
      show(
        `<h2>看不出是哪一份</h2>${named('选了才能比。')}<p>这几份的房间差不多，光看文件分不清：${which.near.map(called).join('、')}。</p>`,
      )
      return listen()
    }
    const found = rooms(flat(lines))
    const labels = found.filter((r) => r.id).map((r) => r.id)
    if (!id) {
      const reason = !found.some((r) => r.n)
        ? '里面没有一行按键，多半不是 .tas 文件。'
        : !labels.length
          ? '里面没有房间标记。官方版每间房开头都有一行，比如 <code>#lvl_a-00</code>，网站靠它认是哪一份。'
          : `房间标记（${few(labels)}）和官方的哪一份都对不上。`
      show(
        `<h2>认不出这是哪一份</h2><p>${file ? `<b>${esc(file)}</b>：` : ''}${reason}</p>${named('知道是哪一份，就在这里选。') || ''}<p>不然换一份文件再试。</p>`,
      )
      return listen()
    }
    of.is?.(id)
    const h = await get<HistoryPage>(`history/${id.toLowerCase()}.json${rev()}`)
    const official = await get<TextPage>(`text/${id.toLowerCase()}/${h.now.commit}.json`)
    const uses = [official.lines, ...Object.values(official.reads)].flat().map(command)
    const odd = fill ? [] : strange(lines, [...h.commands, ...uses])
    if (odd.length) {
      const some = odd.slice(0, 3).map(([n, t]) => `第 ${n} 行 <code>${esc(t.slice(0, 60))}</code>`)
      show(`<h2>${id}，里面有官方版没用过的指令</h2>
<p>${some.join('，')}${odd.length > 3 ? `，一共 ${odd.length} 行` : ''}。</p>
<p>有的指令能让游戏执行代码，所以只认官方文件里出现过的。去掉这几行再试。</p>`)
      return
    }
    const now = rooms(flat(official.lines, official.reads, official.path))
    const [html, fine] = fill ? await judge(id, text, h, now, official) : verdict(id, text, h, now, official)
    if (late()) return
    show(named(of.chapter ? '你选的。' : '照房间和按键认出来的，不对就改。') + html)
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
                name: `${nameOf(from!, h)}（${from!.frames} 帧）`,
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
            {
              ...way,
              id: 'official',
              name: '官方版',
              raw: was.get(r.id)!.raw,
              first: was.get(r.id)!.line,
            },
            ...collected(r.id),
            { ...way, id: 'new', name: '你这份', raw: r.raw, first: r.line },
          ],
          against: there.has(r.id) ? 'on' : undefined,
        })),
        { chapter: id, fresh: true },
      )
    }
  } catch {
    show('<h2>没比成</h2><p>官方版的数据没取到。检查一下网络，再选一次文件。</p>')
  }
}
/** What is on the site already of what a file changes. */
function already(id: string, h: HistoryPage, yours: Room[]) {
  const mine = yours.map((r) => r.id)
  const ours = new Map(h.ours)
  const twin = (r: { id: string; h: string }) =>
    h.entries.find((e) => e.after.some(([a, b]) => a === r.id && b === r.h)) ??
    (ours.get(r.id) === r.h ? h.entries.find((e) => e.after.some(([a]) => a === r.id)) : undefined)
  const twins = yours.flatMap((r) => (twin(r) ? [[r.id, twin(r)!.id]] : []))
  const fresh = mine.filter((r) => !twins.some(([t]) => t === r))
  const near = of(id).filter((e) => e.status !== 'lead' && e.rooms.some((r) => fresh.includes(r)))
  const same = mine.length > 0 && !fresh.length
  const theSame = twins.length
    ? `${same ? '' : '其中 '}${twins.map(([r, e]) => `${room(r)} 和已经收的 ${link(e)} 按键一模一样`).join('；')}。`
    : ''
  const others = near.length
    ? `${near.map((e) => `${link(e.id)}（-${e.frames}f）`).join('、')} 已经收过一种改法，按键和你的不一样。`
    : ''
  return { fresh, same, know: theSame + others }
}
const timingOf = (h: HistoryPage) => (h.now.kind === '文件计时' ? 'FileTime' : 'ChapterTime')
const DIFF = '<h2 class="far">你改了什么</h2><div id="cmp"></div>'

/** What the server would say to a file, as far as this browser can tell, in the order it looks. */
async function judge(
  id: string,
  text: string,
  h: HistoryPage,
  now: Room[],
  official: TextPage,
): Promise<[html: string, fine: boolean]> {
  const k = check(text, { rooms: now, ...h.now }, h.history, official.reads, h.collected)
  const { base, time: t, from } = k
  const answer = (fine: boolean, title: string, ...say: string[]): [string, boolean] => [
    `<h2>${id}，${title}</h2>${say.map((s) => s && `<p>${s}</p>`).join('')}${fine ? '<div id="fill"></div>' : ''}${base && k.yours.length ? DIFF : ''}`,
    fine,
  ]
  const no = (title: string, ...say: string[]) => answer(false, title, ...say)
  if (!base) return no('认不出改自哪一版', '和官方的哪一版都差太多。在官方版或者收录版上改，再来交。')
  if (!h.now.time)
    return no(
      '官方没写计时',
      `官方的 ${id} 没写计时，比不出省了几帧。`,
      '先交一条<a href="#submit-lead">线索</a>，说清楚怎么省的。',
    )
  const current = base.commit === h.now.commit
  const made = current ? official : await get<TextPage>(`text/${id.toLowerCase()}/${base.commit}.json`)
  const odd = forbidden(split(text), made, made.path)
  if (odd.length) {
    const show = ([n, line]: [number, string]) => {
      if (HIDDEN.test(line)) return `第 ${n} 行有看不见的字符`
      if (line.length > LIMITS.line) return `第 ${n} 行太长，一行最多 ${LIMITS.line} 个字`
      return `第 ${n} 行${line.startsWith('***') ? '是断点' : ` <code>${esc(line.slice(0, 60))}</code>`}`
    }
    return no(
      '里面有不能收的行',
      `${odd.slice(0, 3).map(show).join('，')}${odd.length > 3 ? `，一共 ${odd.length} 行` : ''}。`,
      '删掉再来交。只收按键、注释和你改的那一版官方文件里有的指令。',
    )
  }

  const was = from ? new Map(from.rooms) : base.rooms
  const names = (list: string[]) => few(list.map((r) => r || '开头'), 12) // prettier-ignore
  const order = [...was.keys()]
  const lost = order.filter((r) => !k.rooms.some((x) => x.id === r))
  const more = k.rooms.filter((r) => !was.has(r.id)).map((r) => r.id)
  if (lost.length || k.rooms.some((r, i) => r.id !== order[i])) {
    const what = [lost.length ? `少了 ${names(lost)}` : '', more.length ? `多了 ${names(more)}` : '']
    return no(
      `房间和${from ? '收录版' : '官方版'}对不上`,
      `${what.filter(Boolean).join('，') || '先后次序不一样'}。要交整份文件。`,
      '走的房间要是真的不一样，先交一条<a href="#submit-lead">线索</a>说清楚。',
    )
  }
  const changed = k.rooms.filter((r) => was.get(r.id) !== r.h).map((r) => r.id)
  if (!changed.length)
    return from
      ? no('这些已经收过了', '和收录版一模一样，一间都没改。换一份改过的再来。')
      : no('没有改动', '按键和官方版一样，一间都没改。换一份改过的再来。')
  const what = `改了 ${changed.length} 间：${names(changed)}。`
  const most = mostOf(id).rooms
  if (changed.length > most)
    return no('改得太多了', `${what}最多 ${most} 间。一份只收一处，改了几处就分几份交。`)
  if (isDashless(id)) {
    const fine = new Set(now.filter(dashes).map((r) => r.id))
    const pressed = k.rooms.filter((r) => changed.includes(r.id) && dashes(r) && !fine.has(r.id))
    if (pressed.length)
      return no('这一份是无冲的', `${names(pressed.map((r) => r.id))} 里按了冲刺键，官方版这里没有。`)
  }

  const timing = timingOf(h)
  if (!t)
    return no(
      '看不出省了几帧',
      `${what}文件里没有 ${timing} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来交。`,
    )
  if (base.frames === null)
    return no('看不出省了几帧', '你改的那一版官方文件没写计时。搬到现在的官方版上，再来交。')
  const before = from?.frames ?? (current ? h.now.played : undefined) ?? base.frames
  const which = from ? nameOf(from, h) : current ? '官方版' : '你改的那一版'
  const say = `你这份 ${t.time}（${t.frames} 帧），${which} ${clock(before)}（${before} 帧）。`
  const saved = before - t.frames
  if (t.time !== clock(t.frames) || saved > LIMITS.frames || saved > before / 2)
    return no('计时那一行不对', say, `在 CelesteTAS 里重新跑一遍，让它自己写 ${timing} 那一行，再来交。`)
  if (saved <= 0)
    return no(
      '没有省帧',
      `${say}${saved < 0 ? `慢了 ${-saved} 帧。` : '一样快。'}${what}`,
      `要是其实省了，先在 CelesteTAS 里从头跑到尾一遍，让文件末尾 ${timing} 那一行更新，再来交。`,
    )
  const today = new Map(now.map((r) => [r.id, r.h]))
  if (k.yours.every((r) => today.get(r.id) === r.h))
    return no('官方版已经有了', '现在的官方版就是这样按的，不用再交。')
  const moved = changed.filter((r) => k.moved.includes(r))
  if (moved.length)
    return no(
      '要先搬到现在的官方版上',
      `${from ? '你改的那份收录版，底下' : '你改的'}是 ${date(base.date)} 的官方版，${names(moved)} 官方后来也改过。把你的改动搬过去，再来交。`,
    )
  const { same, know } = already(id, h, k.yours)
  if (same) return no(`这${changed.length > 1 ? '些' : '处'}已经收过了`, say + what, know)
  const on = from ? madeOn(from, t, base, h) : ''
  const old =
    k.moved.length && !from
      ? `你是在 ${date(base.date)} 的官方版上改的，官方后来没动过${changed.length > 1 ? '这几间' : '这间'}，照样能交。`
      : ''
  const look = isNoGlitch(id) ? '这一份放通过了还不会公开：用没用大漏洞，要管理员看过。' : ''
  return answer(true, `快 ${saved} 帧`, say + what, on, old, know, look)
}

/** Ours can have become a better one since. */
const nameOf = (on: Collected, h: HistoryPage) => (on.sha === h.collected[0].sha ? '收录版' : '以前的收录版')
/** Of a file that was made on ours only what is new counts. */
const madeOn = (on: Collected, t: Timing, base: { frames: number | null }, h: HistoryPage) =>
  `<b>你是在${nameOf(on, h)}（${on.frames} 帧）上改的</b>，整份 ${t.frames} 帧${base.frames === null ? '' : `，比官方版快 ${base.frames - t.frames} 帧`}。` +
  `列出来只算你新改的这几间、新快的 ${on.frames - t.frames} 帧，收录版原来就有的不算。` +
  (on.sha === h.collected[0].sha ? '' : `现在的收录版已经是 ${h.collected[0].frames} 帧了，照样能交。`)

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
  const { fresh, same, know } = already(id, h, k.yours)
  const t = k.time
  if (!h.now.time) return [`<h2>${id}，官方没写计时</h2><p>比不出省了几帧。</p>${mine.length ? DIFF : ''}`]
  const on = k.from
  const what = on ? nameOf(on, h) : '官方版'
  const against = on ?? h.now
  const saved = t && against.frames !== null ? against.frames - t.frames : 0
  const say = t ? `你这份 ${t.time}（${t.frames} 帧），${what} ${against.time}（${against.frames} 帧）。` : ''
  const changed = mine.length
    ? `改了 ${mine.length} 间：${few(mine, 12)}。`
    : `按键和${what}一样，一间都没改。`
  const timing = timingOf(h)
  const diff = mine.length ? DIFF : ''
  const good = '<p class="note"><b>现在不收。</b>开放以后，再写一句怎么省的、留个名字，就能交。</p>'
  const base = k.current || on ? null : k.base
  if (base) {
    const gain = t && base.frames ? base.frames - t.frames : 0
    const clash = mine.filter((r) => k.moved.includes(r))
    const move = clash.length
      ? `其中 ${few(clash)} 官方后来也改过，要在新版上重新对。`
      : `${mine.length > 1 ? '这几间' : '这间'}官方后来没动过，把你的按键搬到现在的官方版就行。`
    return [
      `<h2>${id}，改的不是现在的官方版</h2>
<p>你是在 <b>${date(base.date)}</b> 的官方版上改的，现在的官方版是 <b>${date(h.now.date)}</b>，中间官方又改过 ${k.moved.length} 间：${few(k.moved, 10)}。</p>
${mine.length ? `<p>${changed}${gain > 0 ? `比你改的那一版快 ${gain} 帧。` : ''}${move}</p>` : '<p>你自己没有改动，这就是那时候的官方版。</p>'}
${know ? `<p>${know}</p>` : ''}
${t && k.saved! < 0 ? `<p class="sub">整份 ${t.time}，比现在的官方版 ${h.now.time} 慢，是因为改的那一版旧。</p>` : ''}
${fresh.length && gain > 0 ? good : ''}${diff}`,
    ]
  }
  if (same)
    return [
      `<h2>${id}，这${mine.length > 1 ? '些' : '处'}已经收过了</h2><p>${say}${changed}</p><p>${know}</p>${diff}`,
    ]
  if (!t)
    return [
      `<h2>${id}，看不出省了几帧</h2><p>${changed}文件里没有 ${timing} 那一行。在 CelesteTAS 里从头跑到尾一遍，它会自己写上，再来比。</p>${diff}`,
    ]
  if (saved <= 0)
    return [
      `<h2>${id}，没有省帧</h2><p>${say}${saved < 0 ? `慢了 ${-saved} 帧。` : '一样快。'}${changed}</p>
<p>${mine.length ? `要是其实省了，先在 CelesteTAS 里从头跑到尾一遍，让文件末尾 ${timing} 那一行更新，再来比。` : '换一份改过的再来。'}</p>${diff}`,
    ]
  return [
    `<h2>${id}，快 ${saved} 帧</h2><p>${say}${on && t ? madeOn(on, t, k.base!, h) : '改自现在的官方版。'}</p>
<p>${changed}${k.lost.length ? `少了 ${few(k.lost)}。` : ''}${know}</p>${good}${diff}`,
  ]
}
