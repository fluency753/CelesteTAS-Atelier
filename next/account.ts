// Signing in, signing up, the account, and the corner of the header that says who is signed in. A password
// or a recovery code is only ever on the page: not in an address, not in storage, not in a log.
import { ME, Refused, ask, whoami } from './ask.js'
import { LIMITS } from './desk.js'
import { $, INDEX, about, did, esc, place, type Html } from './parts.js'
import { t } from './words.js'

/* ---------- where it goes on afterwards ---------- */
const DOOR = /^#(?:login|register|recover)\b/
let back = '#home'
/** The page that is open. It is where somebody goes back to who signs in next. */
export function passing(h: string) {
  if (!DOOR.test(h)) back = h
}
/** To the page to sign in, and from there back to `to`. */
export function signIn(to = place()) {
  passing(to)
  location.hash = '#login'
}
/** Shows the page that is open once more, from its top, or another one in its place in the history. */
let open = (_to?: string) => {}
export const wire = (show: (to?: string) => void) => {
  open = show
}
/** Draws the page that is open anew. */
export const again = () => open()
/** Pages that ask for it show the form at their own address. */
const goOn = () => open(DOOR.test(location.hash) ? back : undefined)

/* ---------- the corner at the top right ---------- */
let asked = false
/** Who is signed in, and how much waits for them. What they just did may have changed that, so the server is
 *  asked again, unless `anew` is false. */
export async function header(anew = true) {
  if (INDEX.desk && anew) {
    await whoami()
    asked = true
  }
  const a = $<HTMLAnchorElement>('#who')
  a.hidden = !INDEX.desk || !asked
  if (a.hidden) return
  const me = ME?.signed_in ? ME : null
  const { returned = 0, waiting = 0, asks = 0 } = me && !me.suspended ? me : {}
  const say = [
    returned && t`${returned} 条被退回`,
    waiting && t`${waiting} 条等着审`,
    asks && t`${asks} 份申请等着看`,
  ].filter(Boolean)
  const todo = say.length
    ? `<i aria-hidden="true">${returned + waiting + asks}</i><span class="vh">${t`，${say.join(t`，`)}`}</span>`
    : ''
  a.href = me ? about(me.name) : '#login'
  a.innerHTML = me ? `<b>${esc(me.name)}</b>${todo}` : t`登录`
  a.setAttribute(
    'aria-current',
    me && [about(me.name), '#mine'].includes(place().split('/')[0]) ? 'page' : 'false',
  )
}

