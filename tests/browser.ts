// The built site in a real browser, served the way vercel.json says: where old addresses lead, the archive,
// the account with its tokens, and the page of the administrators. Run "npm run build" first.
// BROWSER=firefox or webkit takes another browser, if it is installed for Playwright.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { chromium, firefox, webkit, type Locator, type Page } from 'playwright'
import { local } from '../scripts/local.js'
import { move } from '../scripts/next-desk.js'
import { knownOf } from '../scripts/next-judge.js'
import { people } from '../scripts/next-people.js'
import { NOTICES } from '../server/next-notices.js'
import type {
  Archive,
  ArchivePart,
  Batch,
  ChapterPage,
  FileList,
  FilePage,
  Index,
  Page as PlacePage,
  Piece,
  Spot,
  Updates,
} from '../next/api.js'
import { flat, frames, split, times, type Kind, type Timing } from '../next/core.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { fromFile, instead } from '../server/next-check.js'
import { withTime } from '../server/next-verdict.js'
import type { Page as Entry } from '../next/api.js'
import { english } from './browser-english.js'
import { held } from './browser-held.js'
import { cloud, drawnBy } from './next-cloud.js'
import { asFiveA, fives, shorter } from './next-five.js'
import { ROOMS, change as edit } from './next-world.js'
import { fill } from './next-site.js'
import { ZIP } from './old-archive.js'
import { put, rowOf } from './rows.js'
import { serve } from './serve.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const PORT = 5178
const origin = `http://127.0.0.1:${PORT}`
const env = await local(55673)
const { repo, faster, onOurs, onOlder } = await fill(env.db)
const app = makeApp(env.db, origin, [], repo.fetch)
const server = await serve(app, PORT)
const name = process.env.BROWSER ?? 'chromium'
const kind = { chromium, firefox, webkit }[name]!
const browser = await kind.launch(
  name === 'chromium' && process.platform === 'win32' ? { channel: 'chrome' } : {},
)

/** Whatever a page complains about, and what the content policy blocks. */
const errors: string[] = []
async function open(session = '', width = 1280) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width, height: 844 } })
  if (session)
    await context.addCookies([
      { name: 'atelier', value: session, url: origin },
      { name: 'atelier_signed', value: '1', url: origin },
    ])
  const p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  return p
}
const ready = (p: Page) => p.locator('main[aria-busy=false] h1').waitFor()
async function go(p: Page, to: string) {
  // From another site: with only the part after the # changed nothing would be loaded.
  await p.goto('about:blank')
  await p.goto(origin + to)
  await ready(p)
}
const h1 = (p: Page) => p.locator('main h1').innerText()
/** Nothing sticks out to the right. */
async function fits(p: Page, what: string) {
  const [is, room] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert.ok(is <= room, `${what} is ${is} wide in a window of ${room}`)
}
/** An account with a session, put there directly. */
async function person(id: string, account: object = {}, session: object = {}) {
  const secret = uid('s')
  const expires = new Date(Date.now() + 86400e3).toISOString()
  await put(env.db, 'accounts', { id, name: id, role: 'contributor', admitted: true, ...account })
  await put(env.db, 'tokens', { id: hash(secret), owner: id, method: 'password', expires, ...session })
  return secret
}

