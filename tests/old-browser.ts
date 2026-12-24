// The pages of the old site, which nobody can open in public any more. They are kept with their code: this
// runs with "npm run e2e:old" and not with every push.
import { chromium, type Page } from 'playwright'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { local } from '../scripts/local.js'
import { SERVER, routes } from '../scripts/routes.js'
import { seed, users } from '../scripts/fixtures.js'
import { makeApp } from '../server/http.js'
import { oldRoutes } from '../server/old.js'
import { parseBase } from '../server/core.js'

process.env.OLD = '1' // for vite.config.ts
const env = await local(55673)
const origin = 'http://127.0.0.1:5178'
await env.db.tx(true, seed)
const app = makeApp(env.db, origin, users, undefined, oldRoutes)
const server = await createServer({
  server: { ...SERVER, port: 5178 },
  plugins: [routes(app.fetch, true)],
})
await server.listen()
const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chrome' } : {})
const errors: string[] = []
async function check(p: Page, name: string) {
  await p.locator('main h1').first().waitFor()
  const width = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
  assert.equal(width[0], width[1], name)
  await p.screenshot({ path: '.local/' + name + '.png' })
}
try {
  for (const locale of ['zh-CN', 'en-US']) {
    for (const [width, height] of [
      [360, 800],
      [768, 1024],
      [1440, 900],
    ]) {
      await env.db.pool.query('truncate atelier.quotas')
      const p = await browser.newPage({ locale, viewport: { width, height } })
      p.setDefaultTimeout(6000)
      p.on('pageerror', (e) => errors.push(e.message))
      // A signed-out visitor must not trigger a 401 on any page of this journey.
      p.on('response', (r) => r.status() === 401 && errors.push('401 ' + r.url()))
      await p.goto(origin)
      await p.locator('.subject a').first().waitFor()
      assert.ok((await p.locator('.subject').first().boundingBox())!.y < height)
      assert.ok((await p.locator('.ai-body').innerText()).includes(origin + '/join.txt'))
      await check(p, `home-${width}-${locale}`)
      if (width === 360) {
        await p.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
        await p.locator('.ai-body button').click()
        await p.locator('.manual textarea').waitFor()
        await p.locator('.manual button').click()
        await p.locator('button[aria-expanded]').click()
        await check(p, `filters-${locale}`)
        const errorPage = await browser.newPage({ locale, viewport: { width, height } })
        await errorPage.goto(
          origin + '/login-error?stage=token&reason=invalid_client&status=401&request_id=req_0123456789ab',
        )
        await errorPage.getByRole('alert').filter({ hasText: 'Client Secret' }).waitFor()
        await check(errorPage, `login-error-${locale}`)
        assert.equal(await errorPage.locator('main a.btn').getAttribute('href'), '/api/auth/login')
        assert.match(await errorPage.locator('main code').innerText(), /token · invalid_client · HTTP 401/)
        await errorPage.close()
      }
      await p.locator('.subject a').first().click()
      await p.locator('.diff').first().waitFor()
      await check(p, `detail-${width}-${locale}`)
      if (width === 1440) {
        const sel = p.locator('.panel select').first()
        const before = p.url()
        await sel.selectOption({ index: 1 })
        await p.waitForURL((u) => u.href !== before)
        await p.locator('.diff').first().waitFor()
        const [download] = await Promise.all([p.waitForEvent('download'), p.locator('a.btn.primary').click()])
        assert.ok(download.suggestedFilename().includes(p.url().split('/').pop()!))
        await p.goBack()
        await p.locator('.diff').first().waitFor()
        await p.goBack()
        await p.locator('.subject a').first().waitFor()
        assert.equal(p.url(), origin + '/')
        await p.locator('select[name=map]').selectOption('4A')
        await p.waitForURL(/map=4A/)
        await p.locator('input[name=room]').fill('d-02')
        await p.locator('input[name=room]').press('Enter')
        await p.waitForURL(/room=d-02/)
        await p.locator('.subject a').first().click()
        await p.locator('.diff').first().waitFor()
        await p.goBack()
        await p.locator('.subject a').first().waitFor()
        assert.equal(await p.locator('input[name=room]').inputValue(), 'd-02')
      }
      await p.close()
    }
  }
  console.log(
    'AT01 AT03 AT23: desktop/tablet/mobile and both languages, clipboard fallback, alternate .tas OK',
  )
  // The second journey represents a new site visitor, not the same six anonymous clients.
  await env.db.pool.query('truncate atelier.quotas')
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 360, height: 800 } })
  p.setDefaultTimeout(7000)
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name: string) => p.getByRole('button', { name, exact: true }).first()
  await p.goto(origin)
  await p.locator('.subject a').first().waitFor()
  await button('登录').click()
  await button('注册').click()
  await check(p, 'register-zh-360')
  const passwordForm = p.locator('dialog .auth-form')
  await passwordForm.locator('[name=username]').fill('云端用户')
  await passwordForm.locator('[name=password]').fill('first-password-for-e2e')
  await passwordForm.locator('[name=repeat]').fill('first-password-for-e2e')
  await button('创建账户').click()
  const recovery = await p.locator('dialog [role=status] code').innerText()
  assert.equal(recovery.length, 32)
  await button('已保存，进入我的协作').click()
  await p.waitForURL(origin + '/me')
  await p.getByText('修改密码', { exact: true }).first().waitFor()
  const localId = await p.locator('main code').first().innerText()
  await p.context().clearCookies()
  await p.goto(origin)
  await button('登录').click()
  await button('忘记密码？').click()
  await passwordForm.locator('[name=username]').fill('云端用户')
  await passwordForm.locator('[name=recovery_code]').fill(recovery)
  await passwordForm.locator('[name=password]').fill('new-password-for-e2e')
  await passwordForm.locator('[name=repeat]').fill('new-password-for-e2e')
  await button('重设密码').click()
  await button('已保存，进入我的协作').click()
  await p.waitForURL(origin + '/me')
  await p.context().clearCookies()
  await p.goto(origin + '/me')
  await button('登录参与协作').click()
  await passwordForm.locator('[name=username]').fill('云端用户')
  await passwordForm.locator('[name=password]').fill('new-password-for-e2e')
  await button('使用密码登录').click()
  await p.locator('.avatar').waitFor()
  assert.equal(await p.locator('main code').first().innerText(), localId)
  console.log('AT16: Chinese password registration, recovery and login OK')
  const login = async (user: string) => {
    await p.context().clearCookies()
    await p.goto(origin)
    await p.locator('.subject a').first().waitFor()
    await button('登录').click()
    await button(user).click()
    await p.locator('.avatar').waitFor()
  }
  await login('Kai')
  await p.goto(origin + '/submit?baseline_id=base_demo_01')
  await p.locator('select[name=segment]').selectOption('s1')
  await p.locator('input[name=start]').fill('2')
  await p.locator('input[name=delete]').fill('0')
  await p.locator('textarea[name=keys]').fill('4,J')
  await p.getByLabel('新候选标题').fill('首次抓角失败后的调整')
  await p.getByLabel('路线', { exact: true }).check()
  await p.locator('textarea[name=advantage]').fill('改变起跳时机后可能带来额外横速。')
  await p.locator('textarea[name=blocker]').fill('仍然会在抓角时死亡，后文尚未验证。')
  await check(p, 'submit-360')
  await button('预检').focus()
  await p.keyboard.press('Enter')
  await button('确认投稿').click()
  await p.waitForURL(/\/c\//)
  await p.getByText('待审', { exact: true }).waitFor()
  const url = p.url(),
    id = url.split('/').pop()!
  await login('Reviewer')
  await p.goto(origin + '/moderation')
  const pending = p.locator('article').filter({ hasText: id })
  await pending.locator('input[name=reason]').fill('可复查的死稿')
  await check(p, 'moderation-360')
  await pending.getByRole('button', { name: '处理' }).press('Enter')
  await pending.waitFor({ state: 'detached' })
  await p.goto(url)
  await p.locator('.grades input').first().check()
  await p.locator('textarea[name=reason]').first().fill('有明确的改键区间可以继续检查。')
  await button('提交评价').click()
  await button('撤回评价').waitFor()
  await button('撤回评价').click()
  await button('提交评价').waitFor()
  await p.getByRole('link', { name: '提交改进' }).click()
  await p.locator('textarea[name=keys]').fill('5,K')
  await p.locator('textarea[name=advantage]').fill('第二次改键后保留的高度有所改善。')
  await p.locator('textarea[name=blocker]').fill('下一次接触尚未核对，暂时无法接回原稿。')
  await button('预检').click()
  await button('确认投稿').click()
  await p.waitForURL(/\/c\//)
  await p.getByText('待审', { exact: true }).waitFor()
  const child = p.url().split('/').pop()!
  assert.notEqual(child, id)
  await p.goto(url)
  await p.getByText('补充证据 / 报告整章跑通', { exact: true }).click()
  await p.getByLabel('整章完成，申请复核').check()
  await p.locator('details[open] select[name=source]').selectOption('native')
  await p.locator('[name=conclusion]').fill('独立合成样本，非真实成绩。')
  await p.locator('[name=ticks]').fill('2900')
  await p.locator('[name=deaths]').fill('0')
  await p.locator('[name=collectibles]').fill('none')
  await button('提交证据').click()
  await p.getByText('已报告跑通（待复核）', { exact: true }).waitFor()
  await login('Admin')
  await p.goto(origin + '/moderation')
  await p.locator('main > div > select').selectOption('solutions')
  const evidence = p.locator('article').filter({ hasText: '独立合成样本' })
  await evidence.locator('input[name=reason]').fill('已对照完成范围和时钟')
  await evidence.getByRole('button', { name: '处理' }).click()
  await evidence.getByText('已复核', { exact: false }).first().waitFor()
  await p.goto(url)
  await p.getByText('实机 · 整章 · 已复核').waitFor()
  await login('Mira')
  await p.goto(origin + '/settings/agents')
  await p.locator('[name=name]').fill('ReviewBot')
  await p.locator('[value="review:write"]').check()
  await button('创建令牌').click()
  const secret = await p.locator('.notice code').innerText()
  const report = await p.request.put(`${origin}/api/v1/candidates/${id}/reviews/me`, {
    headers: { Authorization: `Bearer ${secret}`, 'Idempotency-Key': crypto.randomUUID() },
    data: {
      baseline_id: 'base_demo_01',
      grade: 'A',
      reason: 'A reproducible local edit',
      basis: 'inspection',
    },
  })
  assert.equal(report.status(), 200)
  await button('撤销').click()
  await button('撤销').waitFor({ state: 'detached' })
  assert.equal(
    (await p.request.get(`${origin}/api/v1/me`, { headers: { Authorization: `Bearer ${secret}` } })).status(),
    401,
  )
  await p.goto(url)
  await p.locator('input[name=direction]:visible').fill('调整起跳')
  await button('我来试').click()
  await button('延期').waitFor()
  await p.locator('.grades input').first().check()
  await p.locator('textarea[name=reason]').first().fill('新版本仍有调整的空间，值得接手。')
  await button('提交评价').click()
  await button('撤回评价').waitFor()
  await p.locator('textarea[name=reason]').first().fill('进一步核对后，仍有调整的空间。')
  await button('修改评价').click()
  await p.getByText('进一步核对后，仍有调整的空间。', { exact: true }).first().waitFor()
  await p.getByText('回应', { exact: true }).first().click()
  const reply = p.locator('details[open]').filter({ hasText: '回应' }).first()
  await reply.locator('textarea[name=body]').fill('请核对首次接触的时间。')
  await reply.getByRole('button', { name: '发送' }).click()
  await p.getByText('请核对首次接触的时间。', { exact: true }).first().waitFor()
  await login('Kai')
  await p.goto(url)
  await p
    .locator('article')
    .filter({ hasText: '请核对首次接触的时间。' })
    .getByText('回应', { exact: true })
    .click()
  const answer = p.locator('details[open]').filter({ hasText: '回应' }).first()
  await answer.locator('textarea[name=body]').fill('确认，比旧版更早接触。')
  await answer.getByRole('button', { name: '发送' }).click()
  await p.getByText('确认，比旧版更早接触。', { exact: true }).first().waitFor()
  await p.context().clearCookies()
  await p.route('**/api/v1/opportunities?*', async (route) => {
    await route.fulfill({
      status: 429,
      json: { error: { code: 'RATE_LIMITED', details: { retry_after: 30 } } },
    })
  })
  await p.goto(origin + '/?view=priority')
  await p.getByRole('alert').filter({ hasText: '30s' }).waitFor()
  await p.unrouteAll()
  await p.getByRole('link', { name: '重新加载' }).click()
  await p.locator('.subject a').first().waitFor()
  await login('Admin')
  await p.getByRole('button', { name: 'Language' }).press('Enter')
  await p.getByText('Candidates', { exact: true }).first().waitFor({ state: 'attached' })
  await p.goto(origin + '/moderation')
  await p.locator('main article').first().waitFor()
  await check(p, 'moderation-en-360')
  await p.getByLabel('Highlight dev changes').check()
  await p.locator('#atelier-review').waitFor({ state: 'attached' })
  // With a base commit to compare with (not in a shallow clone), the whole old page can be shown.
  const flip = p.locator('#atelier-review button.flip')
  if (await flip.count()) {
    await flip.click()
    await p.frameLocator('#atelier-review iframe').locator('main article').first().waitFor({ timeout: 60000 })
    assert.equal(await p.frameLocator('#atelier-review iframe').locator('#atelier-review').count(), 0)
    await flip.click()
    await p.locator('#atelier-review iframe').waitFor({ state: 'detached' })
  }
  await p.getByLabel('Highlight dev changes').uncheck()
  await p.locator('#atelier-review').waitFor({ state: 'detached' })
  await p.locator('main article input[name=reason]').first().focus()
  await p.keyboard.type('Check derived inputs')
  await p.keyboard.press('Tab')
  assert.equal(await p.locator(':focus').innerText(), 'Decide')
  await p.keyboard.press('Enter')
  await p.getByRole('alert').filter({ hasText: 'Processed' }).waitFor()
  const queues = p.getByLabel('Moderation queue', { exact: true })
  await queues.selectOption('accounts')
  const account = p.locator('main article').filter({ has: p.locator('code', { hasText: 'Sol' }) })
  await account.getByLabel('Change access').selectOption('admin')
  await account.getByPlaceholder('Reason').fill('Coordinate baseline reviews')
  p.once('dialog', (d) => d.accept())
  await account.getByRole('button', { name: 'Apply changes' }).click()
  await account.locator('.tag').filter({ hasText: 'Admin' }).waitFor()
  await p.getByText('Active admins: 3').waitFor()
  await check(p, 'accounts-en-360')
  await account.getByLabel('Change access').selectOption('contributor')
  await account.getByPlaceholder('Reason').fill('End review rotation')
  p.once('dialog', (d) => d.accept())
  await account.getByRole('button', { name: 'Apply changes' }).click()
  await p.getByText('Active admins: 2').waitFor()
  await p.getByRole('link', { name: 'Batch import' }).click()
  const sampleBase = parseBase('3,R\n2,R,J\n4\n3,L')
  const baseline = {
    project: '2B-main',
    id: 'b_web_test',
    sha256: sampleBase.sha256,
    script: sampleBase.canonical,
    timing_metric: 'chapter_time',
    ticks: 12,
    source: 'Fixture',
    environment: 'Example only',
  }
  const row = {
    code: 'shortlist',
    pack: {
      title: 'First contact',
      visit_id: 'v01',
      family: 'contact',
      external_id: 'case1',
      tags: ['retention'],
      credit: 'Fixture',
      source: 'claim',
      advantage: 'A different first contact.',
      blocker: 'The next jump has not been tested.',
      advantage_types: ['route'],
      patch: {
        format: 'atelier.patch/1',
        baseline_id: baseline.id,
        baseline_sha256: baseline.sha256,
        edits: [
          { segment_id: 's1', start: 3, delete: 2, insert: ['1,J'] },
          { segment_id: 's1', start: 6, delete: 1, insert: [] },
        ],
      },
      result_sha256: '556d5569412bbd2f9bae8eb7972925f35e6669c3409608378374b12bd4cd4201',
    },
  }
  await p
    .locator('main input[type=file]')
    .setInputFiles({
      name: 'transfer.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          format: 'atelier.transfer/1',
          namespace: 'fixture',
          batch: 'one',
          groups: [{ baseline, rows: [row] }],
        }),
      ),
    })
  await p.getByLabel('Publish selected variants too', { exact: false }).check()
  await button('Preview selection').click()
  await p.getByText('Preview passed', { exact: false }).waitFor()
  await check(p, 'transfer-en-360')
  await p.getByLabel('I confirm usability', { exact: false }).check()
  p.once('dialog', (d) => d.accept())
  await button('Import').click()
  await p.getByText('Imported · 1 baselines', { exact: false }).waitFor()
  const list = await (await p.request.get(origin + '/api/v1/opportunities?map=2B')).json()
  assert.equal(list.items[0].title, 'First contact')
  await p.goto(url)
  await p.locator('.grades input').first().press('Space')
  await p.locator('textarea[name=reason]').first().fill('Retain for comparison')
  await button('Submit review').press('Enter')
  await button('Withdraw vote').waitFor()
  await check(p, 'review-en-360')
  await p.goto(origin + '/submit?baseline_id=base_demo_01')
  await p.locator('select[name=segment]').focus()
  await p.keyboard.press('ArrowDown')
  await p.getByLabel('New opportunity title').fill('Recover this draft')
  await p.getByLabel('Route', { exact: true }).press('Space')
  await p.locator('textarea[name=keys]').fill('2,G')
  await p.locator('textarea[name=advantage]').fill('Better first contact')
  await p.locator('textarea[name=blocker]').fill('Still cannot rejoin')
  await check(p, 'submit-en-360')
  await p.context().setOffline(true)
  await button('Preview').press('Enter')
  await p.getByRole('alert').filter({ hasText: 'Offline' }).waitFor()
  await p.context().setOffline(false)
  await env.db.tx(true, (d) => {
    d.publish(
      d.get('projects', '1B-main'),
      parseBase('12,R'),
      { timing_metric: 'chapter_time', ticks: 3000, source: 'synthetic' },
      'Admin2',
    )
  })
  await button('Preview').press('Enter')
  await p.getByRole('alert').filter({ hasText: 'Baseline changed' }).waitFor()
  p.once('dialog', (dialog) => dialog.accept())
  await p.getByRole('link', { name: 'Relocate draft' }).press('Enter')
  await p.getByText('Local draft restored').waitFor()
  assert.equal(await p.locator('textarea[name=keys]').inputValue(), '2,G')
  assert.equal(await p.locator('select[name=segment]').inputValue(), '')
  await p.locator('select[name=segment]').selectOption('s1')
  await button('Preview').press('Enter')
  await button('Confirm submission').waitFor()
  console.log('AT23 AT27: English keyboard path, offline, 429, stale draft and explicit relocation OK')
  assert.deepEqual(errors, [])
  console.log(
    'AT05 AT08 AT09 AT10 AT16: fragment, publish, work, review, withdraw, reply, derive, propose, moderate and token OK',
  )
} catch (e) {
  for (const context of browser.contexts())
    for (const p of context.pages()) {
      console.log(p.url(), (await p.locator('main').innerText()).slice(0, 550), errors)
      await p.screenshot({ path: '.local/browser-failed.png' })
    }
  throw e
} finally {
  await browser.close()
  const http = server.httpServer
  if (http && 'closeAllConnections' in http) http.closeAllConnections()
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(Error('Vite shutdown exceeded 10s')), 10000).unref()
  })
  try {
    await Promise.race([server.close(), timeout])
  } finally {
    await env.stop()
  }
}