/* ---------- forms ---------- */
type Values = Record<string, string>
const LETTERS = t`只能用文字、数字、_ 和 -`
const [SHORTEST, LONGEST] = LIMITS.name
const long = (s: string) => [...s].length
/** What is wrong with a field, before anything is sent. The server has the same rules. */
const WRONG: Record<string, (value: string, all: Values) => string | false> = {
  username: (v) =>
    !/^[\p{L}\p{N}_-]{3,32}$/u.test(v.trim().normalize('NFKC').toLowerCase()) &&
    t`用户名要 3 到 32 个字，${LETTERS}。`,
  current: (v) => !v && t`密码没填。`,
  proof: (v) => !v && t`密码没填。`,
  password: (v) => {
    if (!v) return t`密码没填。`
    return v.length > 256 && t`密码最长 256 位。`
  },
  again: (v, all) => v !== all.password && t`两遍不一样。`,
  recovery_code: (v) => !v.trim() && t`恢复码没填。`,
  name: (v, all) => {
    const name = v.trim().normalize('NFKC')
    if (!name && 'again' in all) return false // signing up: the site makes one up
    const fine = /^[\p{L}\p{N}_-]+$/u.test(name) && long(name) >= SHORTEST && long(name) <= LONGEST
    return !fine && t`名字要 ${SHORTEST} 到 ${LONGEST} 个字，${LETTERS}。`
  },
  token: (v) => {
    const n = long(v.trim())
    return !n ? t`没写给谁用。` : n > LIMITS.token[1] && t`最多 ${LIMITS.token[1]} 个字，现在有 ${n} 个。`
  },
}
const AUTOCOMPLETE = {
  username: 'username',
  current: 'current-password',
  /** The same in a second form on one page: a label finds its field by a name that is there once. */
  proof: 'current-password',
  password: 'new-password',
  again: 'new-password',
  recovery_code: 'off',
  name: 'nickname',
  token: 'off',
}
/** Said beside a new password. Any will do. */
const SHORT = t`多长都行，太短容易被猜到。`
/** Taken along from one form to the next. */
let username = ''
export function field(name: keyof typeof AUTOCOMPLETE, label: string, hint = '', value = '') {
  const auto = AUTOCOMPLETE[name]
  const secret = auto.endsWith('password')
  const input = `<input id="f-${name}" name="${name}" autocomplete="${auto}" autocapitalize="none" spellcheck="false" aria-describedby="h-${name} e-${name}" ${secret ? 'type="password"' : `value="${esc(value)}"`}>`
  return `<div class="fld"><label for="f-${name}">${label}</label><p class="sub" id="h-${name}">${hint}</p>
${secret ? `<div class="pw">${input}<button type="button"><span>${t`显示`}</span><span class="vh">${t`密码`}</span></button></div>` : input}
<p class="err" id="e-${name}" role="alert"></p></div>`
}
/** Without `post` a browser that sends it by itself would write the password into the address. */
export const form = (id: string, fields: string[], button: string, beside = '', above = '') =>
  `<form class="form acc" id="${id}" method="post" novalidate><div class="fs${fields.length > 2 ? ' pairs' : ''}">${fields.join('')}</div>${above}<p class="err whole" role="alert"></p>
<p class="do"><button class="main">${button}</button>${beside}</p></form>`
/** `send` gets what was typed, and says true when the form stays. `means`: what a code of the server says
 *  in this form, and under which field. */
export function onSend(
  id: string,
  send: (all: Values) => Promise<unknown>,
  means: Record<string, [field: string, say: string]> = {},
) {
  const f = $<HTMLFormElement>('#' + id)
  const button = f.querySelector<HTMLButtonElement>('.main')!
  const label = button.textContent!
  const input = (name = '') => f.querySelector<HTMLInputElement>(`input[name="${name}"]`)
  /** Under the field, or under all of them when it has no place of its own. */
  const say = (text: string, name = '') => {
    input(name)?.setAttribute('aria-invalid', String(!!text))
    ;(f.querySelector('#e-' + (name || 'none')) ?? f.querySelector('.whole')!).textContent = text
  }
  const show = (b: Element, open: boolean) => {
    b.firstElementChild!.textContent = open ? t`隐藏` : t`显示`
    ;(b.previousElementSibling as HTMLInputElement).type = open ? 'text' : 'password'
  }
  f.onclick = (e) => {
    const b = (e.target as Element).closest('.pw button')
    if (b) show(b, b.firstElementChild!.textContent === '显示')
  }
  f.oninput = (e) => {
    const { name, value } = e.target as HTMLInputElement
    if (name === 'username') username = value
    say('', name)
  }
  f.onsubmit = async (e) => {
    e.preventDefault()
    if (button.disabled) return
    const all = Object.fromEntries(new FormData(f)) as Values
    say('')
    did('')
    const wrong = Object.keys(all).filter((name) => {
      const text = WRONG[name]?.(all[name], all) || ''
      say(text, name)
      return text
    })
    if (wrong.length) return input(wrong[0])!.focus()
    // As plain text a browser would remember them.
    for (const b of f.querySelectorAll('.pw button')) show(b, false)
    button.disabled = true
    button.textContent = t`正在${label}…`
    const free = () => {
      button.disabled = false
      button.textContent = label
    }
    try {
      if (!(await send(all))) return
      free()
      button.focus()
    } catch (e) {
      free()
      if (!(e instanceof Refused)) throw e
      if (e.status === 401) void header()
      const [name, text] = means[e.code] ?? [e.field, e.say]
      say(text, name)
      ;(input(name) ?? button).focus()
    }
  }
}
const password = (mode: string, all: Record<string, string | true>) =>
  ask<{ recovery_code: string }>('/api/auth/password', { mode, ...all }).catch((e) => {
    // Too long since the last sign-in with Discord: the page says how to go on.
    if (e instanceof Refused && e.code === 'REAUTH_REQUIRED') open()
    throw e
  })

