// What a file is held against, for browser.ts: what the page says while nothing is taken, and what it says before the
// file is sent. Both have to say the same. The answers of the site are made up: one chapter with every past it can have.
import assert from 'node:assert/strict'
import type { Page } from 'playwright'
import type {
  ChapterPage,
  HistoryPage,
  Index,
  Page as EntryPage,
  RoomList,
  TextPage,
  Updates,
} from '../next/api.js'
import { clock, fingerprints, flat, rooms, split } from '../next/core.js'

type Site = {
  origin: string
  open: (session?: string, width?: number) => Promise<Page>
  person: (id: string) => Promise<string>
  go: (p: Page, to: string) => Promise<void>
  fits: (p: Page, what: string) => Promise<void>
}
const eq: (a: unknown, b: unknown, why?: string) => void = assert.deepEqual

/** A file by the frames of its rooms, and the time that it says it takes. */
const file = (list: Record<string, number>, frames: number) =>
  [
    ...Object.entries(list).flatMap(([room, n]) => ['#lvl_' + room, `${n},R`]),
    `ChapterTime: ${clock(frames)}(${frames})`,
  ].join('\n')
const keys = (text: string) => fingerprints(rooms(flat(split(text))))
const NOW = { 'r-01': 31, 'r-02': 32, 'r-03': 33, 'r-04': 34 }
const OLD = { ...NOW, 'r-03': 43 }
/** One that had a room more. */
const MORE = { ...OLD, 'r-08': 38, 'r-09': 39 }
const COMMITS = { now: 'a'.repeat(40), old: 'b'.repeat(40), more: 'c'.repeat(40) }
const TEXTS = { now: file(NOW, 100), old: file(OLD, 110), more: file(MORE, 190) }
type Version = keyof typeof TEXTS

/** `ours`: our file, and which official version it was made on. `alone`: how each room is in the change that is on the
 *  list, where that is not how it is in our file. */
type Past = { played?: number; ours?: [Record<string, number>, number, Version]; alone?: number }
function history({ played, ours, alone }: Past): HistoryPage {
  const h: string[] = []
  const v = (['more', 'old', 'now'] as const).map((name, i): HistoryPage['history']['v'][number] => {
    const at = keys(TEXTS[name]).map(([room, k]) => {
      const key = `${room}|${k}`
      if (!h.includes(key)) h.push(key)
      return h.indexOf(key)
    })
    const frames = { more: 190, old: 110, now: 100 }[name]
    return [`202${i}-01-01T00:00:00Z`, 'Ada', frames, COMMITS[name], '2B.tas', at, name]
  })
  const text = ours && file(ours[0], ours[1])
  const mine = text ? keys(text) : []
  const before = keys(TEXTS.now)
  const after = mine.filter(([r, k]) => before.some(([a, b]) => a === r && b !== k))
  return {
    id: '2B',
    now: {
      ...{ commit: COMMITS.now, date: v[2][0], kind: '章节计时', frames: 100, time: clock(100) },
      ...(played && { played }),
    },
    history: { h, v },
    commands: [],
    ours: mine,
    collected: ours
      ? [
          {
            ...{ sha: 'd'.repeat(64), name: '2B.tas', timing: '章节计时', commit: COMMITS[ours[2]] },
            ...{ time: clock(ours[1]), frames: ours[1], rooms: mine },
          },
        ]
      : [],
    entries: after.map(([r, k]) => ({
      id: '2b-' + r,
      before: before.filter(([a]) => a === r),
      after: alone ? keys(file({ [r]: alone }, 1)) : [[r, k]],
    })),
  }
}

