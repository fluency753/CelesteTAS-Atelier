// The site in English, for browser.ts: how to get there and back, what is said about the translation, and that no page
// has Chinese in it but the names of people and what nobody translated yet.
import assert from 'node:assert/strict'
import type { Browser, Locator, Page } from 'playwright'
import type { DB } from '../server/store.js'
import type { Index } from '../next/api.js'
import { nameOf } from '../server/next-words.js'

type Site = {
  browser: Browser
  origin: string
  db: DB
  person: (id: string, account?: object) => Promise<string>
  /** The official file with some frames less, and which chapters nobody sent anything for. */
  faster: (chapter: string, room?: number, by?: number) => string
  errors: string[]
}
const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const NOTED = 'atelier-ai-note'

export async function english({ browser, origin, db, person, faster, errors }: Site) {
  async function open(language: string, width: number, session = '', noted = false) {
    const context = await browser.newContext({
      locale: language,
      viewport: { width, height: 844 },
      storageState: {
        cookies: [],
        origins: noted ? [{ origin, localStorage: [{ name: NOTED, value: 'yes' }] }] : [],
      },
    })
    if (session)
      await context.addCookies([
        { name: 'atelier', value: session, url: origin },
        { name: 'atelier_signed', value: '1', url: origin },
      ])
    return tab(await context.newPage())
  }
  const tab = (p: Page) => {
    p.setDefaultTimeout(8000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    return p
  }
  const ready = (p: Page) => p.locator('main[aria-busy=false] h1').waitFor()
  const go = async (p: Page, to: string) => {
    await p.goto('about:blank')
    await p.goto(origin + to)
    await ready(p)
  }
  const h1 = (p: Page) => p.locator('main h1').innerText()
  const lang = (p: Page) => p.locator('html').getAttribute('lang')
  const at = (p: Page) => p.url().replace(origin, '')
  const box = (p: Page) => p.getByRole('dialog', { name: 'Translated by AI' })
  const ok = (p: Page) => box(p).getByRole('button', { name: 'OK' })
  const close = async (p: Page) => {
    await ok(p).click()
    await box(p).waitFor({ state: 'detached' })
    // A browser takes a moment until the next page can read what this one kept.
    await p.waitForTimeout(200)
  }
  const fits = async (p: Page, what: string) => {
    const [is, room] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
    assert.ok(is <= room, `${what} is ${is} wide in a window of ${room}`)
  }
  const inside = async (e: Locator, width: number) => {
    const { x, y, width: w, height } = (await e.boundingBox())!
    assert.ok(x >= 0 && y >= 0 && x + w <= width && y + height <= 844, JSON.stringify({ x, y, w, height }))
  }

  for (const width of [1280, 390]) {
    // From Chinese to English on the page that is open, and what is said about it.
    const p = await open('zh-CN', width)
    await go(p, '/#c-2b')
    eq([await lang(p), await box(p).count()], ['zh-CN', 0])
    eq(await p.locator('#lang').innerText(), 'English')
    await p.locator('#lang').click()
    await box(p).waitFor()
    await ready(p)
    eq([at(p), await lang(p)], ['/?lang=en#c-2b', 'en'])
    eq(await p.title(), 'Improvements in 2B | CelesteTAS Atelier')
    await p.getByRole('heading', { name: 'Official TAS updates' }).waitFor()
    assert.match(await box(p).innerText(), /translated by AI and may not be accurate\. If in doubt, go by the TAS files themselves\./) // prettier-ignore
    eq(await box(p).getByLabel("Don't show this again").isChecked(), false)
    eq(await ok(p).evaluate((e) => e === document.activeElement), true, 'Enter closes it')
    await inside(box(p), width)
    await fits(p, 'the note')
    await close(p)
    eq(at(p), '/?lang=en#c-2b')
    // Once each time somebody comes: not on the next page, and not when this one is loaded again.
    await p.locator('nav a[href="#updates"]').click()
    await p.getByRole('heading', { name: 'Updates', exact: true }).waitFor()
    eq([at(p), await box(p).count()], ['/?lang=en#updates', 0])
    await p.reload()
    await ready(p)
    eq([await h1(p), await box(p).count()], ['Updates', 0])
    // Back to Chinese, and once more to English: this time it was ticked, and Escape is as good as OK.
    await p.locator('#lang').click()
    await p.getByRole('heading', { name: '更新记录' }).waitFor()
    eq([at(p), await lang(p), await box(p).count()], ['/?lang=zh#updates', 'zh-CN', 0])
    await p.locator('#lang').click()
    await box(p).getByLabel("Don't show this again").check()
    await p.keyboard.press('Escape')
    await box(p).waitFor({ state: 'detached' })
    for (const name of ['更新记录', 'Updates']) {
      await p.locator('#lang').click()
      await p.getByRole('heading', { name, exact: true }).waitFor()
    }
    eq(await box(p).count(), 0, 'never again on this device')
    // What was picked goes before what the browser prefers, and an address before both, for this once.
    await go(p, '/#records')
    eq([at(p), await h1(p)], ['/#records', 'Chapters'])
    await go(p, '/?lang=zh#records')
    eq(await h1(p), '各章记录')
    await go(p, '/#records')
    eq(await h1(p), 'Chapters')
    await p.context().close()

    // Somebody whose browser is not in Chinese. The addresses of before lead to the same places.
    const q = await open('de-DE', width)
    await go(q, '/#2b-r-01')
    eq([at(q), await lang(q), await h1(q)], ['/#2b-r-01', 'en', '2B r-01-1f'])
    await close(q)
    await go(q, '/next#c-3a-lead')
    eq([at(q), await box(q).count()], ['/#c-3a-lead', 0], 'still the same visit')
    const later = tab(await q.context().newPage())
    await go(later, '/')
    await box(later).getByLabel("Don't show this again").check()
    await close(later)
    const last = tab(await q.context().newPage())
    await go(last, '/')
    eq([await h1(last), await box(last).count()], ['Celeste TAS improvements', 0])
    await go(last, '/?lang=zh#c-2b')
    eq([await lang(last), await box(last).count()], ['zh-CN', 0])
    await q.context().close()
  }
  console.log('To English and back, and what is said about the translation: OK')

  /** Every text of the page that is Chinese and does not say so. */
  const chinese = (p: Page) =>
    p.evaluate(() => {
      const out = [document.title]
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) {
        const { parentElement, nodeValue } = walk.currentNode
        if (!parentElement!.closest('[lang^=zh],script,style')) out.push(nodeValue!)
      }
      for (const e of document.querySelectorAll('*'))
        for (const a of ['title', 'aria-label', 'placeholder', 'label', 'alt', 'aria-description'])
          if (!e.closest('[lang^=zh]')) out.push(e.getAttribute(a) ?? '')
      return out.map((s) => s.replaceAll('阿达', 'Ada').trim()).filter((s) => /[\u3001-\u9fff\uff00-\uffef]/.test(s))
    }) // prettier-ignore
  const clean = async (p: Page, what: string) => {
    eq(await chinese(p), [], what)
    await fits(p, what)
  }

  // English for the first of the explanations. The others stay in Chinese, and the page that has all of one says so.
  const index = (await (await fetch(origin + '/api/next/index.json')).json()) as Index
  const [first] = index.entries.filter((e) => e.id === '2b-r-01')
  await db.pool.query('insert into atelier_next.words values ($1,$2)', [nameOf(first.how), 'Jump one frame earlier.']) // prettier-ignore
  await db.pool.query('update atelier_next.state set rev=rev+1')
  const reads = await open('en-GB', 1280, '', true)
  await go(reads, '/#2b-r-01')
  eq([await reads.locator('.say').innerText(), await reads.locator('.noen').count()], ['Jump one frame earlier.', 0]) // prettier-ignore
  // The panel has names in it that come with the route.
  await reads.locator('.cmp[aria-busy=false]').waitFor()
  const jump = reads.locator('.panel').getByText('Ground jump')
  for (let i = 0; i < 20 && !(await jump.count()); i++) await reads.getByRole('button', { name: 'Back one frame' }).click() // prettier-ignore
  await jump.first().waitFor()
  await clean(reads, 'the panel')
  await go(reads, '/#2b-r-02')
  assert.match(await reads.locator('.say').innerText(), /少等 2 帧。 No English yet$/)
  await go(reads, '/#c-2b')
  eq(await reads.locator('.row [lang="zh-CN"]').count() > 0, true) // prettier-ignore
  eq(await reads.locator('.row .noen').count(), 0, 'a list does not say it in every line')
  await reads.context().close()

  const archive = (await (await fetch(origin + '/api/next/archive/index.json')).json()) as {
    chapters: { id: string; parts: { id: string }[] }[]
  }
  const [old] = archive.chapters
  const listed = [...index.entries, ...(index.other_kinds ?? [])].map((e) => e.id)
  const visitor = [
    ...['home', 'all', 'all-lead', 'all-wait', 'records', 'updates', 'ai', 'submit', 'submit-lead', 'login'],
    ...['register', 'recover', 'mine', 'nothing-here', 'collect', 'golden', 'full', 'c-2b', 'c-6c', 'c-1a'],
    ...['c-9', 'c-2bg', 'c-any', 'c-1d', 'c-1sh1', 'c-9nmg', 'u-阿达', 'archive'],
    ...['archive-' + old.id.toLowerCase(), 'archive-' + old.parts[0].id],
    ...listed,
  ]
  const sent = async (stage: string) =>
    (
      await db.pool.query(
        "select distinct on (stage,d->>'kind') id,owner from atelier_desk.submissions where stage=$1 order by stage,d->>'kind'",
        [stage],
      )
    ).rows as { id: string; owner: string }[]
  const some = (await Promise.all(['waiting', 'listed', 'withdrawn', 'returned'].map(sent))).flat()
  for (const width of [1280, 390]) {
    const walk = async (p: Page, pages: string[]) => {
      for (const page of pages) {
        await go(p, '/#' + page)
        const compared = p.locator('.cmp')
        if (await compared.count()) await p.locator('.cmp[aria-busy=false]').waitFor()
        await clean(p, `${page} at ${width}`)
      }
    }
    const p = await open('en-US', width, '', true)
    await walk(p, visitor)
    await p.context().close()
    const boss = await open('en-US', width, await person('boss-' + width, { role: 'admin' }), true)
    await walk(boss, ['mine', 'me', 'review', 'admin', 'tokens', ...some.map((s) => 'review-' + s.id)])
    await boss.context().close()
    for (const { id, owner } of some) {
      const own = await open('en-US', width, await person(owner), true)
      await walk(own, ['mine', 'mine-' + id])
      await own.context().close()
    }

    // What is said to somebody who does something.
    const q = await open('en-US', width, '', true)
    await go(q, '/#login')
    await q.getByLabel('User name').fill('nobody')
    await q.getByLabel('Password', { exact: true }).fill('wrong')
    await q.locator('main').getByRole('button', { name: 'Sign in' }).click()
    await q.getByRole('alert').filter({ hasText: /./ }).waitFor()
    await clean(q, 'a wrong password')
    await q.context().close()
    const s = await open('en-US', width, await person('english-' + width), true)
    const choose = (text: string) =>
      s.locator('#file').setInputFiles({ name: 'x.tas', mimeType: 'text/plain', buffer: Buffer.from(text) })
    await go(s, '/#submit')
    await choose('nothing')
    await s.locator('.res, .alert').first().waitFor()
    await clean(s, 'a file that is none')
    const chapter = width > 999 ? '8B' : '8C'
    await choose(faster(chapter))
    const [english, zh] = ['How it saves time, in a sentence', 'How it saves time, in Chinese']
    await s.getByLabel(english).fill('Jumps a frame earlier')
    eq(await s.locator('.form textarea').evaluateAll((all) => all.map((e) => e.getAttribute('name'))), ['how_en', 'how']) // prettier-ignore
    await s.getByLabel(zh).fill('短')
    await s.getByRole('button', { name: 'Submit' }).click()
    await s.getByText('How it saves time is too short').waitFor()
    await clean(s, 'a refusal')
    await s.getByLabel(zh).fill('早 1 帧就起跳')
    await s.getByLabel('Credit').fill('Model X')
    await s.getByRole('button', { name: 'Submit' }).click()
    await s.waitForURL(/#mine-/)
    await ready(s)
    assert.match(await s.locator('.say').innerText(), /^Jumps a frame earlier\.$/)
    await clean(s, 'what was sent')
    await go(s, '/#tokens')
    await s.getByLabel('Who is it for').fill('Model X')
    await s.getByRole('button', { name: 'Make a token' }).click()
    await s.getByText(/shown only this once|only once/i).first().waitFor() // prettier-ignore
    await clean(s, 'a new token')
    await s.context().close()
  }
  console.log('Every page in English: OK')
}