/* ---------- what is shown only once ---------- */
/** The page with a recovery code or a token that was just handed out. Nobody can show it again, so it stands
 *  before every other page until the reader says that it is kept. */
export let unsaved: (() => Html) | null = null
export function handOut(code: string, title: string, say: string, what: string, about: string) {
  unsaved = () => ({
    title,
    head: `<h1 tabindex="-1">${title}</h1><p>${say}</p>`,
    html: `<section class="form acc"><h2>${t`先存好${what}`}</h2>
<p><b>${t`只显示这一次。`}</b>${about}</p>
<p class="code" id="code">${esc(code)}</p>
<p class="do"><button class="main" data-copytext="#code">${t`复制${what}`}</button><button id="kept">${t`存好了`}</button><span class="sub" role="status" id="did"></span></p></section>`,
    after() {
      $('#kept').onclick = () => {
        unsaved = onbeforeunload = null
        goOn()
      }
    },
  })
  onbeforeunload = (e) => e.preventDefault()
  username = ''
  open()
}
const recovery = (code: string, title: string, say: string, user = '') =>
  handOut(
    code,
    title,
    say,
    t`恢复码`,
    t`忘了密码，只能靠它换新的。找回时还要填用户名${user && t`（<b>${esc(user)}</b>）`}，一起存好。`,
  )