const OURS = { ...NOW, 'r-01': 24 }
const BOTH = { ...OURS, 'r-02': 30 }
const OURS_OLD = { ...OLD, 'r-01': 24 }
const CASES: [what: string, past: Past, text: string, both: RegExp[], shut?: RegExp[], never?: RegExp][] = [
  // What was played counts, where it is less than what the file says.
  [
    'slower than what was played',
    { played: 95 },
    file({ ...NOW, 'r-01': 29 }, 98),
    [/2B，没有省帧/, /慢了3帧/],
  ],
  ['not played', {}, file({ ...NOW, 'r-01': 29 }, 98), [/2B，快2帧/]],
  [
    'goes on with ours',
    { played: 95, ours: [OURS, 93, 'now'] },
    file({ ...OURS, 'r-02': 30 }, 91),
    [/2B，快2帧/, /整份91帧，比官方版快4帧。/],
  ],
  [
    'ours takes longer than what was played',
    { played: 90, ours: [OURS, 93, 'now'] },
    file({ ...OURS, 'r-02': 30 }, 91),
    [/2B，快2帧/, /整份91帧。列出来/],
  ],
  [
    'goes on with ours on an official version of old',
    { played: 95, ours: [OURS_OLD, 103, 'old'] },
    file({ ...OURS_OLD, 'r-02': 30 }, 101),
    [/2B，快2帧/, /整份101帧，比当时的官方版快9帧。/],
  ],
  [
    'the official version has changed that room too',
    { ours: [OURS_OLD, 103, 'old'] },
    file({ ...OURS_OLD, 'r-03': 41 }, 101),
    [/2B，要先搬到现在的官方版上/, /r-03官方后来也改过/],
  ],
  // An official version of old, and what was made on it.
  [
    'made on one of old',
    { played: 95 },
    file({ ...OLD, 'r-01': 19 }, 98),
    [],
    [/比你改的那一版快12帧。/, /比现在的官方版0:01\.615慢3帧。/],
  ],
  [
    'slower than that one as well',
    {},
    file({ ...OLD, 'r-01': 34 }, 113),
    [],
    [/比你改的那一版慢3帧。/, /比现在的官方版0:01\.700慢13帧。/],
    /是因为/,
  ],
  ['one of old as it was', {}, TEXTS.old, [], [/改的不是现在的官方版/, /这就是那时候的官方版。/]],
  ['the one of today', {}, TEXTS.now, [/2B，没有改动/]],
  [
    'nobody can tell which',
    {},
    file({ 'r-01': 1, 'r-02': 2, 'r-03': 3, 'r-04': 4 }, 98),
    [/认不出改自哪一版/],
    [],
    /快2帧/,
  ],
  [
    'a room less',
    {},
    file({ 'r-01': 29, 'r-02': 32, 'r-04': 34 }, 98),
    [/房间和官方版对不上/, /少了r-03。要交整份文件。/],
  ],
  // A room that the official version has no more.
  [
    'a change in a room that is gone',
    {},
    file({ ...MORE, 'r-09': 37 }, 188),
    [/2B，要先搬到现在的官方版上/, /现在的官方版里没有r-09，/],
    [],
    /官方版已经有了|没有改动/,
  ],
  [
    'the same, on ours',
    { ours: [{ ...MORE, 'r-01': 24 }, 183, 'more'] },
    file({ ...MORE, 'r-01': 24, 'r-09': 37 }, 181),
    [/2B，要先搬到现在的官方版上/, /现在的官方版里没有r-09，/, /甲，收录版（183帧）.*乙，你这份/],
  ],
  // Our file can have a room in yet another way than the change on the list, and then that is not whose it is.
  [
    'the keys of our file only',
    { ours: [BOTH, 91, 'now'], alone: 25 },
    file({ ...NOW, 'r-01': 24 }, 93),
    [/r-01和收录版按键一模一样/],
    [],
    /和已经收的/,
  ],
  [
    'the keys of a change on the list',
    { ours: [BOTH, 91, 'now'] },
    file({ ...NOW, 'r-01': 24 }, 93),
    [/r-01和已经收的.*按键一模一样/],
  ],
]

