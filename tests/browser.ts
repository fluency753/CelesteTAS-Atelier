// The built site in a real browser, served the way vercel.json says: where old addresses lead, the archive,
// the account with its tokens, and the page of the administrators. Run "npm run build" first.
// BROWSER=firefox or webkit takes another browser, if it is installed for Playwright.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium, firefox, webkit, type Locator, type Page } from 'playwright'
import { local } from '../scripts/local.js'
import { unzip } from '../scripts/zip.js'
import type { Archive, ArchivePart } from '../next/api.js'
import { hash, uid } from '../server/core.js'
import { makeApp } from '../server/http.js'
import { fill } from './next-site.js'
import { serve } from './serve.js'

const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual
const PORT = 5178
const origin = `http://127.0.0.1:${PORT}`
const env = await local(55673)
const { repo, faster } = await fill(env.db)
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
  await env.db.tx(true, (d) => {
    d.put('accounts', { id, name: id, role: 'contributor', admitted: true, ...account })
    d.put('tokens', { id: hash(secret), owner: id, method: 'password', expires, ...session })
  })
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
    const files = unzip(readFileSync(await download.path()))
    eq(files.length, chapter.changes + 1)
    eq(hash(files.find((f) => f.name === change.file)!.data), change.sha256)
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
    const p = await open('', width)
    await go(p, '/')
    // The first page has the chapters, under them the few files that stand with them, and the way to the others.
    eq(await p.locator('.chs:not(.under) .ch').count(), 25)
    const few = p.locator('.under')
    await few.locator('.nil').nth(1).waitFor()
    const said = (await few.innerText()).split(/\s+/)
    eq(said, ['无冲', '1D', '暂无线索', '序章和尾声', 'Prologue', '暂无线索'])
    const [nine, below] = [p.locator('.chs .ch').nth(24), few.locator('.ch').first()]
    eq((await nine.boundingBox())!.x, (await below.boundingBox())!.x)
    eq((await nine.boundingBox())!.width, (await below.boundingBox())!.width)
    eq(await p.locator('main .tabs a').allInnerTexts(), ['单章', '收集', '金草莓', '整局'])
    eq(await p.locator('main .tabs a[aria-current]').innerText(), '单章')
    await below.click()
    await p.locator('main[data-page=file]').waitFor()
    assert.match(await p.locator('.hero').innerText(), /全部章节\s+1D\s+1A 无冲/)
    await p.locator('.crumb a').click()
    await p.locator('main[data-page=home]').waitFor()
    // It is there at once the second time, and where the list of the one was before.
    eq((await few.innerText()).split(/\s+/), said)
    await go(p, '/#dashless')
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
    const words = async (tile: Locator) => (await tile.innerText()).replace(/\s+/g, '')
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
    await fits(p, 'one that was played')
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
    eq(await p.locator('.files .nm > .n').allInnerTexts(), ['Any%'])
    await p.getByRole('link', { name: 'Any%' }).click()
    await p.locator('.pieces').waitFor()
    eq(
      (await p.locator('.pieces li').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').split(' ')[0]),
      ['Prologue', '3HC', '3A', '5A', '3AG'],
    )
    assert.match(await p.locator('.pieces li').nth(1).innerText(), /到 h-01 为止/)
    assert.match(await p.locator('.pieces li').nth(2).innerText(), /从 r-03 起/)
    await fits(p, 'a whole run')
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
    eq(await p.locator('.batch').count(), 3)
    eq(await p.locator('.batch summary').allInnerTexts(), ['线索新增 1 条'])
    await fits(p, 'the updates')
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
        data: { kind: 'tas', text, how: '早 1 帧起跳', by: 'Model X' },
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
    await q.getByRole('heading', { name: '账号', exact: true }).waitFor()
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
    const id = 'guest-' + width
    await person(id)
    await go(p, '/#me')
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
    const now = () => env.db.tx(false, (d) => d.get('accounts', id))
    await press('停用', true)
    eq((await now()).suspended, true)
    await press('恢复')
    await press('设为审核员', true)
    eq([(await now()).suspended, (await now()).role], [false, 'admin'])
    await press('取消审核员', true)
    eq((await now()).role, 'contributor')
    await p.locator('.stack').filter({ hasText: '试一下这个按钮' }).waitFor()
    await fits(p, 'the page of administrators with changes')
    await p.context().close()
  }
  console.log('Administrators and accounts: OK')
  // The browser itself writes down every answer that is a refusal. Those were asked for here.
  eq(
    errors.filter((e) => !/Failed to load resource.*40[019]/.test(e)),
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