/* ---------- the pages ---------- */
const already = (name: string): Html => ({
  title: t`登录`,
  head: `<h1 tabindex="-1">${t`已经登录了`}</h1><p>${t`现在是 <b>${esc(name)}</b>。要换账号，先在账号页退出。`}</p>`,
  html: `<p class="do">${t`<a class="btn main" href="${esc(back)}">${back === '#home' ? t`去首页` : t`回刚才那一页`}</a><a class="btn" href="#me">账号</a>`}</p>`,
})
const FAILED = new Map([
  ['cancelled', t`在 Discord 那边取消了，没有登录。`],
  ['state_mismatch', t`等太久了，或者开了两个登录窗口。再点一次。`],
])
/** `why` and `to` come from the address: why it did not work with Discord, and the page to go back to. */
export async function login(why?: string, to?: string): Promise<Html> {
  if (to) passing('#' + to)
  const me = await whoami(true)
  if (!me) throw Error('no answer')
  if (me.signed_in) return already(me.name)
  const failed = FAILED.get(why!) ?? t`Discord 登录现在用不了。过一会儿再试，或者用用户名和密码。`
  const discord = `<section class="form acc"><p class="do"><a class="btn main" href="/api/next/login?to=${encodeURIComponent(back.slice(1))}">${t`用 Discord 登录`}</a></p>
<p class="sub">${t`第一次用会新建一个号，只存你的 Discord 编号的哈希，不存用户名和邮箱。已经有用户名和密码的，还是用用户名登录，不然会变成两个号，要到账号页再并到一起。`}</p></section>`
  const example = (one: { id: string; is: string }) =>
    `<button data-try="${esc(one.id)}">${esc(one.id)} <small>${one.is === 'reviewer' ? t`管理员` : t`普通用户`}</small></button>`
  return {
    title: t`登录`,
    head: `<h1 tabindex="-1">${t`登录`}</h1><p>${t`登录以后才能交东西，旧版的账号直接能用。只是看，不用登录。`}</p>`,
    html: `${why ? `<p class="alert" role="alert">${failed}</p>` : ''}<div class="doors">${me.discord ? discord : ''}
${form(
  'login',
  [field('username', t`用户名`, '', username), field('current', t`密码`)],
  t`登录`,
  t`<a href="#register">注册一个</a><a href="#recover">忘了密码</a>`,
)}
${me.try ? `<section class="form acc"><h2>${t`示例身份`}</h2><p class="sub">${t`只在这台电脑上有。`}</p><p class="do">${me.try.map(example).join('')}</p></section>` : ''}</div>`,
    after() {
      const enter = async () => {
        username = ''
        await header()
        goOn()
      }
      onSend(
        'login',
        async ({ username, current }) => {
          await password('login', { username, password: current })
          await enter()
        },
        { BAD_CREDENTIALS: ['current', t`用户名或者密码不对。`] },
      )
      if (import.meta.env.DEV)
        for (const b of document.querySelectorAll<HTMLElement>('[data-try]'))
          b.onclick = () => ask('/api/auth/local', { id: b.dataset.try }).then(enter)
    },
  }
}
export async function register(): Promise<Html> {
  const me = await whoami()
  if (me?.signed_in) return already(me.name)
  return {
    title: t`注册`,
    head: `<h1 tabindex="-1">${t`注册`}</h1><p>${t`不用邮箱，有用户名和密码就行。`}</p>`,
    html: form(
      'register',
      [
        field('username', t`用户名`, t`只用来登录，别人看不到。3 到 32 个字，${LETTERS}。`, username),
        field(
          'name',
          t`别人看到的名字`,
          t`写在你交的东西上，以后也能改。最好别和用户名一样。空着就由网站编一个。`,
        ),
        field('password', t`密码`, SHORT),
        field('again', t`再输一遍`),
      ],
      t`注册`,
      `<a href="#login">${t`已经有了，去登录`}</a>`,
      `<p class="note">${t`<b>存了什么。</b>名字、注册时间和交的东西照原样存。用户名、恢复码和 IP 只存哈希，IP 只用来限次数。密码加盐用 scrypt 算过再存。不存邮箱。交的东西撤回以后从库里删掉，备份里还会留一阵。账号能在账号设置里自己注销。`}</p>`,
    ),
    after() {
      onSend(
        'register',
        async ({ username, password: secret, name }) => {
          const { recovery_code } = await password('register', { username, password: secret })
          const failed = !name.trim()
            ? t`名字空着`
            : await ask('me', { name }).then(
                () => '',
                (e: Refused) => (e.code === 'NAME_TAKEN' ? t`“${name}”这个名字有人用了` : t`名字没有改成`),
              )
          await header()
          const now = `<b>${esc(ME?.signed_in ? ME.name : name)}</b>`
          const say = failed ? t`${esc(failed)}，先叫 ${now}，去账号页能改。` : t`别人看到的名字是 ${now}。`
          recovery(recovery_code, t`注册好了`, say, username)
        },
        { LOGIN_UNAVAILABLE: ['username', t`这个用户名有人用了，换一个。`] },
      )
    },
  }
}
export async function recover(): Promise<Html> {
  const me = await whoami()
  if (me?.signed_in) return already(me.name)
  return {
    title: t`找回密码`,
    head: `<h1 tabindex="-1">${t`找回密码`}</h1><p>${t`要用恢复码：注册时给的，改过密码就用最近一次给的那个。`}</p>`,
    html: form(
      'recover',
      [
        field('username', t`用户名`, '', username),
        field('recovery_code', t`恢复码`),
        field('password', t`新密码`, SHORT),
        field('again', t`再输一遍`),
      ],
      t`换密码`,
      `<a href="#login">${t`想起来了，去登录`}</a>`,
    ),
    after() {
      onSend(
        'recover',
        async ({ username, recovery_code: old, password: secret }) => {
          const { recovery_code } = await password('recover', {
            username,
            recovery_code: old,
            password: secret,
          })
          await header()
          const say = t`旧的恢复码作废了，别处的登录都退出了，给程序用的令牌也作废了。`
          recovery(recovery_code, t`密码换好了`, say, username)
        },
        { BAD_CREDENTIALS: ['recovery_code', t`用户名或者恢复码不对。`] },
      )
    },
  }
}

/* ---------- a user name for somebody who came by Discord ---------- */
const crumb = `<p class="crumb"><a href="#me">${t`‹ 账号`}</a></p>`
/** Adding a password, or joining the account to one that has a password already. Both need a sign-in with
 *  Discord that is not older than ten minutes, to know that it is still the same person. */
