// Talks to the server about what only the person who is signed in may see. Unlike `get`, nothing is kept.
import type { Me } from './desk.js'
import { EN, t } from './words.js'

/** What the server has against it, as a sentence for the person. */
export class Refused extends Error {
  constructor(
    readonly say: string,
    readonly code = '',
    readonly status = 0,
    /** The part of the form it is about, */
    readonly field?: string,
    /** and the entries. */
    readonly ids: string[] = [],
  ) {
    super(say)
  }
}
/** The sign-in of the old site answers with a code only. */
const SAY: Record<string, string> = {
  BAD_CREDENTIALS: t`用户名、密码或者恢复码不对。`,
  INVALID_CREDENTIAL_FORMAT: t`用户名要 3 到 32 个字，只能用文字、数字、_ 和 -；密码不能空着，最长 256 位。`,
  LOGIN_UNAVAILABLE: t`这个用户名有人用了，换一个。`,
  ALREADY_SIGNED_IN: t`已经登录了，刷新一下页面。`,
  AUTH_CHANGED: t`账号刚刚在别处改过，再试一次。`,
  AUTH_REQUIRED: t`登录过期了，重新登录一下。`,
  TOKEN_REVOKED: t`登录过期了，重新登录一下。`,
  NAME_TAKEN: t`这个名字有人用了，或者太像别人的名字，换一个。`,
  SCOPE_DENIED: t`这个账号不能做这件事。`,
  NOT_FOUND: t`没有这一条，可能已经撤了。`,
  LIMIT_EXCEEDED: t`太长了，短一点再试。`,
}
const minutes = (seconds: number) =>
  seconds > 5400 ? t`${Math.ceil(seconds / 3600)} 小时` : t`${Math.max(1, Math.ceil(seconds / 60))} 分钟`

export async function ask<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const res = await fetch(url[0] === '/' ? url : '/api/next/' + url, {
    method,
    cache: 'no-store',
    ...(body !== undefined && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new Refused(t`没连上。检查一下网络，再试一次。`, 'OFFLINE')
  })
  const answer = await res.json().catch(() => null)
  if (res.ok) return answer as T
  const { code = '', details = {} } = answer?.error ?? {}
  const wait = code === 'RATE_LIMITED' ? t`试得太勤了，等 ${minutes(details.retry_after ?? 60)}再来。` : ''
  const say =
    (EN && details.say_en) || details.say || wait || SAY[code] || t`网站这会儿有点问题，过一会儿再试。`
  throw new Refused(say, code, res.status, details.field, details.ids)
}

/** Who is signed in. null as long as nobody asked. */
export let ME: Me | null = null
/** A cookie without any secret says whether asking is worth it: visitors who never signed in are not asked. */
const signed = () => /(?:^|; )atelier_signed=1/.test(document.cookie)
export async function whoami(always = false) {
  ME = always || signed() ? await ask<Me>('me.json').catch(() => ME) : null
  return ME
}
