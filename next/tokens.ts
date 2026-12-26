// Tokens: they let a program send things in for whoever made them, and do nothing else.
import { field, form, handOut, login, onSend } from './account.js'
import { Refused, ask, whoami } from './ask.js'
import type { NewToken, Token, Tokens } from './desk.js'
import { $, date, did, empty, esc, type Html } from './parts.js'
import { t } from './words.js'

const DAYS: [number, string][] = [
  [30, t`30 天`],
  [90, t`90 天`],
  [365, t`一年`],
]
const over = (one: Token) => Date.parse(one.expires) <= Date.now()
const row = (
  one: Token,
) => `<li><span class="r"><b>${esc(one.name)}</b> <code>${esc(one.prefix)}…</code></span>
<span class="sub">${t`${date(one.made)} 建的，${over(one) ? t`已经失效` : t`${date(one.expires)} 失效`}`}</span>
<button data-id="${esc(one.id)}" aria-label="${t`撤销 ${esc(one.name)}`}">${t`撤销`}</button></li>`

export async function tokens(): Promise<Html> {
  const me = await whoami()
  if (!me?.signed_in) return login()
  const { items } = await ask<Tokens>('tokens.json')
  const days = `<div class="fld"><label for="f-days">${t`多久以后失效`}</label><p class="sub">${t`到时候要重新建一个。`}</p>
<select id="f-days" name="days">${DAYS.map(([n, text]) => `<option value="${n}">${text}</option>`).join('')}</select>
<p class="err" id="e-days" role="alert"></p></div>`
  return {
    title: t`令牌`,
    head: `<p class="crumb"><a href="#mine">${t`‹ 我的主页`}</a></p><h1 tabindex="-1">${t`令牌`}</h1>
<p>${t`让 AI 或者别的程序拿你的名义交东西。它只能交，只看得到、改得了自己交的那些，别的都做不了。`}</p>`,
    html: `${
      me.suspended
        ? `<p class="alert">${t`<b>这个账号停用了。</b>不能建令牌。`}</p>`
        : form(
            'token',
            [field('token', t`给谁用`, t`写在它交的东西旁边，比如 Opus 5.6。`), days],
            t`建一个令牌`,
            `<a href="#ai">${t`它要怎么交`}</a>`,
          )
    }
<h2>${t`还在用的`}</h2>
${items.length ? `<ul class="tried keys">${items.map(row).join('')}</ul><p class="err said" role="alert"></p>` : empty(t`还没有令牌`, t`建好的会列在这里，随时能撤销。`)}
<p class="sub after" role="status" id="did"></p>`,
    after() {
      if (!me.suspended)
        onSend('token', async ({ token, days }) => {
          const { secret, expires } = await ask<NewToken>('tokens', { name: token, days: +days })
          handOut(
            secret,
            t`令牌建好了`,
            t`给 <b>${esc(token.trim())}</b> 用，${date(expires)} 失效。`,
            t`令牌§一个`,
            t`私下发给它，别贴到公开的地方。再告诉它：照 ${esc(location.origin)}/join.zh.txt 写的交。`,
          )
        })
      for (const b of document.querySelectorAll<HTMLButtonElement>('.keys button')) {
        let asked = 0
        b.onclick = async () => {
          if (!asked) {
            asked = Date.now()
            b.textContent = t`真的撤销`
            b.ariaLabel = t`真的` + b.ariaLabel
            b.classList.add('sure')
            did(t`撤销以后，用它的程序马上就交不了了。再点一次就撤销。`)
            return
          }
          // The second click of a double click is not an answer to that.
          if (Date.now() - asked < 600) return
          b.disabled = true
          try {
            await ask(`tokens/${b.dataset.id}/revoke`, {})
            b.closest('li')!.remove()
            did(t`撤销了。`)
          } catch (e) {
            b.disabled = false
            $('.said').textContent = (e as Refused).say
          }
        }
      }
    },
  }
}