export async function second(join: boolean): Promise<Html> {
  const me = await whoami()
  if (!me?.signed_in) return login()
  const title = join ? t`两个号并到一起` : t`加上用户名和密码`
  const page = (say: string, html: string, after?: () => void): Html => ({
    title,
    head: `${crumb}<h1 tabindex="-1">${title}</h1><p>${say}</p>`,
    html,
    after,
  })
  if (me.password || me.suspended)
    return page(
      me.suspended
        ? t`这个账号停用了，不能改。`
        : join
          ? t`现在用的是有用户名的号。要在用 Discord 登录的那个号里并：退出，用 Discord 登录，再到账号页来。`
          : t`这个号已经有用户名和密码了。`,
      `<p><a class="btn" href="#me">${t`回账号页`}</a></p>`,
    )
  if (!me.fresh)
    return page(
      t`先用 Discord 再登录一次，确认是你本人。之后十分钟内能办。`,
      `<p><a class="btn main" href="/api/next/login?to=me-${join ? 'join' : 'password'}">${t`用 Discord 再登录一次`}</a></p>`,
    )
  if (!join)
    return page(
      t`以后用 Discord，或者用用户名和密码，都能登录。`,
      form(
        'link',
        [
          field('username', t`用户名`, t`只用来登录，别人看不到。3 到 32 个字，${LETTERS}。`, username),
          field('password', t`密码`, SHORT),
          field('again', t`再输一遍`),
        ],
        t`加上`,
      ),
      () =>
        onSend(
          'link',
          async ({ username, password: secret }) => {
            const { recovery_code } = await password('link', { username, password: secret })
            await header()
            recovery(recovery_code, t`加好了`, t`用户名和密码也能登录了。`, username)
          },
          {
            LOGIN_UNAVAILABLE: [
              'username',
              t`这个用户名有人用了。是你自己的号的话，回账号页，把两个号并到一起。`,
            ],
          },
        ),
    )
  const keep = (value: string, text: string, checked = '') =>
    `<label><input type="radio" name="keep" value="${value}"${checked}> ${text}</label>`
  return page(
    t`现在这个是 <b>${esc(me.name)}</b>。并完以后只剩一个号，用 Discord，或者用用户名和密码，都能登录。`,
    form(
      'merge',
      [field('username', t`另一个号的用户名`), field('current', t`另一个号的密码`)],
      t`并到一起`,
      '<span class="sub" role="status" id="did"></span>',
      `<fieldset class="keep"><legend>${t`留哪个号`}</legend>${keep('password', t`用户名登录的那个`, ' checked')}${keep('discord', t`现在这个`)}</fieldset>
<p class="sub">${t`不留的那个会停用。它要是空的：没建过令牌，没在旧版投过稿、评过价，管理员也没给它开过权限。在这里交过的东西会跟着走。`}</p>`,
    ),
    () => {
      let asked = 0
      onSend(
        'merge',
        async ({ username, current, keep }) => {
          if (Date.now() - asked > 60e3) {
            asked = Date.now()
            did(t`不留的那个号会停用，以后不能再分开。再点一次就并。`)
            return true
          }
          asked = 0
          await password('merge', { username, password: current, keep, confirm: true })
          await header()
          open('#me')
        },
        {
          BAD_CREDENTIALS: ['current', t`用户名或者密码不对。`],
          ALREADY_LINKED: ['', t`那个号已经连着另一个 Discord，或者停用了，并不了。`],
          ACCOUNT_NOT_EMPTY: ['', t`不留的那个号不是空的。换成留那个号，或者两个都留着。`],
        },
      )
    },
  )
}