export async function held({ origin, open, person, go, fits }: Site) {
  const at = (path: string) => `${origin}/api/next/${path}`
  const json = <T>(body: T) => ({ body: JSON.stringify(body), contentType: 'application/json' })
  for (const width of [1280, 390])
    for (const taken of [false, true]) {
      const p = await open(taken ? await person('held-' + width) : '', width)
      // The page would begin with the file that was chosen before, and say something about that one first.
      await p.addInitScript(() => location.host && sessionStorage.clear())
      if (!taken)
        await p.route(at('index.json*'), async (route) => {
          const response = await route.fetch()
          const { desk: _, ...index } = (await response.json()) as Index
          await route.fulfill({ response, json: index })
        })
      await p.route(at('rooms.json*'), (route) => {
        const one = { id: '2B', path: '2B.tas', rooms: keys(TEXTS.now), elsewhere: [], reads: [] }
        return route.fulfill(json<RoomList>({ chapters: [one] }))
      })
      await p.route(at('text/2b/*'), (route) => {
        const sha = route.request().url().split('/').pop()!.replace('.json', '')
        const found = (Object.keys(COMMITS) as Version[]).find((name) => COMMITS[name] === sha)
        const ours = CASES.find(([what]) => what === asked)![1].ours!
        const text = found ? TEXTS[found] : file(ours[0], ours[1])
        return route.fulfill(json<TextPage>({ path: '2B.tas', lines: split(text), reads: {} }))
      })
      let asked = ''
      await p.route(at('history/2b.json*'), (route) =>
        route.fulfill(json(history(CASES.find(([what]) => what === asked)![1]))),
      )
      for (const [what, , text, both, shut = [], never] of CASES) {
        asked = what
        await go(p, '/#submit')
        const buffer = Buffer.from(text)
        await p.locator('#file').setInputFiles({ name: '2B.tas', mimeType: 'text/plain', buffer })
        await p.locator('.res h2').first().waitFor()
        if (await p.locator('.res #cmp').count()) await p.locator('.cmp[aria-busy=false]').waitFor()
        const said = (await p.locator('.res').innerText()).replace(/\s+/g, '')
        for (const is of [...both, ...(taken ? [] : shut)])
          assert.match(said, is, `${what}, ${taken}: ${said}`)
        if (never) assert.doesNotMatch(said, never, `${what}, ${taken}`)
        await fits(p, what)
      }
      await p.context().close()
    }

  // What is told of updates can be another one while the number of the site stays: it is asked for each time.
  const p = await open()
  let answers = 0
  const list = [
    undefined,
    null,
    [],
    [{ kind: 'words', at: '2040-01-01T00:00:00Z', say: ['刚写的一句'], say_en: ['New'] }],
  ]
  await p.route(at('updates.json*'), async (route) => {
    const response = await route.fetch()
    const told = { ...((await response.json()) as Updates), notices: list[Math.min(answers++, 3)] }
    await route.fulfill({ response, json: told })
  })
  await go(p, '/#updates')
  for (const n of [1, 2, 3, 4]) {
    await p.locator('.batch').first().waitFor()
    eq([answers, await p.getByText('刚写的一句').count()], [n, +(n === 4)])
    await p.goto(origin + '/#c-2b')
    await p.locator('main[data-page=chapter]').waitFor()
    await p.goBack()
    await p.locator('main[data-page=updates][aria-busy=false], .batch').first().waitFor()
  }
  // A chapter that the official repository tells nothing of yet
  await p.route(at('chapters/2b.json*'), async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...((await response.json()) as ChapterPage), steps: [] } })
  })
  await go(p, '/#updates')
  await go(p, '/#c-2b')
  await p.getByRole('link', { name: '在官方仓库看每次改动' }).waitFor()
  eq(await p.getByRole('heading', { name: '官方TAS更新记录' }).count(), 0)
  await p.context().close()
  console.log('What a file is held against: OK')
  await opening({ open, go, fits })
  await elsewhere({ open, go, fits })
}

