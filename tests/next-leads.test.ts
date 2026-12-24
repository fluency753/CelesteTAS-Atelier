// leads.json: what it takes, and how it says what is wrong with one of them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readLeads } from '../scripts/next-leads.js'

const file = join(mkdtempSync(join(tmpdir(), 'atelier-leads-')), 'leads.json')
const read = (list: unknown) => {
  writeFileSync(file, typeof list === 'string' ? list : JSON.stringify(list))
  return readLeads(file)
}
const lead = {
  id: '6a-05-lead',
  chapter: '6A',
  rooms: ['05'],
  frames: 2,
  how: '早 1 帧进来，差一点过不了那颗刺。a-01/a-02/a-03 都一样，整章的 6A.tas 还没试。',
  by: ['Player A with Model X'],
  gap: '差 0.26 像素',
  gap_size: 0.26,
  tried: ['换成 1/2 的速度，不行。'],
  sure: '模拟器里量的。',
  at: 'e9cb47c',
}

test('one with everything, and one with the least there can be', () => {
  const { gap, gap_size, tried, sure, ...least } = lead
  const all = [lead, { ...least, id: '6a-06-lead' }]
  assert.deepEqual(read(all), { leads: all, wrong: [] })
  // The date is for whoever writes the file. Nothing in a field is no field, and some programs begin with a mark.
  const more = { ...lead, date: '2030-01-04', done_by: null, sure: '' }
  assert.deepEqual(read('\ufeff' + JSON.stringify([more])).leads, [{ ...least, gap, gap_size, tried }])
})
test('one that is wrong is left out, with its number and all that is wrong with it', () => {
  const first = { ...lead, id: '6a-04-lead' }
  const wrong: [object, string][] = [
    [{ chapter: '6D' }, 'chapter 没有这一章'],
    [{ rooms: '05' }, 'rooms 要写成列表'],
    [{ rooms: [] }, 'rooms 一间都没有'],
    [{ frames: '2' }, 'frames 要写成整数'],
    [{ how: undefined, gap_size: '0.26' }, 'how 没有写；gap_size 要写成数字'],
    [{ at: 'HEAD' }, 'at 要写官方那一版的提交号，至少 7 位'],
    // Everybody can read these.
    [{ sure: String.raw`见 ag\N1\结果` }, String.raw`sure 里面有“ag\N1\结果”，外面的人看不懂，换个说法`],
    [{ how: '照 survey2.py 量的' }, 'how 里面有“survey2.py”，外面的人看不懂，换个说法'],
    [{ tried: ['见 /srv/x/y'] }, 'tried 里面有“/srv/x/y”，外面的人看不懂，换个说法'],
    [{ tried: ['小改过。', 'K1 量到第 92 帧。'] }, 'tried 里面有“K1”，外面的人看不懂，换个说法'],
    [{ by: ['找帧会话2'] }, 'by 里面有“会话”，外面的人看不懂，换个说法'],
  ]
  for (const [more, why] of wrong)
    assert.deepEqual(
      read([first, { ...lead, ...more }]),
      { leads: [first], wrong: [{ id: lead.id, why: 'leads.json 第 2 条 6a-05-lead：' + why }] },
      why,
    )
  // Without a proper id nobody can say which one it is.
  assert.deepEqual(read([{ ...lead, id: '6a-05' }, null]).wrong, [
    { why: 'leads.json 第 1 条 6a-05：id 要写成 6a-05-lead 这样' },
    { why: 'leads.json 第 2 条：' + ['id', 'chapter', 'rooms', 'frames', 'how', 'by', 'at'].map((f) => f + ' 没有写').join('；') }, // prettier-ignore
  ])
  assert.deepEqual(read([lead, lead]), {
    leads: [lead],
    wrong: [{ id: lead.id, why: 'leads.json 第 2 条 6a-05-lead：前面已经有一条同名的' }],
  })
  assert.deepEqual(read({ leads: [lead] }), { leads: [], wrong: [{ why: 'leads.json 要写成一个列表' }] })
  assert.match(read('[{"id"').wrong[0].why, /^leads\.json 读不了，/)
})
