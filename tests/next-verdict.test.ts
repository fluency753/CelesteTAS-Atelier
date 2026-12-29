import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import type { Event } from '../next/desk.js'
import { hash } from '../server/core.js'
import { fromFile, type Known } from '../server/next-check.js'
import { asSent, retime, told, verdict, withTime, type Ran } from '../server/next-verdict.js'
import { Repo, at, tas } from './next-world.js'

type Part = Extract<Ran, { of: number }>['parts'][number]
const ran = (chapter: number, more: Partial<Part>): Ran => ({
  of: 1,
  parts: [
    {
      start: 'a',
      stop: 'complete',
      detail: 'Completed',
      room: 'end',
      over: true,
      file: 1000,
      chapter,
      deaths: [],
      leaves: 0,
      rest: '',
      ...more,
    },
  ],
})

test('a death matched in the official file is not reported as a deathless run', () => {
  const official = ran(900, { deaths: [['c-02', 40]] })
  const sent = ran(897, { deaths: [['c-02', 38]] })
  const v = verdict('2B', official, sent, 3, '章节计时')
  assert.equal(v.is, 'passed')
  assert.equal(told(v, sent), '死亡都在官方版也死过的房间，计时对得上')
})

test('the ending behind a scene is inferred, not played', () => {
  const scene = { over: false, stop: 'cutscene', detail: 'ch9_end_golden', room: 'z' }
  const sent = ran(897, scene)
  const v = verdict('9', ran(900, scene), sent, 3, '章节计时')
  assert.equal(v.is, 'passed')
  assert.equal(told(v, sent), '放到结尾过场，剩下的按键和官方版一样，计时对得上')
})

test('a complete run and a bare verdict are distinguished', () => {
  const sent = ran(897, {})
  const v = verdict('2B', ran(900, {}), sent, 3, '章节计时')
  assert.equal(told(v, sent), '从头放到尾，没死，计时对得上')
  assert.equal(told(v), '计时对得上')
})

test('a change in the number of significant digits keeps all the original leading zeros', () => {
  const text = '1,R\n#ChapterTime: 0:01.700 (00100)\nMidwayChapterTime: 0:00.017(1)\n'
  const fixed = withTime(text, '章节计时', 99)
  assert.equal(fixed, text.replace('0:01.700 (00100)', '0:01.683 (0099)'))
  assert.equal(withTime(fixed!, '章节计时', 100), text)
})

for (const key of ['ChapterTime', 'FileTime']) {
  test(key + ' with leading zeros survives two corrections and a return to the original time', async () => {
    const chapter = '2A'
    const repo = new Repo()
    const file = (n: number) =>
      tas(
        [
          ['r-01', ['20,R']],
          ['r-02', [String(n) + ',R,J']],
          ['r-03', ['20,L']],
        ],
        n + 40,
        key,
      )
    repo.commit('first', { '2A.tas': file(21) }, at(1))
    const { chapters } = await repo.record()
    const known: Known = {
      rooms: [],
      entries: [],
      chapters: new Map(),
      others: new Map(),
      history: async (id) => chapters[id],
      github: repo.fetch,
      file: async () => undefined,
    }
    const original = file(20).replace('(60)', '(060)').replace(/\n/g, '\r\n') + '# end'
    let body: Buffer = Buffer.from(original)
    const log: Event[] = [{ at: at(1), what: 'sent' }]
    for (const [says, saves] of [
      [1, 2],
      [2, 3],
      [3, 1],
    ]) {
      const made = await fromFile(body.toString(), { chapter }, known)
      const entry = { ...made.entry, by: ['A'], id: '2A-test', how: 'one change' }
      const row = { chapter, body: gzipSync(body), sha: hash(body), d: { entry }, log }
      const result = await retime(row, { made }, { says, saves }, known)
      assert.ok(result)
      log.push({ at: at(2), what: 'retimed', time: result.time })
      body = result.body
      assert.equal(result.time.is, 61 - saves)
      assert.equal(asSent(body, entry.base.timing, log).toString(), original)
      if (saves === 1) assert.equal(body.toString(), original)
      else assert.throws(() => asSent(Buffer.concat([body, Buffer.from('\n')]), entry.base.timing, log))
    }
  })
}