/** Keys that go into a file which its own file reads: which one it is, and what else would change with it. */
async function elsewhere({ open, go, fits }: Pick<Site, 'open' | 'go' | 'fits'>) {
  type Change = NonNullable<EntryPage['changes']>[number]
  const gone = { new: [] as string[] }
  const cases: [what: string, on: boolean, changes: Partial<Change>[], zh: RegExp, en: RegExp, care?: true][] = [
    ['in ours', true, [{}], /先下载那份收录版，把里面第 \d+ 行（1 行）换成/, /then replace line \d+ \(1 line\)/],
    ['in one it reads', true, [{ file: '2C.tas' }], /先下载那份收录版，打开它读的官方版 2C\.tas，把第 \d+ 行（1 行）换成/, /then open the official 2C\.tas, which it reads, and replace line \d+/, true],
    ['only taken out there', true, [{ file: '2C.tas', ...gone }], /或者自己改：先下载那份收录版，打开它读的官方版 2C\.tas，删掉第 \d+ 行/, /2C\.tas, which it reads, and delete line \d+/, true],
    ['twice there', true, [{ file: '2C.tas' }, { file: '2C.tas', from: 1, to: 1 }], /先下载那份收录版，它读的官方版 2C\.tas 里要换 2 段：/, /replace 2 sections in the official 2C\.tas, which it reads/, true],
    ['in both', true, [{}, { file: '2C.tas', from: 1, to: 1 }], /先下载那份收录版，连它读的文件一共要换 2 段：/, /replace 2 sections in it and in what it reads/, true],
    ['made on the official one', false, [{ file: '2C.tas' }], /打开官方版 2C\.tas，把第 \d+ 行/, /Open the official 2C\.tas, then replace line \d+/, true],
  ] // prettier-ignore
  for (const [width, lang] of [
    [1280, 'zh'],
    [390, 'en'],
  ] as const)
    for (const [what, on, changes, zh, en, care] of cases) {
      const p = await open('', width)
      await p.addInitScript(() => location.host && localStorage.setItem('atelier-ai-note', 'yes'))
      await p.route('**/api/next/2b-r-01.json*', async (route) => {
        const response = await route.fetch()
        const page = (await response.json()) as EntryPage
        const { time, frames, url } = page.download!
        page.made_on = on ? { time, frames, file: url } : undefined
        page.changes = changes.map((c) => ({ ...page.changes![0], ...c }))
        await route.fulfill({ response, json: page })
      })
      await go(p, `/?lang=${lang}#2b-r-01`)
      const words = (await p.locator('.use').innerText()).replace(/\s+/g, ' ')
      assert.match(words, lang === 'zh' ? zh : en, what)
      const said = lang === 'zh' ? /2C\.tas 不只这一份在用，.*下载改好的 2B\.tas 就行。/ : /Other files use 2C\.tas as well, .*download the finished 2B\.tas\./ // prettier-ignore
      eq(said.test(words), !!care, what)
      await fits(p, 'keys ' + what)
      await p.context().close()
    }
  console.log('Keys for a file that is read: OK')
}

/** A change that reaches into what stands before the first label. */
async function opening({ open, go, fits }: Pick<Site, 'open' | 'go' | 'fits'>) {
  for (const [width, lang] of [
    [1280, 'zh'],
    [390, 'en'],
  ] as const) {
    const p = await open('', width)
    await p.addInitScript(() => location.host && localStorage.setItem('atelier-ai-note', 'yes'))
    await p.route('**/api/next/2b-r-01.json*', async (route) => {
      const response = await route.fetch()
      const page = (await response.json()) as EntryPage
      const [r] = page.compare
      const versions = r.versions.map(({ route: _, ...v }) => v)
      page.rooms = ['', ...page.rooms]
      page.compare = [{ ...r, room: '', map: undefined, never: true, others: [], versions }, r]
      page.changes = [{ ...page.changes![0], room: '', from: 1, to: 1 }, ...page.changes!]
      await route.fulfill({ response, json: page })
    })
    await p.route('**/api/next/text/2b/*', async (route) => {
      const response = await route.fetch()
      const page = (await response.json()) as TextPage
      await route.fulfill({
        response,
        json: { ...page, lines: ['console load 2', '   5', '', ...page.lines] },
      })
    })
    const name = lang === 'zh' ? '开头' : 'opening'
    await go(p, `/?lang=${lang}#2b-r-01`)
    const words = async (at: string) => (await p.locator(at).innerText()).replace(/\s+/g, ' ')
    assert.match(await words('main h1'), RegExp(`^2B ${name}(、|, )r-01`))
    assert.match(await words('.use'), RegExp(name))
    // It opens where there is something to see, and the other one is a click away.
    const rooms = p.locator('#rms button')
    const on = async () => [await p.locator('.cmp[aria-busy=false]').count(), await rooms.evaluateAll((all) => all.map((b) => `${b.textContent} ${b.ariaPressed}`))] // prettier-ignore
    await p.locator('.cmp[aria-busy=false]').waitFor()
    eq(await on(), [1, [`${name} false`, 'r-01 true']])
    await rooms.first().click()
    await p.locator('.cmp[aria-busy=false]').waitFor()
    await p.waitForURL(/-at-opening$/)
    eq(await on(), [1, [`${name} true`, 'r-01 false']])
    await p
      .getByText(lang === 'zh' ? '这间房没有路线，只能看按键。' : 'This room has no route')
      .first()
      .waitFor()
    await fits(p, 'a change before the first label')
    await p.reload()
    await p.locator('.cmp[aria-busy=false]').waitFor()
    eq(await on(), [1, [`${name} true`, 'r-01 false']], 'the address says which one')
    await p.context().close()
  }
  console.log('A change before the first label: OK')
}
