// Looks whether the public site is well. This runs every half hour in the private repository that also keeps the
// backups (NEXT.md says how), with nothing but node, so it takes nothing from any package:
//
//   node scripts/watch.ts <address of the site> <address of the judge>
//
// The first time something is wrong it opens an issue there and fails, and GitHub sends a mail for that. While the
// issue is open it does not fail again. When all is well the issue is closed.
import { pathToFileURL } from 'node:url'

export const TITLE = '网站出了问题'
const LIMIT = 10_000
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** What is wrong right now, a line each. */
export async function troubles(site: string, judge: string, limit = LIMIT): Promise<string[]> {
  /** `why`: what is wrong with the answer, or nothing. */
  async function look(
    name: string,
    url: string,
    why: (status: number, text: string) => string | false,
    init?: RequestInit,
  ) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(limit) })
      const wrong = why(res.status, await res.text())
      return wrong ? [`${name}：${wrong}`] : []
    } catch (e) {
      const late = e instanceof Error && e.name === 'TimeoutError'
      return [`${name}：${late ? `${limit / 1000} 秒没有答完` : '连不上'}`]
    }
  }
  const all = await Promise.all([
    look('首页', new URL('/', site).href, (status, text) =>
      status !== 200 ? `答了 ${status}` : !text.includes('id="main"') && '打开的不是网站的页面',
    ),
    look('总清单', new URL('/api/next/index.json', site).href, (status, text) => {
      if (status !== 200) return `答了 ${status}`
      try {
        const { chapters, entries } = JSON.parse(text)
        return (Object.keys(chapters).length !== 25 || !entries.length) && '答的内容不全'
      } catch {
        return '答的内容读不懂'
      }
    }),
    // Without the key it has to say no.
    look('审稿接口', judge, (status) => status !== 401 && `不带暗号，该答 401，答了 ${status}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
  ])
  return all.flat()
}

/** Whatever is wrong only for a moment does not count: it has to be wrong three times. */
export async function lasting(look: () => Promise<string[]>, pause = 60_000) {
  let bad = await look()
  for (let n = 0; n < 2 && bad.length; n++) {
    await wait(pause)
    bad = await look()
  }
  return bad
}

/** Opens or closes the issue. Returns whether to fail. */
export async function report(bad: string[], repo: string, token: string, api = 'https://api.github.com') {
  async function github<T>(method: string, path: string, body?: object) {
    const res = await fetch(`${api}/repos/${repo}/issues${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'atelier-watch',
      },
      ...(body && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(LIMIT),
    })
    if (!res.ok) throw Error(`GitHub: ${method} issues${path} ${res.status}`)
    return (await res.json()) as T
  }
  const open = (await github<{ number: number; title: string }[]>('GET', '?state=open&per_page=100')).filter(
    (issue) => issue.title === TITLE,
  )
  if (bad.length && !open.length)
    await github('POST', '', {
      title: TITLE,
      body: `${bad.map((line) => '- ' + line).join('\n')}\n\n隔一分钟看一次，三次都这样。好了会自己关掉。`,
    })
  if (!bad.length)
    for (const { number } of open) {
      await github('POST', `/${number}/comments`, { body: '好了。' })
      await github('PATCH', `/${number}`, { state: 'closed' })
    }
  return bad.length > 0 && !open.length
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [site, judge] = process.argv.slice(2)
  const { GITHUB_REPOSITORY: repo, GITHUB_TOKEN: token } = process.env
  if (!site || !judge || !repo || !token)
    throw Error('node scripts/watch.ts <site> <judge>, with GITHUB_REPOSITORY and GITHUB_TOKEN')
  const bad = await lasting(() => troubles(site, judge))
  console.log(bad.length ? bad.join('\n') : '都好。')
  if (await report(bad, repo, token)) process.exitCode = 1
}