export async function account(): Promise<Html> {
  const me = await whoami()
  if (!me?.signed_in) return login()
  const made = me.named ? '' : `<span id="made">${t`现在这个是网站编的，换成你想用的。`}</span>`
  const rename = form(
    'rename',
    [
      field(
        'name',
        t`别人看到的名字`,
        t`${made}${SHORTEST} 到 ${LONGEST} 个字，${LETTERS}。交过的东西上还是当时的名字。`,
        me.name,
      ),
    ],
    t`改名`,
    '<span class="sub" role="status" id="did"></span>',
  )
  const change = form(
    'change',
    [field('current', t`现在的密码`), field('password', t`新密码`, SHORT), field('again', t`再输一遍`)],
    t`换密码`,
    `<span class="sub">${t`会给一个新的恢复码，旧的作废，别处的登录都退出。`}</span>`,
  )
  const more = me.password
    ? me.discord
      ? ''
      : `<p class="sub after">${t`想用 Discord 也能登录：退出，用 Discord 登录一次，再到账号页把两个号并到一起。`}</p>`
    : `<section class="form acc"><h2>${t`用户名和密码`}</h2>
<p class="sub">${t`这个号只能用 Discord 登录。可以给它加上用户名和密码；已经另有一个号是用户名登录的，可以并到一起。`}</p>
<p class="do">${t`<a class="btn" href="#me-password">加上用户名和密码</a><a class="btn" href="#me-join">把两个号并到一起</a>`}</p></section>`
  // Whoever has no password shows with Discord that it is still them.
  const known = me.password || me.fresh
  const close = `<details class="asking"><summary class="btn">${t`注销账号`}</summary>${
    known
      ? form(
          'close',
          me.password ? [field('proof', t`密码`)] : [],
          t`注销`,
          '<span class="sub" role="status" id="closing"></span>',
          `<p class="sub">${t`注销以后登录不了，找不回来，令牌全部作废，名字、用户名、密码和 Discord 编号的哈希都删掉。还在等审和被退回的一起删。已经进列表的留着，上面还写着你当时的名字；不想留，先一条一条撤回。`}</p>`,
        )
      : `<section class="form acc"><p class="sub">${t`先用 Discord 再登录一次，确认是你本人，十分钟内回来注销。`}</p><p class="do"><a class="btn" href="/api/next/login?to=me">${t`用 Discord 再登录一次`}</a></p></section>`
  }</details>`
  return {
    title: t`账号设置`,
    head: `<p class="crumb"><a href="#mine">${t`‹ 我的主页`}</a></p><h1 tabindex="-1">${t`账号设置`}</h1><p>${t`现在是 <b id="now">${esc(me.name)}</b>${me.reviewer ? t`，管理员` : ''}。`}</p>`,
    html: `${me.suspended ? `<p class="alert">${t`<b>这个账号停用了。</b>只能看，不能交，也不能改名字和密码。`}</p>` : ''}
${me.suspended ? '' : rename + (me.password ? change : '') + more}
<p class="do after leave"><button id="out">${t`退出登录`}</button><span class="err" role="alert"></span></p>
${me.suspended || me.keeper ? '' : close}`,
    after() {
      const out = $<HTMLButtonElement>('#out')
      out.onclick = async () => {
        out.disabled = true
        try {
          await ask('/api/auth/logout', {})
          await header()
          open('#home')
        } catch (e) {
          out.disabled = false
          out.nextElementSibling!.textContent = (e as Refused).say
        }
      }
      if (me.suspended) return
      onSend(
        'rename',
        async ({ name }) => {
          await ask('me', { name })
          await header()
          if (ME?.signed_in) $('#now')?.replaceChildren(ME.name)
          document.querySelector('#made')?.remove()
          did(t`改好了。`)
          return true
        },
        { AUTH_REQUIRED: ['', t`登录过期了，重新登录一下。`] },
      )
      if (known && !me.keeper) {
        let sure = 0
        onSend(
          'close',
          async ({ proof }) => {
            // The second click of a double click is not an answer.
            if (Date.now() - sure > 60e3 || Date.now() - sure < 600) {
              if (Date.now() - sure > 60e3) sure = Date.now()
              $('#closing').textContent = t`注销以后找不回来。再点一次就注销。`
              return true
            }
            await ask('me/close', { password: proof, confirm: true })
            await header()
            open('#home')
          },
          { BAD_CREDENTIALS: ['proof', t`密码不对。`] },
        )
      }
      if (!me.password) return
      onSend(
        'change',
        async ({ current, password: secret }) => {
          const { recovery_code } = await password('change', { current_password: current, password: secret })
          await header()
          recovery(recovery_code, t`密码换好了`, t`旧的恢复码作废了，别处的登录都退出了。`)
        },
        { BAD_CREDENTIALS: ['current', t`现在的密码不对。`] },
      )
    },
  }
}