try {
  const index = (await (await app.request('/api/next/archive/index.json')).json()) as Archive
  const chapter = index.chapters.find((c) => c.id === '4A')!
  const part = (await (await app.request(new URL(chapter.parts[0].url).pathname)).json()) as ArchivePart
  const place = part.places.find((p) => p.changes.length > 1)!
  const change = place.changes[1]

  for (const width of [1280, 390]) {
    const p = await open('', width)
    await go(p, '/')
    eq(await h1(p), '《蔚蓝》TAS 优化点')
    eq(await p.locator('meta[name=robots]').getAttribute('content'), 'noindex')
    assert.doesNotMatch(await p.locator('body').innerText(), /试用|旧首页|旧版/)

    // Links that were given out before the site moved. The part after the # is not in the address the
    // server gets, nor in the one it leads to: the browser has to take it along.
    for (const [from, to, title] of [
      ['/next', '/', /优化点/],
      ['/next/', '/', /优化点/],
      ['/next#2b-r-01', '/#2b-r-01', /2B/],
      ['/next/#updates', '/#updates', /更新记录/],
      ['/next#c-3a-lead', '/#c-3a-lead', /3A/],
      ['/next/index.html#ai', '/#ai', /给 AI/],
    ] as const) {
      await go(p, from)
      eq([p.url(), title.test(await h1(p))], [origin + to, true], `${from}: ${await h1(p)}`)
      eq(await p.locator('main .note').filter({ hasText: '旧版' }).count(), 0, from)
    }

    // Whatever the old site had an address for.
    for (const from of [
      ...[
        '/submit',
        '/me',
        '/moderation',
        '/settings/agents',
        '/baselines/b_1',
        '/rules',
        '/login-error?stage=x',
      ],
      ...['/?view=priority&map=4A', '/c/c_not-really1', '/no/such/page'],
    ]) {
      await go(p, from)
      eq([p.url(), await h1(p)], [origin + '/', '《蔚蓝》TAS 优化点'], from)
      eq(await p.locator('main .note').innerText(), '旧版已经关闭，旧内容在归档。', from)
    }
    await p.locator('nav a[href="#records"]').click()
    await p.locator('main[data-page=records]').waitFor()
    await p.locator('nav a[href="#home"]').click()
    await p.locator('main[data-page=home]').waitFor()
    eq(await p.locator('main .note').count(), 0, 'said once')
    for (const [from, id] of [
      ['/c/', change.id],
      ['/o/', place.id],
    ]) {
      await go(p, from + id)
      await p.locator('main .note a').click()
      await p.locator(`details#${id}[open]`).waitFor()
      eq(p.url(), `${origin}/#archive-${id}`)
      const box = (await p.locator('details#' + id).boundingBox())!
      assert.ok(box.y > -5 && box.y < 844, `${id} is at ${box.y}`)
    }
    // The keys of that change, before and after.
    await go(p, '/#archive-' + change.id)
    const keys = p.locator(`details#${change.id} .two`).first()
    await keys.waitFor()
    const lines = await keys.locator('div:nth-child(2) .c u').allInnerTexts()
    eq(
      lines.map((l) => l.trim()),
      change.edits[0].after,
    )
    await fits(p, 'a change')

    // From the list of chapters to one place, and a .zip on the way.
    await go(p, '/#archive')
    eq(await p.locator('.olds tbody tr').count(), index.chapters.length)
    await fits(p, 'the archive')
    const [download] = await Promise.all([
      p.waitForEvent('download'),
      p.getByLabel('下载 4A 的全部 .tas').click(),
    ])
    eq(download.suggestedFilename(), 'atelier-archive-4a.zip')
    eq(readFileSync(await download.path()), ZIP)
    await p.locator('.olds a[href="#archive-4a"]').click()
    await p.locator('.oldp').first().waitFor()
    eq(await p.locator('.oldp').count(), chapter.places)
    assert.match(await p.locator('.hero').innerText(), /改自 .+ 帧）的一版，不是官方仓库里的。/)
    await p.locator(`#${place.id} > summary`).click()
    await p.locator(`#${place.id} .oldc`).first().waitFor()
    eq(await p.locator(`#${place.id} .oldc`).count(), place.changes.length)
    await fits(p, 'one chapter of the archive')
    await go(p, '/#archive-c_never-there')
    assert.match(await h1(p), /没有这一份/)
    await p.context().close()
  }
  console.log('Old addresses and the archive: OK')

  for (const width of [1280, 390]) {
    // Two versions of a room: the official one and ours, until somebody picks another one. The address keeps that.
    const p = await open('', width)
    const picked = async () => {
      await p.locator('.cmp[aria-busy=false]').waitFor()
      const [a, b] = [p.locator('#pa'), p.locator('#pb')]
      return [await a.inputValue(), await b.inputValue(), await p.locator('#work').isVisible()]
    }
    await go(p, '/#2b-r-01')
    eq(await picked(), ['official', 'new', true])
    eq(await p.locator('#pa option').allTextContents(), ['官方版（现在的）', '收录版'])
    eq(await p.locator('#un').isVisible(), false, 'both get out of the room')
    await go(p, '/#2b-r-02')
    eq(await picked(), ['official', 'new', true])
    const [, , last] = await p.locator('#pa option').allTextContents()
    assert.match(last, /^上一版 (2030-)?01-0[45] \d\d:34$/)
    await p.locator('#pa').selectOption('prev')
    await p.waitForURL(origin + '/#2b-r-02-vs-prev-new')
    eq(await picked(), ['prev', 'new', true])
    eq(await p.locator('#na').innerText(), '甲，上一版')
    assert.match(await p.locator('#ta').innerText(), /^\s*\d*\s*1,L$/m)
    await fits(p, 'two versions of a room')
    await p.reload()
    eq(await picked(), ['prev', 'new', true])
    await p.context().close()
    // Where the keys move somebody else, the panel is about them and leaves out what only she has.
    const q = await open('', width)
    await q.route('**/api/next/routes/**', async (route) => {
      const response = await route.fetch()
      const piece = (await response.json()) as Piece
      const n = piece.px.length
      const theirs = { who: [[0, n - 1, 'PlayerSeeker']], st: [[2, 'Seeker'], [n - 2, 'SeekerDash']] } // prettier-ignore
      await route.fulfill({ response, json: { ...piece, ...theirs } })
    })
    await go(q, '/#2b-r-01')
    await q.locator('.cmp[aria-busy=false]').waitFor()
    await q.locator('#nd').click()
    const rows = await q.locator('#pn tr').evaluateAll((all) => all.map((r) => [r.querySelector('b')!.textContent!, r.className, r.querySelector('td')!.textContent!])) // prettier-ignore
    const full = rows.filter(([, off]) => !off).map(([name]) => name)
    eq(full, ['按键', 'Pos', '亚像素', 'Speed', 'Vel', '状态', '计时'])
    eq(rows.find(([name]) => name === '状态')![2], 'StSeekerDash 冲刺')
    await fits(q, 'somebody else is moved')
    await q.context().close()
  }
  console.log('Two versions of a room: OK')

  {
    // The copy buttons give what is on the screen, also when an older answer comes in late, or none at all.
    const p = await open()
    await p.addInitScript(`window.copied = []
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => void copied.push(text) } })`)
    const last = () => p.evaluate<string>('copied.at(-1)')
    const hold = () => {
      let free = () => {}
      const held = new Promise<void>((done) => (free = done))
      return { held, free }
    }
    const answer = async <T>(at: string) => (await (await app.request('/api/next/' + at)).json()) as T
    // One page is asked for, then another, and the first one comes in last.
    const [first, second] = [hold(), await answer<Entry>('2b-r-02.json')]
    await p.route('**/api/next/2b-r-01.json*', async (route) => {
      await first.held
      await route.continue()
    })
    await go(p, '/#home')
    await p.evaluate(() => (location.hash = '#2b-r-01'))
    await p.locator('main .wait').waitFor()
    await p.evaluate(() => (location.hash = '#2b-r-02'))
    const button = p.locator('button[data-copy]')
    await button.waitFor()
    const late = p.waitForResponse('**/api/next/2b-r-01.json*')
    first.free()
    await (await late).finished()
    await p.waitForTimeout(300)
    await button.click()
    await p
      .locator('#did')
      .filter({ hasText: /^已复制/ })
      .waitFor()
    const plain = (text = '') => text.trim().split('\n').map((l) => l.trim()) // prettier-ignore
    eq(plain(await last()), second.changes![0].new, 'the keys of the page that is open')

    // Two rooms whose keys are in two files, with no routes. The mark is for the test, and is taken off again.
    const lead = await answer<Entry>('6c-r-01-lead.json')
    for (const [i, { versions }] of lead.compare.entries())
      for (const v of versions) {
        delete v.route
        if (v.id === 'new') v.text += '-room' + i
      }
    await p.route('**/api/next/6c-r-01-lead.json*', (route) => route.fulfill({ json: lead }))
    let how: (room: number) => Promise<boolean> = async () => true
    await p.route(/-room\d\.json/, async (route) => {
      const at = route.request().url()
      if (!(await how(+/-room(\d)/.exec(at)![1]))) return route.abort()
      await route.fulfill({ json: await answer(new URL(at).pathname.slice(10).replace(/-room\d/, '')) })
    })
    const [cp, room] = [p.locator('#cp'), p.locator('#rms button')]
    const done = p.locator('.cmp[aria-busy=false]')
    /** What is copied, next to what the button and the list on the screen say. */
    const whole = async () => {
      const [says, list] = [await cp.innerText(), await p.locator('#tb u').allInnerTexts()]
      await cp.click()
      await p
        .locator('#cps')
        .filter({ hasText: /^已复制/ })
        .waitFor()
      const [label, ...keys] = plain(await last())
      assert.ok(says.includes(label.slice(5)), `${says}: ${label}`)
      const shown = list.map((l) => l.trim()).filter((l) => /^\d/.test(l))
      eq(shown.filter((l) => !keys.includes(l)), [], label) // prettier-ignore
      return label
    }
    const slow = hold()
    how = async (n) => (n === 0 && (await slow.held), true)
    await go(p, '/#6c-r-01-lead')
    await room.nth(1).click()
    await done.waitFor()
    eq(await whole(), '#lvl_r-02')
    slow.free()
    await p.waitForTimeout(300)
    eq(await whole(), '#lvl_r-02', 'the first room came in after it')

    // While the next room is on its way nothing can be copied. When it does not come, nothing of the last one stays.
    const [next, lost] = [hold(), errors.length]
    how = async (n) => (n === 1 && (await next.held), n === 0)
    await go(p, '/#6c-r-01-lead')
    await done.waitFor()
    eq(await whole(), '#lvl_r-01')
    await room.nth(1).click()
    eq([await cp.innerText(), await cp.isDisabled()], ['复制乙整间 r-01 的按键', true])
    next.free()
    await p.locator('#again').waitFor()
    eq([await p.locator('#keys').isVisible(), await p.locator('#work').isVisible()], [false, false])
    how = async () => true
    await p.locator('#again').click()
    await cp.waitFor()
    eq([await whole(), await cp.isDisabled()], ['#lvl_r-02', false])
    // The official file has this room no longer, and all that is left is how it was played before.
    const gone = await answer<Entry>('3a-r-02-lead.json')
    const [place] = gone.compare
    const was = place.versions.find((v) => v.id === 'official')!
    place.versions = [{ ...was, id: 'base', name: '官方版（底稿）', route: undefined }]
    await p.route('**/api/next/3a-r-02-lead.json*', (route) => route.fulfill({ json: gone }))
    await go(p, '/#3a-r-02-lead')
    await done.waitFor()
    eq(await p.locator('#nort').innerText(), '这间房没有路线，只能看按键。')
    assert.match(await p.locator('#ta').innerText(), /\d,\w/)
    eq(await cp.innerText(), '复制整间 r-02 的按键')
    assert.ok(
      errors.splice(lost).every((x) => /Failed to load|ERR_FAILED|NetworkError|access control/i.test(x)),
    )
    await p.context().close()
  }
  console.log('The copy buttons give what is on the screen: OK')

  {
    // One of ours with a short explanation: that stands first, and the full one is folded below it, word by word.
    const short = { short: '落地就跳，不多等 1 帧。', short_en: 'Jump as you land.' }
    const by = { name: 'socks', url: 'https://discord.com/channels/1/2/3' }
    const set = async (more: object) => {
      const q = `update atelier_next.entries set brief=brief-'{short,short_en,short_by}'::text[]||$1::jsonb where id='2b-r-01'` // prettier-ignore
      await env.db.pool.query(q, [JSON.stringify(more)])
      await env.db.pool.query('update atelier_next.state set rev=rev+1')
    }
    const [{ how }] = (await env.db.pool.query(`select brief->>'how' as how from atelier_next.entries where id='2b-r-01'`)).rows // prettier-ignore
    for (const width of [1280, 390]) {
      const p = await open('', width)
      const head = () => p.locator('.hero').innerText()
      await set({})
      await go(p, '/#2b-r-01')
      eq([await p.locator('.hero details').count(), (await head()).includes(how + '。')], [0, true])
      await set(short)
      await go(p, '/#c-2b')
      const row = p.locator('.row').filter({ hasText: 'r-01' }).first()
      eq(await row.locator('.how').innerText(), '落地就跳，不多等 1 帧')
      await fits(p, 'a list with a short explanation')
      await go(p, '/#2b-r-01')
      eq(await p.locator('.hero .say').innerText(), short.short)
      assert.ok(!(await head()).includes(how))
      await p.locator('.hero summary').filter({ hasText: '详细说明' }).click()
      eq(await p.locator('.hero details p').innerText(), how + '。')
      await fits(p, 'the full explanation')
      await go(p, '/?lang=en#2b-r-01')
      eq(await p.locator('.hero .say').innerText(), short.short_en)
      await p.locator('.hero summary').filter({ hasText: 'Full explanation' }).waitFor()
      await set({ ...short, short_by: by })
      await go(p, '/#2b-r-01')
      eq(await p.locator('.hero .say a').getAttribute('href'), by.url)
      assert.match(await p.locator('.hero .say').innerText(), /^落地就跳，不多等 1 帧。 用了 socks 的原话/)
      await fits(p, 'the words of somebody else')
      await p.context().close()
    }
    await set({})
  }
  console.log('A short explanation and the full one: OK')

  for (const width of [1280, 390]) {
    const p = await open('', width)
    await go(p, '/')
    // The first page has the chapters, under them the few files that stand with them, and the way to the others.
    const beside = p.locator('.beside .ch')
    eq([await p.locator('.chs:not(.under) .ch').count(), await beside.count()], [26, 1])
    const few = p.locator('.under')
    await few.locator('.up').nth(1).waitFor()
    const words = async (e: Locator) => (await e.innerText()).replace(/\s+/g, '')
    const said = '无冲1D-1f，比官方版快1帧做成1处，实机验过序章和尾声Prologue-1f，比官方版快1帧'
    eq(await words(few), said)
    const [nine, below] = [p.locator('.chs .ch').nth(24), few.locator('.ch').first()]
    eq((await nine.boundingBox())!.x, (await below.boundingBox())!.x)
    eq((await nine.boundingBox())!.width, (await below.boundingBox())!.width)
    // Next to chapter 9 is the one without major glitches, as large as a chapter. It has its colour by now.
    const [left, right] = [(await nine.boundingBox())!, (await beside.boundingBox())!]
    eq(
      [right.y, right.width, right.height].map(Math.round),
      [left.y, left.width, left.height].map(Math.round),
    )
    assert.ok(right.x > left.x + left.width)
    eq([await words(beside), await beside.getAttribute('data-s')], ['9NMG暂无线索', 'none'])
    // Its name is longer than those of the chapters: the frames it is faster by never lie on it, or on what follows.
    const { height } = p.viewportSize()!
    for (const w of [1280, 900, 390, 320]) {
      await p.setViewportSize({ width: w, height })
      const lies = await beside.evaluate((tile) => {
        const mark = Object.assign(document.createElement('span'), { className: 'n up', textContent: '-88f' })
        tile.querySelector('.nm')!.append(mark)
        const is = mark.getBoundingClientRect()
        // The words themselves: a box that is too small for its words tells nothing.
        const on = ['.n', '.nil'].map((of) => {
          const range = document.createRange()
          range.selectNodeContents(tile.querySelector(of)!)
          const b = range.getBoundingClientRect()
          return b.left < is.right && b.right > is.left && b.top + 2 < is.bottom && b.bottom - 2 > is.top
        })
        const out = is.right > tile.getBoundingClientRect().right
        mark.remove()
        return [...on, out]
      })
      eq(lies, [false, false, false], `at ${w}`)
    }
    await p.setViewportSize({ width, height })
    eq(await p.locator('main .tabs a').allInnerTexts(), ['单章', '收集', '金草莓', '整局'])
    eq(await p.locator('main .tabs a[aria-current]').innerText(), '单章')
    await below.click()
    await p.locator('main[data-page=file]').waitFor()
    assert.match(await p.locator('.hero').innerText(), /全部章节\s+1D\s+1A 无冲/)
    // It has a change of its own: from here to its keys and both routes, and the whole file.
    assert.match(
      await p.locator('.note').nth(1).innerText(),
      /^这一份自己有改动，.*快 1 帧。下面每一处都能点进去看。$/,
    )
    const whole = p.getByRole('link', { name: '下载 1D.tas' })
    const [file] = await Promise.all([p.waitForEvent('download'), whole.click()])
    eq(file.suggestedFilename(), '1D.tas')
    eq(await p.locator('main h2').first().innerText(), '做成 1 处')
    await fits(p, 'one with a change of its own')
    await p.locator('main .list a').click()
    await p.locator('.cmp[aria-busy=false]').waitFor()
    assert.match(await h1(p), /^1D d-01\s*-1f/)
    eq(await p.locator('main h2').first().innerText(), '两条路线')
    eq(await p.locator('#work').isVisible(), true)
    eq(await p.getByRole('link', { name: '下载改好的 1D.tas' }).count(), 1)
    await fits(p, 'a change of its own')
    await p.getByRole('link', { name: '回到 1D' }).click()
    await p.locator('main[data-page=file]').waitFor()
    await p.locator('.crumb a').click()
    await p.locator('main[data-page=home]').waitFor()
    // It is there at once the second time, and where the list of the one was before.
    eq(await words(few), said)
    await go(p, '/#dashless')
    // The heading is the same before and after. The one next to chapter 9 goes to its own page.
    await beside.click()
    await p.locator('main[data-page=file]').waitFor()
    assert.match(await p.locator('.hero').innerText(), /全部章节\s+9NMG\s+9 不用大漏洞/)
    await p.locator('.crumb a').click()
    await p.locator('main[data-page=home]').waitFor()
    await few.locator('.ch').nth(2).waitFor({ state: 'detached' })
    eq([await h1(p), await few.locator('.ch').count()], ['《蔚蓝》TAS 优化点', 2])
    await p.getByRole('link', { name: '金草莓' }).click()
    await p.getByRole('heading', { name: '金草莓', exact: true }).waitFor()
    eq(p.url(), origin + '/#golden')
    // Short names in the list, and what they mean only when somebody points at them.
    const [two, three] = [0, 1].map((n) => p.locator('.files a').nth(n))
    eq(await p.locator('.files a').count(), 2)
    eq([await two.getAttribute('title'), await three.getAttribute('title')], ['2B 金草莓', '3A 金草莓'])
    assert.doesNotMatch(await p.locator('.files').innerText(), /金草莓|\d:\d\d|20\d\d/)
    // The same tiles as for the chapters: what was found, and how much faster it is in the real game.
    eq([await words(two), await words(three)], ['2BG-3f，比官方版快3帧做成2处，实机验过', '3AG线索1'])
    const colour = (e: Locator) => e.evaluate((x) => getComputedStyle(x).backgroundColor)
    eq([await colour(two), await colour(three)], ['rgb(255, 215, 102)', 'rgb(228, 216, 252)'])
    // Each chapter begins on a line of its own, a little apart from the one before.
    const [up, down] = [(await two.boundingBox())!, (await three.boundingBox())!]
    eq(up.x, down.x)
    assert.ok(down.y - up.y - up.height >= 16)
    await fits(p, 'the golden ones')
    await two.click()
    await p.locator('main[data-page=file]').waitFor()
    assert.match(await p.locator('.hero').innerText(), /2B 金草莓[^]*0:02\.499[^]*0:02\.550[^]*-3f/)
    eq(await p.locator('main h2').first().innerText(), '做成 2 处')
    eq(await p.locator('main .list a').count(), 2)
    const played = (n: number) => p.locator('.note').nth(n).innerText()
    assert.match(await played(1), /^把单章里做成的改动换进去，.*快 3 帧。.*下面每一处都能点进去看。$/)
    await fits(p, 'one that was played')
    // The newest first, as on the page of the chapter. These two came at the same time: the one with more frames.
    const listed = async (page: string) => {
      await go(p, '/#' + page)
      const all = await p.locator('main .list.more .rm').allInnerTexts()
      return all.map((s) => s.replace(/^2B /, '')).slice(0, 2)
    }
    for (const page of ['c-2b', 'c-2bg']) eq(await listed(page), ['r-02', 'r-01'], page)
    const at = '**/api/next/index.json*'
    await p.route(at, async (route) => {
      const response = await route.fetch()
      const json = (await response.json()) as Index
      json.entries.find((e) => e.id === '2b-r-01')!.uploaded = '2040-01-01T00:00:00Z'
      await route.fulfill({ response, json })
    })
    for (const page of ['c-2b', 'c-2bg']) eq(await listed(page), ['r-01', 'r-02'], page)
    await p.unroute(at)
    // However many there are, they stand open, those of a whole run and the leads as well.
    const many = /\/api\/next\/official\/(2bg|any)\.json/
    await p.route(many, async (route) => {
      const response = await route.fetch()
      const json = (await response.json()) as FilePage
      json.ours!.done = Array<string>(20).fill('2b-r-01')
      json.ours!.leads = Array<string>(30).fill('2b-r-02')
      await route.fulfill({ response, json })
    })
    for (const page of ['c-2bg', 'c-any']) {
      await go(p, '/#' + page)
      eq(await p.locator('main h2').first().innerText(), '做成 20 处')
      for (const [which, many] of [
        ['2b-r-01', 20],
        ['2b-r-02', 30],
      ] as const)
        eq(await p.locator(`main .list.more a[href="#${which}"]:visible`).count(), many, page)
      await fits(p, 'many of them')
    }
    await p.unroute(many)
    // Measured room by room: what each place saves in this file, also what is nothing of ours. One that saves nothing
    // stands below and does not count.
    const way = { rooms: ['s1 (0)'], say: '照官方 1SH0 的走法', say_en: 'Same inputs as the official 1SH0' }
    const shares: FilePage['shares'] = [
      { id: '2b-r-01', rooms: ['r-01'], frames: 3, through: ['2B', '2BG'] },
      { id: '2b-r-02', rooms: ['r-02'], frames: 0 },
      { ...way, frames: 1 },
      { ...way, rooms: ['s2'], frames: -1, through: ['1HC'] },
    ]
    await p.route(/\/api\/next\/official(\/2bg)?\.json/, async (route) => {
      const response = await route.fetch()
      const json = (await response.json()) as FilePage & FileList
      const its = (json.files?.find((f) => f.id === '2BG') ?? json).ours!
      Object.assign(its, { done: ['2b-r-01', '2b-r-02'], places: 3 })
      await route.fulfill({ response, json: json.files ? json : { ...json, shares } })
    })
    const text = async (of: string) =>
      (await p.locator(of).allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim())
    const all2b = (await (await app.request('/api/next/index.json')).json()) as Index
    const own = all2b.entries.find((e) => e.id === '2b-r-01')!.frames
    await go(p, '/#golden')
    assert.match((await text('.files a[href="#c-2bg"]'))[0], /^2BG.*-3f.*做成 3/)
    await go(p, '/#c-2bg')
    eq(await p.locator('main h2').first().innerText(), '做成 3 处')
    assert.match(await played(1), /快 3 帧。下面写的是每一处在这份里省几帧，加起来就是 3 帧。$/)
    const rows = 'main h2:first-of-type + div .row'
    eq((await text(rows + ' .fr')).slice(0, 3), ['-3f', '-1f', '+1f'])
    eq((await text(rows + ' small'))[0], `在 2B 里 -${own}f，2B、2BG 都用上了`)
    eq(await p.locator(rows).first().locator('a.rm').getAttribute('href'), '#2b-r-01')
    for (const [i, name] of ['2BG s1 (0)', '1HC s2'].entries()) {
      const row = p.locator(rows).nth(i + 1)
      eq(
        await row
          .locator('.rm')
          .innerText()
          .then((s) => s.replace(/\s+/g, ' ')),
        name,
      )
      eq(
        [await row.locator('a').count(), await row.locator('.who').count()],
        [0, 0],
        'it leads nowhere and names nobody',
      )
      assert.match(await row.innerText(), /照官方 1SH0 的走法/)
    }
    // Nothing is folded away on these pages.
    const idle = p.locator('main h2').nth(1)
    eq(await idle.innerText(), '用上了，在这份里不省帧的 1 处')
    const still = idle.locator('xpath=following-sibling::div[1]').locator('.row')
    eq([await still.count(), await still.locator('.fr').innerText()], [1, '0f'])
    await still.locator('a.rm[href="#2b-r-02"]').waitFor()
    eq(await p.locator('main details').count(), 0)
    await fits(p, 'what each place saves')
    await go(p, '/?lang=en#c-2bg')
    const english = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
    for (const words of [
      'Done 3',
      'Below is how much each place saves in this file, 3 frames in all.',
      'Same inputs as the official 1SH0',
      '1 place in it that saves nothing here',
      `-${own}f in 2B, used in 2B, 2BG`,
    ])
      // prettier-ignore
      assert.ok(english.includes(words), words + ' | ' + english.slice(0, 900))
    await fits(p, 'the same in English')
    // It does save some, but they are counted with another one: that is said, and not that it saves nothing.
    shares[1].within = '2b-r-01'
    await p.reload()
    const titles = p.locator('main h2')
    await titles.filter({ hasText: '1 place in it already counted in the 3 frames of 2B r-01' }).waitFor()
    eq(await titles.filter({ hasText: 'nothing here' }).count(), 0)
    await go(p, '/?lang=zh#c-2bg')
    eq(await titles.nth(1).innerText(), '用上了，已经算在 2B r-01 那 3 帧里的 1 处')
    eq(await p.locator('main h2:nth-of-type(2) + div a.rm').getAttribute('href'), '#2b-r-02')
    await fits(p, 'one that counts with another')
    await p.unrouteAll()
    await go(p, '/?lang=zh#c-2bg')
    await go(p, '/#c-2bg')
    // What was played can be downloaded, only what is not official.
    const all = p.getByRole('link', { name: /^下载换好的 1 份（\d+ KB）$/ })
    const [pack] = await Promise.all([p.waitForEvent('download'), all.click()])
    eq(pack.suggestedFilename(), '2BG 147.zip')
    const bytes = readFileSync(await pack.path())
    eq([bytes.subarray(0, 2).toString(), bytes.includes('说明.txt'), bytes.includes('2B.tas')], ['PK', true, true]) // prettier-ignore
    // The page of the change says where else it is of use, and leads back here.
    await p.locator('main .list a').first().click()
    await p.locator('.kinds').waitFor()
    eq(await p.locator('.kinds div').allInnerTexts().then((all) => all.map((s) => s.replace(/\s+/g, ' '))), ['用上了 2BG']) // prettier-ignore
    eq(await p.locator('.kinds a').getAttribute('title'), '2B 金草莓')
    await fits(p, 'where else a change is of use')
    await p.locator('.kinds a').click()
    await p.locator('main[data-page=file]').waitFor()
    await p.locator('.crumb a').click()
    // It leads to its page wherever it is clicked.
    await three.click({ position: { x: down.width - 4, y: down.height - 6 } })
    await p.locator('main[data-page=file][aria-busy=false]').waitFor()
    eq([p.url(), await h1(p)], [origin + '/#c-3ag', '3AG'])
    eq(await p.locator('main h2').first().innerText(), '线索 1 条')
    assert.match(await p.locator('.hero').innerText(), /3A 金草莓[^]*0:03\.400/)
    assert.match(await p.locator('.note').innerText(), /直接用 3A 的按键/)
    eq(await p.locator('.others a').allInnerTexts(), ['3A', '3SH', '3HC', '3SHC', '3SHCG'])
    await fits(p, 'one of them')
    await p.locator('.crumb a').click()
    await p.getByRole('heading', { name: '金草莓', exact: true }).waitFor()

    await p.getByRole('link', { name: '整局' }).click()
    await p.getByRole('heading', { name: '整局', exact: true }).waitFor()
    eq(await p.locator('.files .nm > .n:not(.up)').allInnerTexts(), ['Any%'])
    await p.getByRole('link', { name: 'Any%' }).click()
    await p.locator('.pieces').waitFor()
    eq(
      (await p.locator('.pieces li').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').split(' ')[0]),
      ['Prologue', '3HC', '3A', '5A', '3AG'],
    )
    assert.match(await p.locator('.pieces li').nth(1).innerText(), /到 h-01 为止/)
    assert.match(await p.locator('.pieces li').nth(2).innerText(), /从 r-03 起/)
    await fits(p, 'a whole run')
    // Where a frame comes from that no chapter has: another file it plays, or this one.
    assert.match(await played(1), /^把 Prologue 里做成的改动换进去，.*快 1 帧。$/)
    await p.locator('.note a', { hasText: 'Prologue' }).click()
    await p.locator('h1', { hasText: 'Prologue' }).waitFor()
    assert.match(await p.locator('.hero').innerText(), /^[^]*Prologue[^]*-1f/)
    assert.match(await played(1), /^这一份自己有改动，.*快 1 帧。换好的稿子还没放上来。$/)
    eq(await p.locator('main h2').filter({ hasText: '做成' }).count(), 0)
    await p.goBack()
    await p.locator('.pieces').waitFor()
    await p.locator('.pieces a').filter({ hasText: '5A' }).click()
    await p.locator('main[data-page=chapter]').waitFor()
    assert.match(await p.locator('.others').innerText(), /^这一章还有\s+5S/)
    await p.locator('.others a').first().click()
    await p.locator('main[data-page=file]').waitFor()
    assert.match(await p.locator('.note').innerText(), /官方文件里没写计时/)
    // One that got slower says so in red.
    for (const page of ['c-3hc', 'updates']) {
      await go(p, '/#' + page)
      const slower = p.locator('.fr', { hasText: '+2f' }).first()
      eq(await slower.evaluate((e) => getComputedStyle(e).color), 'rgb(217, 33, 28)', page)
    }
    // What the official version did stands among the batches, and is green.
    const theirs = p.locator('.batch').filter({ hasText: '官方更新 作者 Ada' })
    assert.match(await theirs.last().innerText(), /-11f 1A 0:0[^]*->[^]*\[r-02\]/)
    const green = theirs.last().locator('.came section')
    eq(await green.evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(207, 238, 216)')
    // Three batches, and what is written by hand about the game and this site
    eq(await p.locator('.batch').count(), 3 + NOTICES.length)
    const line = p.locator('.batch').filter({ hasText: '修改了 103 条优化的说明' })
    eq(await line.count(), 1)
    eq(await line.locator('a, .fr, section').count(), 0, 'just a line')
    eq(await p.locator('.batch summary').allInnerTexts(), ['线索新增 3 条'])
    await fits(p, 'the updates')
    // What a batch saved is told for every kind of file, and all of it. Nothing to tell: nothing went into ours.
    const news = '**/api/next/updates.json*'
    const spot = (chapter: string, frames: number, status: Spot['status'] = 'verified'): Spot => ({
      ...{ id: 'none', chapter, rooms: ['r-01'], frames, status, by: ['Lin'] },
    })
    const took = (chapter: string, was: number, now: number): Batch['files'][number] => ({
      ...{ chapter, was: { time: '0:01.000', frames: was }, now: { time: '0:01.000', frames: now } },
    })
    const kinds: [string, Partial<Batch>][] = [
      ['总 -1f', { add: [spot('9S', 1)], files: [took('9S', 900, 899)] }],
      ['总 -8f', { sent: true, add: [spot('9S', 8)], files: [took('9S', 908, 900)] }],
      ['', { sent: true, add: [spot('9S', 3, 'unverified')] }],
      ['', { add: [spot('9S', 2, 'lead')] }],
      ['总 -0f', { change: [{ ...spot('1D', 1), was: 1 }] }],
      ['总 -5f', { add: [spot('2B', 3), spot('1D', 2)], files: [took('2B', 9, 6), took('1D', 7, 5)] }],
    ]
    await p.route(news, async (route) => {
      const response = await route.fetch()
      const json = (await response.json()) as Updates
      const none = { by: 'Lin', add: [], change: [], gone: [], files: [] }
      json.batches = kinds.map(([, b], i) => ({ at: `2040-01-0${9 - i}T00:00:00Z`, ...none, ...b }))
      await route.fulfill({ response, json })
    })
    await go(p, '/#updates')
    await p.reload()
    await p.locator('.batch').first().waitFor()
    const sums = await p
      .locator('.batch')
      .evaluateAll((all) =>
        all.map((e) => (e.querySelector('.sum') as HTMLElement | null)?.innerText.trim() ?? ''),
      )
    eq(sums.slice(0, kinds.length), kinds.map(([sum]) => sum)) // prettier-ignore
    await fits(p, 'updates of other kinds')
    await p.unroute(news)
    // The database does not answer for a while. The page asks two more times by itself before it says so.
    const list = '**/api/next/index.json*'
    const before = errors.length
    let asked = 0
    let silent = 2
    await p.route(list, (route) =>
      ++asked > silent
        ? route.continue()
        : route.fulfill({ status: 503, json: { error: 'TEMPORARILY_UNAVAILABLE' } }),
    )
    await p.reload()
    await p.locator('.batch').first().waitFor()
    silent = asked + 3
    await p.reload()
    await p.getByRole('heading', { name: '列表没取到' }).waitFor()
    eq(asked, silent)
    await p.getByRole('button', { name: '重试' }).click()
    await p.locator('.batch').first().waitFor()
    await p.unroute(list)
    assert.ok(errors.splice(before).every((x) => /Failed to load resource.*503/.test(x)))
    await go(p, '/#c-1SH1')
    assert.match(await h1(p), /没有这一页/)
    await go(p, '/#c-1sh1')
    assert.match(await p.locator('.note').innerText(), /要跑 3 趟才拿得全，这是第 2 趟/)
    await p.context().close()
  }
  console.log('The other kinds of files: OK')

  {
    const p = await open('', 390)
    await go(p, '/#tokens')
    eq(await h1(p), '登录')
    await p.getByRole('link', { name: '注册一个' }).click()
    await p.getByRole('heading', { name: '注册', exact: true }).waitFor()
    await p.getByLabel('用户名').fill('yq-browser')
    await p.getByLabel('别人看到的名字').fill('Browser')
    await p.getByLabel('密码', { exact: true }).fill('zqpassword-browser')
    await p.getByLabel('再输一遍').fill('zqpassword-browser')
    await p.getByRole('button', { name: '注册' }).click()
    eq((await p.locator('#code').innerText()).length, 32)
    await p.getByRole('button', { name: '存好了' }).click()
    // Back to where it began.
    await p.getByRole('heading', { name: '令牌', exact: true }).waitFor()
    await fits(p, 'the tokens')
    await p.getByRole('button', { name: '建一个令牌' }).click()
    await p.getByRole('alert').filter({ hasText: '没写给谁用' }).waitFor()
    await p.getByLabel('给谁用').fill('Opus 5.6')
    await p.getByRole('button', { name: '建一个令牌' }).click()
    const token = await p.locator('#code').innerText()
    assert.match(token, /^at_[\w-]{43}$/)
    await p.getByRole('button', { name: '存好了' }).click()
    await p.locator('.keys li').filter({ hasText: 'Opus 5.6' }).waitFor()
    assert.ok(!(await p.content()).includes(token), 'never shown again')
    const send = (text: string) =>
      p.request.post(origin + '/api/next/submissions', {
        headers: { authorization: 'Bearer ' + token },
        data: { kind: 'tas', text, how: '早 1 帧起跳', how_en: 'Jumps a frame earlier', by: 'Model X' },
      })
    eq((await send(faster('3B'))).status(), 201)
    await go(p, '/#mine')
    await p.getByText('Opus 5.6 交的').waitFor()
    await go(p, '/#tokens')
    const revoke = p.locator('.keys button')
    await revoke.click()
    await p.waitForTimeout(700)
    await revoke.click()
    await p.locator('.keys li').waitFor({ state: 'detached' })
    eq((await send(faster('3C'))).status(), 401)
    await go(p, '/#admin')
    assert.match(await h1(p), /没有这一页/)
    await p.context().close()
  }
  console.log('Signing up, and a token from making it to taking it back: OK')

  for (const width of [1280, 390]) {
    // What the simulator said to files that were sent, and one that gave way to a better one.
    const p = await open(await person('sender-' + width), width)
    const send = async (text: string) => {
      const data = { kind: 'tas', text, how: '早几帧就起跳', how_en: 'Jumps a frame earlier', by: 'Model X' }
      const res = await p.request.post(origin + '/api/next/submissions', { headers: { origin }, data })
      eq(res.status(), 201)
      return ((await res.json()) as { id: string }).id
    }
    const [chapter, other] = width > 999 ? ['4C', '5C'] : ['6C', '7C']
    const [old, better] = [await send(faster(chapter)), await send(faster(chapter, 0, 2))]
    const [dead, fresh] = [await send(faster(other)), await send(faster(other, 1))]
    const at = new Date().toISOString()
    const note = (id: string, stage: string, event: object) =>
      env.db.pool.query(
        `update atelier_desk.submissions set stage=$2,listed=case $2 when 'listed' then now() end,log=log||$3::jsonb
         where id=$1`,
        [id, stage, JSON.stringify({ at, ...event })],
      )
    await note(better, 'listed', { what: 'listed', sim: 'paper-1' })
    await note(old, 'withdrawn', { what: 'replaced', to: better, listed: at, played: false })
    await note(dead, 'waiting', { what: 'tried', sim: 'paper-1', reason: '死在 r-02，进房后第 7 帧' })
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await go(p, '/#' + old)
    await p.getByText('模拟器里从头放到尾过，还没过实机。').waitFor()
    eq(p.url(), `${origin}/#${better}`, 'the old address leads to the better one')
    await fits(p, 'a file the simulator let in')
    await go(p, '/#mine')
    await p.getByText('自动审核没通过：死在 r-02，进房后第 7 帧。').waitFor()
    // What gave way is out of sight until somebody wants to see it.
    await p.getByText('撤回的和换掉的 1 条').click()
    await p.locator('.stc').filter({ hasText: '收起来了' }).waitFor()
    await fits(p, 'what was sent')
    await go(p, '/#mine-' + old)
    await p.getByText('在同一处省得更多').waitFor()
    await p.getByRole('button', { name: '撤回' }).waitFor()
    await go(p, '/#mine-' + dead)
    await p.locator('.alert').filter({ hasText: '死在 r-02' }).waitFor()
    await p.getByRole('link', { name: '改', exact: true }).waitFor()
    await go(p, '/#mine-' + fresh)
    await p.getByText('会自动用模拟器从头放一遍').waitFor()
    await p.context().close()

    const q = await open(await person('judge-' + width, { role: 'admin' }), width)
    await go(q, '/#review')
    await q.locator('.row').filter({ hasText: '自动审核没通过' }).first().waitFor()
    await fits(q, 'what waits')
    await go(q, '/#review-' + dead)
    await q.getByText('自动审核没通过（模拟器版本 paper-1）：死在 r-02，进房后第 7 帧。').waitFor()
    await q.getByRole('button', { name: '通过' }).waitFor()
    await fits(q, 'a file to review')
    await go(q, '/#review-' + better)
    await q.getByText('已经在列表里，模拟器自动通过的。').waitFor()
    await q.context().close()
  }
  console.log('What the simulator said, and one that gave way: OK')

  for (const width of [1280, 390]) {
    // Somebody went on with our file: from the look at it before it is sent to the page that comes of it.
    const p = await open(await person('goes-on-' + width), width)
    const words = async (e: Locator) => (await e.innerText()).replace(/\s+/g, '')
    const sides = async () => {
      await p.locator('.cmp[aria-busy=false]').waitFor()
      const names = [p.locator('#na'), p.locator('#nb')].map((e) => e.innerText())
      return [...(await Promise.all(names)), await p.locator('#pa option').allTextContents()]
    }
    await go(p, '/#submit')
    const mine = { name: 'mine.tas', mimeType: 'text/plain', buffer: Buffer.from(onOurs) }
    await p.locator('#file').setInputFiles(mine)
    await p.getByRole('heading', { name: '2B，快 1 帧' }).waitFor()
    eq(await sides(), ['甲，收录版（402 帧）', '乙，你这份', ['官方版', '收录版（402 帧）', '你这份']])
    const said = await words(p.locator('.res'))
    assert.match(said, /你这份0:06\.817（401帧），收录版0:06\.834（402帧）。改了1间：r-03。/)
    assert.match(said, /你是在收录版（402帧）上改的，整份401帧，比官方版快4帧。/)
    await fits(p, 'a look at one that goes on with ours')

    // Ours has become a better one since.
    await p.locator('#file').setInputFiles({ ...mine, buffer: Buffer.from(onOlder) })
    await p.locator('.res p').filter({ hasText: '你是在以前的收录版（404 帧）上改的' }).waitFor()
    assert.match(await words(p.locator('.res')), /现在的收录版已经是402帧了，照样能交。/)
    eq((await sides())[0], '甲，以前的收录版（404 帧）')

    const data = {
      kind: 'tas',
      text: onOurs,
      how: '早 1 帧起跳',
      how_en: 'Jumps a frame earlier',
      by: 'Model X',
    }
    const res = await p.request.post(origin + '/api/next/submissions', { headers: { origin }, data })
    const { id } = (await res.json()) as { id: string }
    const set = (q: string) => env.db.pool.query(`update atelier_desk.submissions set ${q} where id=$1`, [id])
    await set("stage='listed',listed=now()")
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await go(p, '/#' + id)
    eq(await h1(p), '2B r-03-1f')
    assert.match(
      await words(p.locator('main')),
      /还没并进收录版。单独套在收录版（402帧）上就行，整章快1帧。还没过实机，帧数照交的人的计时。/,
    )
    eq((await sides()).slice(0, 2), ['甲，收录版', '乙，这处的改法'])
    await p.locator('#pa').selectOption('official')
    eq((await sides())[0], '甲，官方版')
    await fits(p, 'one that goes on with ours')
    // It can count for more rooms in our file than it has other keys in.
    const rooms = (list: string) => set(`d=jsonb_set(d,'{entry,rooms}','${list}')`)
    await rooms('["r-02","r-03"]')
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await go(p, '/#' + id)
    eq(await h1(p), '2B r-02、r-03-1f')
    const both = await words(p.locator('main'))
    assert.match(both, /单独套在收录版（402帧）上就行/)
    assert.match(both, /另外1间（r-02）按键和收录版一样，这里不比。/)
    await fits(p, 'one with a room that is not another way')
    // As many as are written out: on a phone they go on in the next line.
    await rooms(JSON.stringify(Array.from({ length: 12 }, (_, i) => 'room-' + (i + 10))))
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await go(p, '/#updates')
    const long = p.locator(`.came a[href="#${id}"]`)
    assert.match(await long.innerText(), /^\[room-10, room-11, .*, room-21\]$/)
    await fits(p, 'the updates with many rooms')
    await rooms('["r-03"]')
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    // On the page of the chapter it is a frame, beside those of ours.
    // How many frames the whole of it takes stands at the top as well, not only down where the files are.
    for (const [id, from] of [
      ['2b', '收录版'],
      ['3a', '官方版'],
    ]) {
      await go(p, '/#c-' + id)
      const [best, ...others] = await p.locator('.times small').allInnerTexts()
      const all = await p.locator('.vs .sub').allInnerTexts()
      eq([best, ...others], [`${all[0]}，${from}`, ...all.slice(1)])
      assert.match(all[0], /^\d+ 帧$/)
      await fits(p, 'the page of ' + id)
    }
    await go(p, '/#c-2b')
    // Below what the official version did is every file of ours.
    const versions = p.locator('.stairs.ours li')
    assert.match(await words(versions.last()), /第一版，和当时的官方版比。.*r-01-1f.*这一版.*下载/)
    assert(await p.locator('.stairs.ours a[href="#2b-r-01"]').count())
    // Both lists are drawn to one scale.
    const drawn = await p.locator('.stairs').evaluateAll((lists) =>
      lists.map((list) => {
        const { left, width } = list.querySelector('.bar')!.getBoundingClientRect()
        const from = /从 (\d+) /.exec(list.previousElementSibling!.textContent!)?.[1]
        const each = [...list.querySelectorAll('li')].map((li) => {
          const frames = +li.querySelector('.n')!.textContent! - +(from ?? 0)
          return li.querySelector('.bar i')!.getBoundingClientRect().width / frames
        })
        return { left, width, from, unit: Math.max(...each), off: Math.max(...each) - Math.min(...each) }
      }),
    )
    eq(drawn.length, 2)
    eq([drawn[0].left, drawn[0].width, drawn[0].from], [drawn[1].left, drawn[1].width, drawn[1].from])
    assert(
      Math.abs(drawn[0].unit - drawn[1].unit) < 0.05 && drawn.every((d) => d.off < 0.05),
      JSON.stringify(drawn),
    )
    const row = p.locator('.row').filter({ hasText: 'r-03' }).first() // behind it is the lead
    eq(await row.locator('.fr').innerText(), '-1f')
    // Two changes in one file: each is on the list, and what was sent in still has its page.
    await set(`played=true,d=jsonb_set(jsonb_set(d,'{entry,rooms}','["r-02","r-03"]'),'{entry,frames}','3')`)
    await env.db.pool.query(
      `insert into atelier_next.entries(id,chapter,status,brief,d)
       select id||'-'||n,chapter,'verified',entry||jsonb_build_object('id',id||'-'||n,'status','verified','how','',
         'by','[]'::jsonb,'frames',n,'rooms',jsonb_build_array('r-0'||n+1),
         'split',jsonb_build_object('of',id,'nth',n,'all',2)),entry-'{rooms,frames,how,by,status,into}'::text[]
       from atelier_desk.listed,generate_series(1,2) n where id=$1`,
      [id],
    )
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await go(p, '/#' + id)
    await p.getByRole('heading', { name: '拆成了 2 条' }).waitFor()
    eq(await p.locator('.pieces li').allInnerTexts().then((all) => all.map((s) => s.replace(/\s+/g, ''))), ['r-02-1f', 'r-03-2f']) // prettier-ignore
    await fits(p, 'what was sent in and is two changes')
    await p.locator('.pieces a').last().click()
    await p.getByText('和另外 1 条一起交的，说明在总的那一页。').waitFor()
    eq([await h1(p), p.url()], ['2B r-03-2f', `${origin}/#${id}-2`])
    await ready(p)
    assert.match(await words(p.locator('.facts')), /一起交的第2条，一共2条，总的那一页/)
    await fits(p, 'one of two changes')
    await go(p, '/#c-2b')
    eq(await p.locator(`.row a[href^="#${id}"]`).evaluateAll((all) => all.map((a) => a.getAttribute('href')).sort()), [`#${id}-1`, `#${id}-2`]) // prettier-ignore
    await go(p, '/#mine')
    await p.getByText('拆成了 2 条，分开列在下面。').waitFor()
    await env.db.pool.query("delete from atelier_next.entries where brief ? 'split'")
    await set('played=false')
    await set("stage='withdrawn',listed=null")
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await p.context().close()
  }
  console.log('One that goes on with our file: OK')

  // The same site with a simulator in the cloud. What that answers is made up here, from the frames of the two files.
  const sky = await cloud(undefined as never, 'key')
  const there = `http://127.0.0.1:${PORT + 1}`
  const quick = await serve(makeApp(env.db, there, [], repo.fetch, { url: sky.url, key: 'key' }), PORT + 1)
  for (const width of [1280, 390]) {
    let deaths: [string, number][] = []
    let wait = Promise.resolve()
    let gone = false
    sky.asked = []
    sky.first = async ({ tas, base }) => {
      await wait
      if (gone) return { status: 500 }
      const run = (text: string, deaths: [string, number][] = []) => {
        const n = frames(flat(split(text))).length
        const part = { start: 'a', stop: 'complete', detail: 'Completed', room: 'end', over: true, file: n, chapter: n, deaths, leaves: 0, rest: '' } // prettier-ignore
        return { of: 1, parts: [part], got: [] }
      }
      const runs = { official: run(base!), sent: run(tas, deaths) }
      return { body: { ok: true, runs, server: { ms: 900, waited_ms: 0 }, version: { commit: 'made-up' } } }
    }
    const session = await person('quick-' + width)
    const p = await open(session, width)
    await p.context().addCookies([
      { name: 'atelier', value: session, url: there },
      { name: 'atelier_signed', value: '1', url: there },
    ])
    const to = async (at: string) => {
      await p.goto('about:blank')
      await p.goto(there + at)
      await ready(p)
    }
    const desk = p.locator('.desk')
    const choose = (text: string) =>
      p
        .locator('#file')
        .setInputFiles({ name: 'mine.tas', mimeType: 'text/plain', buffer: Buffer.from(text) })
    const give = async (text: string) => {
      const data = { kind: 'tas', text, how: '早几帧就起跳', how_en: 'Jumps a frame earlier', by: 'Model X' }
      const res = await p.request.post(there + '/api/next/submissions', { headers: { origin: there }, data })
      eq(res.status(), 201)
      return ((await res.json()) as { id: string }).id
    }
    const [one, two, three] = width > 999 ? ['5B', '7B', '8B'] : ['6B', '7A', '8A']

    // From the form to the list, with a word about what is going on in between.
    await to('/#submit')
    await p.getByText('交上来当场用模拟器从头放一遍，一般几秒出结果。').waitFor()
    await choose(faster(one))
    await p.getByLabel('一句话说清怎么省的').fill('少走 1 帧就起跳')
    await p.getByLabel('怎么省的，英文').fill('Jumps after walking 1 frame less')
    let done = () => {}
    wait = new Promise((ok) => (done = ok))
    await p.getByRole('button', { name: '交上去' }).click()
    await desk.getByText('正在用模拟器从头放一遍，一般几秒出结果，最多一分钟。').waitFor()
    await fits(p, 'a file that is being played')
    let paint = () => {}
    const painted = new Promise<void>((ok) => (paint = ok))
    sky.draw = async (q) => {
      await painted
      return { body: drawnBy(q) }
    }
    done()
    await desk.getByText('过了，快 1 帧，已经进列表。').waitFor()
    assert.match(await desk.innerText(), /还差在真实游戏里从头放一遍/)
    await desk.getByText('画面正在做，几秒就好。').waitFor()
    await fits(p, 'a file that got through')
    const mine = new URL(p.url()).hash
    await desk.getByRole('link', { name: '看公开的那一页' }).click()
    await p.getByText('模拟器里从头放到尾过，还没过实机。').waitFor()
    await p.getByText('选的这两版的路线还没导出，先只比按键。').waitFor()
    paint()
    await p.getByText('还没导出路线，图里只有这处的改法。').waitFor()
    const at = `${there}/api/next/${new URL(p.url()).hash.slice(1)}.json`
    const { compare } = (await (await p.request.get(at)).json()) as Pick<Entry, 'compare'>
    assert.ok(compare[0].versions.find((v) => v.id === 'new')!.route)
    await to('/' + mine)
    await desk.getByText('画面做好了，就在下面。').waitFor()
    sky.draw = undefined

    // Another kind of file. The page says which one it takes it for, and that can be put right.
    const [by, red] = [width > 999 ? 2 : 3, repo.at(repo.head, '3HC.tas')!]
    const heading = (name: string) => p.locator('.res h2').filter({ hasText: name }).first().waitFor()
    await to('/#submit')
    await p.getByText('单章、无冲、收集、金草莓都收。').waitFor()
    await choose(edit(red, [['40,R', [`${40 - by},R`]]], by))
    await heading(`3HC，快 ${by} 帧`)
    const which = p.getByLabel('这是')
    eq(await which.inputValue(), '3HC')
    await fits(p, 'a file of another kind')
    await which.selectOption('1A')
    await heading('1A，认不出改自哪一版')
    await fits(p, 'one that is held against the wrong file')
    await which.selectOption('3HC')
    await p.getByLabel('一句话说清怎么省的').fill('早几帧就能出房')
    await p.getByLabel('怎么省的，英文').fill('Leaves the room some frames earlier')
    await p.getByRole('button', { name: '交上去' }).click()
    await desk.getByText(`过了，快 ${by} 帧，已经进列表。`).waitFor()
    await to('/#c-3hc')
    await p.getByRole('heading', { name: '待实机 1 处' }).waitFor()
    await p.getByText('这一份自己的改动，还没在真实游戏里从头放过。').waitFor()
    await fits(p, 'the page of that file')
    // Nobody can tell this one, so there is nothing to see before somebody says it.
    await to('/#submit')
    await choose('#lvl_r-01\n  80,D\n#lvl_r-02\n  81,D\n#lvl_r-03\n  82,D\nChapterTime: 0:04.131(243)\n')
    await heading('看不出是哪一份')
    eq([await which.inputValue(), await p.locator('#fill').count()], ['', 0])
    assert.ok((await which.locator('optgroup').first().getAttribute('label')) === '多半是这几份')
    await fits(p, 'a file that can be several')
    await which.selectOption('5B')
    await heading('5B，')
    await choose(repo.at(repo.head, '0 - Any%.tas')!)
    await heading('这是整局的稿子')
    await to('/#submit-lead')
    await p.getByLabel('哪一份').selectOption('3HC')
    eq(await p.getByLabel('哪间房').locator('option').allTextContents(), ['选一间', 'r-01', 'r-02', 'h-01'])

    // It dies. Put right, it is played once more.
    deaths = [['r-02', 7]]
    await to('/#mine-' + (await give(faster(two))))
    await desk.getByText('没放通过。').waitFor()
    await desk.getByText('自动审核没通过：死在 r-02，进房后第 7 帧。').waitFor()
    await fits(p, 'a file that did not')
    await desk.getByRole('link', { name: '改了再交' }).click()
    await p.getByText('改好再交，会重新放一遍。').waitFor()
    deaths = []
    await choose(faster(two, 0, 2))
    await p.getByRole('heading', { name: two + '，快 2 帧' }).waitFor()
    await p.getByRole('button', { name: '交上去' }).click()
    await desk.getByText('过了，快 2 帧，已经进列表。').waitFor()
    await desk.getByText('画面要等实机放过再有。').waitFor()

    // Nobody answers. It is not asked again before the page is loaded anew.
    gone = true
    sky.asked = []
    const id = await give(faster(three))
    await to('/#mine-' + id)
    await desk.getByText('这会儿放不了，晚点会自动审，不用再交。').waitFor()
    await fits(p, 'a file that nobody could play')
    await p.getByRole('link', { name: '‹ 我交的' }).click()
    await p.locator('.stc').filter({ hasText: '待审' }).waitFor()
    eq(sky.asked.length, 1)
    // The page about them asks as well, when some time has gone by, and it comes among the public ones.
    gone = false
    await env.db.pool.query("delete from atelier.quotas where id like 'judge-soon:%'")
    await to('/#mine')
    await p.locator('.stc').filter({ hasText: '待审' }).waitFor({ state: 'detached' })
    eq(sky.asked.length, 2)
    eq(await p.locator(`.list.more a[href="#mine-${id}"]`).count(), 1)

    // Ours plays that room in another way: it holds, and what it saves is counted elsewhere.
    await to('/#mine-' + (await give(faster('2B', 0, width > 999 ? 3 : 4))))
    await desk.getByText('放过了。').waitFor()
    assert.match(await desk.innerText(), /并进收录版快几帧要另外算.*算好自动进列表，不用再交。/)
    await fits(p, 'a file that waits to be counted')

    // The keys of a lead are not played. They are drawn once it is let in, up to where she dies.
    await env.db.pool.query("delete from atelier.quotas where id like 'judge-ms:%'")
    sky.draw = (q) => ({ body: drawnBy(q, ['r-01', 5]) })
    const line = ROOMS['2B'][1][1][1]
    const text = edit(repo.at(repo.head, '2B.tas')!, [[line, [line.replace(/\d+/, (n) => `${+n - by}`)]]], by)
    const lead = {
      kind: 'lead',
      chapter: '2B',
      rooms: ['r-01', 'r-02'],
      how: '第二间早起跳',
      how_en: 'Jumps earlier in the second room',
      by: 'X',
      text,
    }
    const res = await p.request.post(there + '/api/next/submissions', {
      headers: { origin: there },
      data: lead,
    })
    const { id: hint } = (await res.json()) as { id: string }
    await to('/#mine-' + hint)
    await desk.getByText('等管理员看，通过以后才公开。').waitFor()
    const boss = await person('quick-boss-' + width, { role: 'admin' })
    const yes = await fetch(`${there}/api/next/submissions/${hint}/decision`, {
      method: 'POST',
      headers: { cookie: 'atelier=' + boss, origin: there, 'content-type': 'application/json' },
      body: JSON.stringify({ rev: 1, accept: true }),
    })
    eq(yes.status, 200)
    await to('/#mine-' + hint)
    await desk.getByText('画面做好了，就在下面。').waitFor()
    await to('/#' + hint)
    await p.locator('.cmp[aria-busy=false]').waitFor()
    await p.locator('#what').filter({ hasText: '乙死在第 5 帧。' }).waitFor()
    await fits(p, 'a lead that was drawn')
    await p.locator('#rms button').nth(1).click()
    await p.getByText('这条线索没走到这间房，图里只有官方版。按键照样能比。').waitFor()
    await fits(p, 'a room where she never comes')
    sky.draw = undefined
    await env.db.pool.query('delete from atelier_desk.submissions where owner=$1', ['quick-' + width])
    // Two times nobody answered. After that there is not enough left of the day for another one.
    await env.db.pool.query("delete from atelier.quotas where id like 'judge-ms:%'")
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    await p.context().close()
  }
  await quick.close()
  await sky.close()
  console.log('Played in the cloud as soon as it is sent: OK')

  {
    const time = new Date().toISOString()
    const discord = (n: number) =>
      person('d_' + n, { provider: hash('discord:' + n), admitted: false }, { method: 'discord', time })
    const p = await open(await discord(1), 390)
    await go(p, '/#me')
    await fits(p, 'the account')
    await p.getByRole('link', { name: '加上用户名和密码' }).click()
    await p.getByLabel('用户名').fill('yq-discord')
    await p.getByLabel('密码', { exact: true }).fill('zqpassword-discord')
    await p.getByLabel('再输一遍').fill('zqpassword-discord')
    await p.getByRole('button', { name: '加上' }).click()
    await p.getByRole('button', { name: '存好了' }).click()
    await p.getByText('这个号已经有用户名和密码了').waitFor()
    await p.context().close()

    const q = await open(await discord(2))
    await go(q, '/#me-join')
    await q.getByLabel('另一个号的用户名').fill('yq-browser')
    await q.getByLabel('另一个号的密码').fill('zqpassword-browser')
    const join = q.getByRole('button', { name: '并到一起' })
    await join.click()
    await q.getByText('再点一次就并').waitFor()
    // It is the one with the token, so it can not be the one that goes.
    await q.getByLabel('现在这个').check()
    await join.click()
    await q.getByRole('alert').filter({ hasText: '不是空的' }).waitFor()
    await q.getByLabel('用户名登录的那个').check()
    await join.click()
    await q.getByText('再点一次就并').waitFor()
    await join.click()
    await q.getByRole('heading', { name: '账号设置', exact: true }).waitFor()
    eq(await q.locator('#now').innerText(), 'Browser')
    // Too long ago: it asks for Discord once more.
    const old = new Date(Date.now() - 11 * 60e3).toISOString()
    const late = await person('d_3', { provider: hash('discord:3') }, { method: 'discord', time: old })
    const r = await open(late)
    await go(r, '/#me-password')
    eq(await r.getByRole('link', { name: '用 Discord 再登录一次' }).getAttribute('href'), '/api/next/login?to=me-password') // prettier-ignore
  }
  console.log('A password for a Discord account, and two accounts made one: OK')

  for (const width of [1280, 390]) {
    const p = await open(await person('boss-' + width, { role: 'admin' }), width)
    await env.db.pool.query('insert into atelier_desk.keepers values ($1)', ['boss-' + width])
    const id = 'guest-' + width
    await person(id)
    await go(p, '/#mine')
    await p.getByRole('link', { name: '管理' }).click()
    await p.getByRole('heading', { name: '管理', exact: true }).waitFor()
    await fits(p, 'the page of administrators')
    const card = p.locator(`.who[data-id="${id}"]`)
    const press = async (what: string, twice = false) => {
      await card.locator('summary').click()
      await card.getByRole('button', { name: what, exact: true }).click()
      await card.getByRole('alert').filter({ hasText: '先写原因' }).waitFor()
      await card.locator('input').fill('试一下这个按钮')
      await card.getByRole('button', { name: what, exact: true }).click()
      if (twice) {
        await p.waitForTimeout(700)
        await card.getByRole('button', { name: what, exact: true }).click()
      }
      await p
        .locator('#did')
        .filter({ hasText: `${id}：${what}` })
        .waitFor()
    }
    const now = async () => (await rowOf(env.db, 'accounts', id))!
    await press('停用', true)
    eq((await now()).suspended, true)
    await press('恢复')
    await press('设为管理员', true)
    eq([(await now()).suspended, (await now()).role], [false, 'admin'])
    await press('取消管理员', true)
    eq((await now()).role, 'contributor')
    await p.locator('.stack').filter({ hasText: '试一下这个按钮' }).waitFor()
    await fits(p, 'the page of administrators with changes')
    await p.context().close()
  }
  console.log('Administrators and accounts: OK')

  await put(env.db, 'accounts', { id: 'p_ada', name: '阿达', role: 'contributor' })
  await people(env.db.pool, ['sign', 'Player A', '阿达'], true)
  for (const width of [1280, 390]) {
    // From a name in a list to what they did, and from there to one of the things.
    const p = await open('', width)
    const numbers = async () => (await p.locator('.sums b').allInnerTexts()).map(Number)
    await go(p, '/#c-2b')
    await p.locator('.row .who a').first().click()
    await p.getByRole('heading', { name: '阿达' }).waitFor()
    assert.equal(decodeURIComponent(new URL(p.url()).hash), '#u-阿达')
    eq((await numbers()).slice(1), [3, 2, 3])
    eq(await p.locator('.sums dt').allInnerTexts(), ['总优化', '收录版采纳', '做成', '线索'])
    eq(await p.locator('.list.more .row').count(), 5, 'two of 2B and the leads')
    await fits(p, 'the page about somebody')
    eq(await p.locator('.ways, .asking').count(), 0)
    // As many as there, on the page that only keepers see. Nothing of it came from the account itself.
    const boss = await open(await person('boss-' + width, { role: 'admin' }), width)
    await go(boss, '/#admin')
    const says = (id: string) => boss.locator(`.who[data-id="${id}"] summary .sub`).allInnerTexts()
    eq(await says('p_ada'), ['列表里 5 条，其中自己交的 0 条'])
    eq(await says('boss-' + width), ['列表里 0 条'])
    await boss.context().close()
    await p.locator('.tabs a').filter({ hasText: '线索' }).click()
    await p.locator('.tabs a[aria-current]').filter({ hasText: '线索' }).waitFor()
    await ready(p)
    eq(await p.locator('.list.more .row').count(), 3)
    // Beside the name a click opens the thing itself.
    await p.locator('.row').filter({ hasText: '人再高一点' }).locator('.how').click({ force: true })
    await p.getByText('人再高一点就接得上').first().waitFor()
    await p.waitForURL(/#3a-r-02-lead$/)
    await ready(p)
    await p.locator('main a[href^="#u-"]').first().click()
    await p.getByRole('heading', { name: '阿达' }).waitFor()
    await go(p, '/#u-nobody')
    eq(await h1(p), '没有这个人')
    await p.context().close()

    // One character is enough for a password. Then the way to become an administrator, and out again.
    const id = 'newcomer-' + width
    const q = await open('', width)
    await go(q, '/#mine')
    await q.getByRole('button', { name: '登录' }).click()
    await q.getByRole('link', { name: '注册一个' }).click()
    await q.getByRole('heading', { name: '注册', exact: true }).waitFor()
    await q.getByLabel('用户名').fill('yq-' + id)
    await q.getByLabel('别人看到的名字').fill(id)
    await q.getByLabel('密码', { exact: true }).fill('1')
    await q.getByLabel('再输一遍').fill('1')
    await q.getByRole('button', { name: '注册' }).click()
    await q.getByRole('button', { name: '存好了' }).click()
    await q.getByRole('heading', { name: id }).waitFor()
    eq(await q.locator('#who b').innerText(), id)
    await fits(q, 'the own page')
    await q.getByText('申请当管理员').click()
    await q.getByRole('button', { name: '交上去' }).click()
    await q.getByRole('alert').filter({ hasText: /./ }).waitFor()
    await q.getByLabel('为什么想当').fill('想帮忙看线索')
    await q.getByRole('button', { name: '交上去' }).click()
    await q.getByText('申请当管理员：在等管理员看。').waitFor()

    const r = await open(await person('helper-' + width, { role: 'admin' }), width)
    const card = r.locator('.ask').filter({ hasText: id })
    await go(r, '/#admin')
    eq(await r.locator('.people').count(), 0, 'the accounts are for the keepers')
    await card.getByRole('button', { name: '拒绝' }).click()
    await card.getByRole('alert').filter({ hasText: '先写原因' }).waitFor()
    await card.getByLabel('要拒绝，先写原因').fill('先交几份看看')
    await card.getByRole('button', { name: '拒绝' }).click()
    await r
      .locator('#did')
      .filter({ hasText: `${id} 的申请拒绝了` })
      .waitFor()
    await go(q, '/#mine')
    await q.getByText('先交几份看看').waitFor()
    await q.getByText('申请当管理员', { exact: true }).click()
    await q.getByLabel('为什么想当').fill('已经交过两份了')
    await q.getByRole('button', { name: '交上去' }).click()
    await q.getByText('申请当管理员：在等管理员看。').waitFor()
    await go(r, '/#admin')
    await fits(r, 'who asks')
    const yes = card.getByRole('button', { name: '同意' })
    await yes.click()
    await card.getByText('再点一次就同意').waitFor()
    await r.waitForTimeout(700)
    await yes.click()
    await r
      .locator('#did')
      .filter({ hasText: `${id} 现在是管理员了` })
      .waitFor()
    await go(q, '/#mine')
    await q.locator('.ways').getByRole('link', { name: '审核' }).waitFor()
    await r.context().close()

    await go(q, '/#me')
    await q.getByText('注销账号').click()
    await fits(q, 'giving the account up')
    const close = q.locator('form').filter({ hasText: '找不回来' })
    await close.getByLabel('密码', { exact: true }).fill('1')
    await close.getByRole('button', { name: '注销' }).click()
    await q.getByText('再点一次就注销').waitFor()
    await q.waitForTimeout(700)
    await close.getByRole('button', { name: '注销' }).click()
    await q.locator('main[data-page=home]').waitFor()
    await go(q, '/#mine')
    eq(await h1(q), '我交的')
    await q.context().close()
  }
  console.log('The page about somebody, asking to be an administrator, and closing an account: OK')

  {
    // What the account for that sent in for somebody who has none.
    await person('p_proxy', { name: '代交-Proxy', admitted: true, proxy: true })
    const secret = 'at_proxy'
    const later = new Date(Date.now() + 864e5).toISOString()
    await put(env.db, 'agents', {
      id: 'a_proxy',
      owner: 'p_proxy',
      name: '代交',
      scopes: ['candidate:write'],
    })
    await put(env.db, 'tokens', { id: hash(secret), owner: 'p_proxy', agent: 'a_proxy', expires: later })
    const res = await fetch(origin + '/api/next/submissions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret },
      body: JSON.stringify({ kind: 'tas', text: faster('3C'), how: '收录自 finder', how_en: 'Collected from finder', by: 'finder with Model X' }), // prettier-ignore
    })
    eq(res.status, 201)
    const { id } = (await res.json()) as { id: string }
    await env.db.pool.query(
      `update atelier_desk.submissions set stage='listed',listed=now(),log=log||'[{"what":"listed"}]' where id=$1`,
      [id],
    )
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
    for (const width of [1280, 390]) {
      const p = await open('', width)
      await go(p, '/#c-3c')
      const who = p.locator(`.row:has(a[href="#${id}"]) .who a`)
      assert.match(await who.innerText(), /^finder\swith\sModel\sX$/)
      eq(await who.getAttribute('href'), '#u-finder')
      await go(p, '/#' + id)
      const facts = (await p.locator('main').innerText()).replace(/\s+/g, ' ')
      assert.match(facts, /谁 finder with Model X 交的人 代交-Proxy 代交的账号，不是本人交的/)
      eq(await p.locator('main a[href="#u-finder"]').count(), 1, 'only who found it leads there')
      await fits(p, 'one that was sent in for somebody')
      await p.locator('main a[href="#u-finder"]').click()
      await p.getByRole('heading', { name: 'finder' }).waitFor()
      await p.getByText('还没有账号，这些是代交的。').waitFor()
      eq(await p.locator('.list.more .row').count(), 1)
      await fits(p, 'the page about somebody without an account')
      await go(p, '/#updates')
      await p.getByText('上传者 代交-Proxy').waitFor()
      eq(await p.locator('main a[href*="Proxy"], main a[href^="#u-%E4"]').count(), 0)
      const boss = await open(await person('boss-' + width, { role: 'admin' }), width)
      await go(boss, '/#admin')
      const card = boss.locator('.who[data-id="p_proxy"]')
      eq(await card.locator('summary .sub').allInnerTexts(), ['替别人交的，列表里 1 条，算归属里的人的'])
      await card.locator('summary').click()
      await card.getByText('登录不了，只认令牌').waitFor()
      eq(await card.getByRole('button').allInnerTexts(), ['停用'])
      await fits(boss, 'the account that sends in for others')
      await boss.context().close()
      await p.context().close()
    }
    await env.db.pool.query('delete from atelier_desk.submissions where id=$1', [id])
    await env.db.pool.query('update atelier.accounts set d=d||\'{"name":"Proxy"}\' where id=\'p_proxy\'')
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
  }
  console.log('What was sent in for somebody without an account: OK')
  for (const width of [1280, 390]) {
    // A -0f: what it is earlier in one room is lost again in a later one. It stands among those that are done, and the
    // lead that goes on from it leads there and back.
    const p = await open('', width)
    const ID = '2b-r-01'
    const by_room = [
      { room: 'r-01', frames: 1, say: '早 1 帧<起跳>', say_en: 'Jumps 1f earlier' },
      { room: 'r-02', frames: -1, say: '等 r-03 的圆刺周期', say_en: 'Waits for the spinner cycle in r-03' },
    ]
    // There can be a longer explanation as well.
    const wide = width > 900
    const level = { frames: 0, by_room, short: 'x', short_en: 'x', ...(!wide && { how: '' }) }
    const lines = ['-1f [r-01] 早 1 帧<起跳>', '+1f [r-02] 等 r-03 的圆刺周期']
    const goesOn = { zero_by: ID, gap: '还差 2 帧凑满 3 帧', gap_en: '2 frames short of a full 3' }
    const change = async (url: string | RegExp, edit: (json: any) => void) =>
      p.route(url, async (route) => {
        const response = await route.fetch()
        const json = await response.json()
        edit(json)
        await route.fulfill({ response, json })
      })
    await change('**/api/next/index.json*', (json: Index) => {
      Object.assign(
        json.entries.find((e) => e.id === ID)!,
        level,
      )
      Object.assign(
        json.entries.find((e) => e.id === '2b-r-03-lead')!,
        goesOn,
      )
    })
    await change(`**/api/next/${ID}.json*`, (json: PlacePage) => {
      json.download!.frames = json.base.frames
      Object.assign(json, level)
    })
    await change('**/api/next/2b-r-03-lead.json*', (json: PlacePage) => {
      Object.assign(json, goesOn)
    })
    await change('**/api/next/chapters/2b.json*', (json: ChapterPage) => {
      json.versions.at(-1)!.places = [{ id: ID, rooms: ['r-01'], ...level }]
    })
    await change('**/api/next/updates.json*', (json: Updates) => {
      const time = { time: '0:01.000', frames: 60 }
      const spot = { id: ID, chapter: '2B', rooms: ['r-01'], status: 'verified' as const, by: ['Lin'] }
      const files = [{ chapter: '2B', was: time, now: time }]
      const add = [{ ...spot, ...level }]
      json.batches = [{ at: '2040-01-09T00:00:00Z', by: 'Lin', add, change: [], gone: [], files }]
    })
    const text = async (e: Locator) => (await e.innerText()).replace(/\s+/g, ' ').trim()
    await go(p, '/#c-2b')
    const row = p.locator('.row').filter({ has: p.locator(`a[href="#${ID}"]`) })
    const each = async (e: Locator) => (await e.locator('.each').allInnerTexts()).map((s) => s.trim())
    eq([await text(row.locator('.fr')), await each(row)], ['-0f', lines])
    eq(await row.getAttribute('data-s'), 'fast')
    assert.match(await text(p.locator('.stairs.ours li').first()), /r-01 -1f，r-02 \+1f。/)
    await fits(p, 'a -0f in the list')
    await go(p, '/#' + ID)
    assert.match((await h1(p)).replace(/\s+/g, ' '), /^2B r-01 ?-0f$/)
    eq(await each(p.locator('.say')), lines)
    eq(await p.locator('details.full').count(), +wide, 'the longer one, where there is one')
    const card = p.locator('.use .ok')
    assert.match(
      await text(card),
      /^已经并进收录版。单独套在官方版上就行。整章计时不变（-0f）。再凑几帧就能真快，见线索 2B r-03（还差 2 帧凑满 3 帧）。/,
    )
    await fits(p, 'a -0f')
    await card.getByRole('link', { name: '2B r-03' }).click()
    await p.locator('h1').filter({ hasText: 'r-03' }).waitFor()
    assert.match(await text(card), /早的 1 帧已经以 -0f 并进收录版，见 2B r-01。/)
    await fits(p, 'the lead that goes on from a -0f')
    await card.getByRole('link', { name: '2B r-01' }).click()
    await p.locator('h1').filter({ hasText: '-0f' }).waitFor()
    await go(p, '/#updates')
    const batch = p.locator('.batch').first()
    eq(await text(batch.locator('.sum')), '总 -0f')
    eq(await text(batch.locator('.came')), '-0f 2B 0:01.000(60) -1f [r-01] +1f [r-02]')
    await fits(p, 'the batch of a -0f')
    await go(p, '/?lang=en#' + ID)
    assert.match(
      await text(card),
      /The whole chapter takes as long as before \(-0f\)\. With a few more frames it gets faster for real, see the lead 2B r-03 \(2 frames short of a full 3\)\./,
    )
    eq(
      await each(p.locator('.say')),
      by_room.map((x, n) => `${n ? '+' : '-'}1f [${x.room}] ${x.say_en}`),
    )
    await fits(p, 'a -0f in English')
    await go(p, '/?lang=en#2b-r-03-lead')
    assert.match(await text(card), /The 1 frame that it is early so far is in the Atelier version already, as a -0f: see 2B r-01\./) // prettier-ignore
    await p.unrouteAll()
    await p.context().close()
  }
  console.log('A change that saves nothing in the end: OK')
  for (const width of [1280, 390]) {
    // A lead with its keys: both ways to play the room, and that it is not done.
    const p = await open('', width)
    const card = p.locator('.use')
    const words = async (e: Locator) => (await e.innerText()).replace(/\s+/g, ' ')
    await go(p, '/#6c-r-01-lead')
    await p.locator('.cmp[aria-busy=false]').waitFor()
    assert.match(await words(card), /^线索，没做成，没核过。还差 2 帧。补上以后可能省 1f。/)
    assert.match(await words(card), /放得到底，总计时不变（-0f）.*状态 线索 -0f，还没做成/)
    eq(await p.locator('main h2').first().innerText(), '两条路线')
    eq(await p.locator('#rms button').allInnerTexts(), ['r-01', 'r-02'])
    const load = p.getByRole('link', { name: '下载这份 6C.tas' })
    const [file] = await Promise.all([p.waitForEvent('download'), load.click()])
    eq(file.suggestedFilename(), '6c-r-01-lead.tas')
    await card.getByRole('button', { name: /^复制新按键/ }).first().click() // prettier-ignore
    await p.locator('#did').filter({ hasText: /./ }).waitFor()
    await fits(p, 'a lead with its keys')
    // This one was made from ours, and she dies on the way.
    await go(p, '/#2b-r-03-lead')
    await p.locator('.cmp[aria-busy=false]').waitFor()
    assert.match(await words(card), /不一定放得到底。.*改自 收录版/)
    eq(await p.locator('#nb').innerText(), '乙，这条线索')
    eq(await p.locator('#na').innerText(), '甲，收录版')
    assert.match(await p.locator('#what').innerText(), /乙死在第 39 帧。$/)
    // What comes after that is on neither side the same or different. The line on which she dies is the same.
    for (const side of ['#ta', '#tb']) {
      const all = await p.locator(side + ' > span').evaluateAll((x) => x.map((e) => [e.className, e.querySelector('u')!.textContent!.trim()])) // prettier-ignore
      eq(all.slice(-2), [['', '31,L,X'], ['m', '… 没走到 4 行']], side) // prettier-ignore
    }
    assert.match(await p.locator('#cap').innerText(), /，细的是没走到的，/)
    await p.locator('#fw').focus()
    // Keys do nothing until the browser has told that the picture came into view.
    const dies = p.locator('#lead').filter({ hasText: '乙死在第 39 帧' })
    for (let i = 0; i < 99 && !(await dies.count()); i++) await p.keyboard.press('Shift+ArrowRight')
    await dies.waitFor()
    await fits(p, 'a lead that dies')
    await go(p, '/#all-lead')
    eq(
      (await p.locator('.stc').filter({ hasText: '-0f' }).allInnerTexts()).map((s) => s.trim()),
      ['线索 -0f'],
    )
    await p.context().close()

    // Somebody sends one in with a file. It is a lead all the same.
    const q = await open(await person('lead-' + width), width)
    await go(q, '/#submit-lead')
    const has = q.locator('#has')
    const attach = (name: string, text: string) =>
      q.locator('#f-file').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    const chapter = width > 999 ? '1C' : '3C'
    await q.getByLabel('哪一份').selectOption(chapter)
    await q.getByLabel('哪间房').selectOption('r-01')
    await q.getByLabel('一句话说清怎么省的').fill('早起跳，差一点够到')
    await q.getByLabel('归属').fill('Model X')
    eq(await q.getByRole('button', { name: '不附了' }).isVisible(), false)
    await attach('long.tas', 'x'.repeat(130_000))
    await has.filter({ hasText: 'long.tas 太大了，最多 120 KB' }).waitFor()
    await attach('other.tas', faster('5B'))
    await has.filter({ hasText: '附着 other.tas' }).waitFor()
    // Beside each other where there is room, and what is missing is told below the first box of it.
    await q.getByLabel('试过什么', { exact: false }).first().fill('早一帧松手，没用。\n\n晚一帧，也没用。')
    const [left, right] = await q.locator('[name=how],[name=how_en]').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().toJSON() as DOMRect)) // prettier-ignore
    eq([left.top === right.top, left.left === right.left], width > 999 ? [true, false] : [false, true])
    await fits(q, 'the form of a lead')
    await q.getByRole('button', { name: '交上去' }).click()
    await q.locator('[name=how_en] + #wrong').filter({ hasText: /还缺英文的“怎么省的”（how_en）、英文的“试过什么”（tried_en）/ }).waitFor() // prettier-ignore
    await fits(q, 'a lead in one language')
    await q.getByLabel('怎么省的，英文').fill('Jumps early, a little short')
    await q
      .getByLabel('试过什么，英文')
      .fill('Let go a frame earlier: no use.\nA frame later: no use either.')
    await q.getByRole('button', { name: '交上去' }).click()
    await q.locator('#wrong').filter({ hasText: `和 ${chapter} 的哪一版官方文件都差太多` }).waitFor() // prettier-ignore
    await fits(q, 'a file of another chapter')
    await q.getByRole('button', { name: '不附了' }).click()
    eq(await has.innerText(), '')
    await attach('mine.tas', faster(chapter))
    await q.getByRole('button', { name: '交上去' }).click()
    await q.locator('.desk').getByText('等管理员看，通过以后才公开。').waitFor()
    await q.getByText('线索，没做成，没核过。').waitFor()
    await q.locator('.cmp[aria-busy=false]').waitFor()
    await fits(q, 'a lead that waits')
    const id = new URL(q.url()).hash.replace('#mine-', '')
    // It is still there when somebody puts the words right.
    await go(q, '/#edit-' + id)
    eq(await has.innerText(), `附着 ${chapter}_r-01_lead.tas`)
    eq(await q.getByLabel('怎么省的，英文').inputValue(), 'Jumps early, a little short')
    eq((await q.getByLabel('试过什么，英文').inputValue()).split('\n').length, 2)
    const r = await open(await person('reader-' + width, { role: 'admin' }), width)
    await go(r, '/#review-' + id)
    await r.getByText('附了一份 .tas，网站只查了格式').waitFor()
    assert.match(
      await r.locator('.desk .facts').innerText(),
      /English\s+Jumps early, a little short\nLet go a frame earlier/,
    )
    await fits(r, 'a lead with a file, for a reviewer')
    await q.context().close()
    await r.context().close()
  }
  console.log('Leads with their keys: OK')

  await fives(env.db, repo)
  for (const width of [1280, 390]) {
    // Sent in as 5S, and it counts for 5A: whoever sent it reads why, and nothing came back to them.
    const who = 'seeker-' + width
    const session = await person(who)
    const text = shorter([width === 390 ? 1 : 2])
    const form = { kind: 'tas', text, how: '走上面，早 1 帧', how_en: 'Takes the top', by: who }
    const res = await app.request('/api/next/submissions', {
      method: 'POST',
      headers: { origin, cookie: 'atelier=' + session, 'content-type': 'application/json' },
      body: JSON.stringify(form),
    })
    const { id } = (await res.json()) as { id: string }
    const file = Buffer.from(asFiveA(text))
    await move(env.db.pool, { id, chapter: '5A', file, sha: hash(text) }, true, repo.fetch)
    const now = id.replace('5s', '5a')
    const say = '交的是 5S。这几间单章 5A 也读，换成 5A 记。'
    const p = await open(session, width)
    await go(p, '/#mine')
    const row = p.locator('.row').filter({ hasText: say })
    eq([await row.count(), await p.locator('.row').count()], [1, 1])
    assert.doesNotMatch(await p.locator('main').innerText(), /退回|撤回/)
    await fits(p, 'the own page with one that was moved')
    // The number it had leads there, and what was sent is still to be had.
    await go(p, '/#mine-' + id)
    await p.getByText(say).waitFor()
    eq([p.url(), await h1(p)], [`${origin}/#mine-${now}`, `5A ${width === 390 ? 's-01' : 's-02'}待算`])
    const load = p.waitForEvent('download')
    await p.getByRole('link', { name: '下载你交的那份 5S.tas' }).click()
    eq(readFileSync(await (await load).path(), 'utf8'), text)
    await fits(p, 'one that was moved')
    await go(p, `/?lang=en#mine-${id}`)
    await p.getByText('Submitted as 5S. Chapter 5A plays these rooms too, so it counts for 5A.').waitFor()
    await p.getByRole('link', { name: 'Download the 5S.tas you submitted' }).waitFor()
    await fits(p, 'one that was moved, in English')
    await p.context().close()
    const r = await open(await person('seeker-boss-' + width, { role: 'admin' }), width)
    await go(r, '/#review-' + id)
    await r.locator('.desk .facts').getByText('5S.tas 这几间单章 5A 也读，换成 5A 记。').waitFor()
    eq(r.url(), `${origin}/#review-${now}`)
    assert.doesNotMatch(await r.locator('main').innerText(), /退回过/)
    await fits(r, 'one that was moved, for a reviewer')
    await r.context().close()
  }
  console.log('One that counts for another file: OK')

  for (const width of [1280, 390]) {
    // Its keys hold and the time in it was wrong. The simulator is not here, so what it does is written down by hand.
    const who = 'hasty-' + width
    const session = await person(who)
    const right = shorter([width === 390 ? 1 : 2], 3)
    const [[kind, { frames: is }]] = Object.entries(times(split(right))) as [Kind, Timing][]
    const came = withTime(right, kind, is + 1)!
    const p = await open(session, width)
    const data = { kind: 'tas', text: came, how: '走上面，早 2 帧', how_en: 'Takes the top', by: who }
    const res = await p.request.post(origin + '/api/next/submissions', { headers: { origin }, data })
    const { id } = (await res.json()) as { id: string }
    const known = { ...(await knownOf(env.db.pool, repo.fetch)), on: null }
    const made = await fromFile(right, { chapter: '5S' }, known)
    const find = 'select d from atelier_desk.submissions where id=$1'
    const { d } = (await env.db.pool.query(find, [id])).rows[0]
    const at = '2030-01-05T00:00:00Z'
    const time = { was: is + 1, is, sha: hash(came) }
    const log = [{ at, what: 'retimed', sim: 'cloud-x', time }, { at, what: 'passed', sim: 'cloud-x' }] // prettier-ignore
    await env.db.pool.query(
      'update atelier_desk.submissions set d=$2,sha=$3,body=$4,rev=rev+1,log=log||$5::jsonb where id=$1',
      [id, JSON.stringify(instead(d, made)), hash(right), gzipSync(right), JSON.stringify(log)],
    )
    const say = `末行计时原来写的 ${is + 1}，放出来是 ${is}，已经改过来了。`
    await go(p, '/#mine')
    eq(await p.locator('.row').filter({ hasText: say }).count(), 1)
    await fits(p, 'the own page with one that got the right time')
    await go(p, '/#mine-' + id)
    await p.getByText(say).waitFor()
    const all = (await p.locator('main').innerText()).replace(/\s+/g, '')
    assert.match(all, /放过了。模拟器里从头放到尾，没死。并进收录版快几帧要另外算/)
    assert.doesNotMatch(all, /退回|没放通过|计时是交的人写的/)
    const load = p.waitForEvent('download')
    await p.getByRole('link', { name: '下载你交的那份 5S.tas' }).click()
    eq(readFileSync(await (await load).path(), 'utf8'), came)
    await fits(p, 'one that got the right time')
    await go(p, `/?lang=en#mine-${id}`)
    await p.getByText(`The last line said ${is + 1}, but the file plays as ${is}, so the time was corrected.`).waitFor() // prettier-ignore
    await fits(p, 'one that got the right time, in English')
    await p.context().close()
    const r = await open(await person('hasty-boss-' + width, { role: 'admin' }), width)
    await go(r, '/#review-' + id)
    await r.locator('.desk .facts').getByText(`5S.tas ${say}`).waitFor()
    const checked = (await r.locator('.desk').innerText()).replace(/\s+/g, '')
    assert.match(checked, /计时是模拟器里从头放到尾的（模拟器版本cloud-x）。/)
    assert.doesNotMatch(checked, /退回过/)
    await fits(r, 'one that got the right time, for a reviewer')
    await r.context().close()
  }
  console.log('One whose time was put right: OK')

  for (const width of [1280, 390]) {
    // One that failed by mistake and was put back: whoever sent it reads that, and nothing calls it returned.
    const who = 'back-' + width
    const p = await open(await person(who), width)
    const data = { kind: 'tas', text: shorter([width === 390 ? 1 : 2], 2), how: '早 2 帧起跳', how_en: 'Jumps 2f earlier', by: who } // prettier-ignore
    const res = await p.request.post(origin + '/api/next/submissions', { headers: { origin }, data })
    const { id } = (await res.json()) as { id: string }
    const at = '2030-01-05T00:00:00Z'
    const say = '上次退回是流水线量错了，已经放回来了，不用再交。'
    const set = async (stage: string, ...log: object[]) => {
      const q = `update atelier_desk.submissions set stage=$2,listed=case when $2='listed' then now() end,rev=rev+1,log=log||$3::jsonb where id=$1` // prettier-ignore
      await env.db.pool.query(q, [id, stage, JSON.stringify(log)])
      await env.db.pool.query('update atelier_next.state set rev=rev+1')
    }
    await set('returned', { at, what: 'listed' }, { at, what: 'failed', reason: '并进来不省帧' })
    await go(p, '/#mine')
    await p.getByText('1 条退回了，等你改。').waitFor()
    await set('listed', { at, what: 'restored' })
    await go(p, '/#mine')
    const note = p.locator('.found').filter({ hasText: say })
    assert.doesNotMatch(await p.locator('body').innerText(), /退回了|退回的原因|不省帧/)
    await fits(p, 'the own page with one that was put back')
    await note.getByRole('link').click()
    await p.locator('.desk').getByText(say).waitFor()
    assert.match(await p.locator('.desk').innerText(), /进列表了，待实机。/)
    assert.doesNotMatch(await p.locator('main').innerText(), /退回了|退回的原因|不省帧/)
    await fits(p, 'one that was put back')
    await go(p, `/?lang=en#mine-${id}`)
    await p.getByText('It is on the list again, and you do not have to send it again.').waitFor()
    await fits(p, 'one that was put back, in English')
    await p.context().close()
    const q = await open('', width)
    await go(q, '/#' + id)
    assert.doesNotMatch(await q.locator('main').innerText(), /退回|量错/)
    await q.context().close()
    await env.db.pool.query('delete from atelier_desk.submissions where id=$1', [id])
    await env.db.pool.query('update atelier_next.state set rev=rev+1')
  }
  console.log('One that failed by mistake: OK')

  await held({ origin, open, person, go, fits })
  await english({ browser, origin, db: env.db, person, faster, errors })
  // The browser itself writes down every answer that is a refusal. Those were asked for here.
  eq(
    errors.filter((e) => !/Failed to load resource.*(?:40[0149]|422)/.test(e)),
    [],
  )
} catch (e) {
  for (const context of browser.contexts())
    for (const p of context.pages()) {
      console.log(p.url(), (await p.locator('main').innerText()).slice(0, 700), errors)
      await p.screenshot({ path: '.local/browser-failed.png' })
    }
  throw e
} finally {
  await browser.close()
  await server.close()
  await env.stop()
}
