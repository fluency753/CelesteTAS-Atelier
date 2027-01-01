// What is written by hand about the game and this site: both languages, in order, and only files that there are.
import test from 'node:test'
import { deepStrictEqual as eq, ok } from 'node:assert'
import { baseline } from '../next/baselines.js'
import { NOTICES } from '../server/next-notices.js'

test('notices written by hand', () => {
  const times = NOTICES.map((n) => n.at)
  eq(times, [...times].sort().reverse(), 'the newest first')
  for (const n of NOTICES) {
    ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(n.at), n.at)
    ok(Number.isFinite(Date.parse(n.at)), n.at)
    eq(new Date(n.at).toISOString(), n.at.replace('Z', '.000Z'), n.at)
    eq(n.say.length, n.say_en.length, 'a line in English for each')
    eq(!!n.rooms, n.kind === 'breaks')
    eq(!n.version, n.kind === 'words')
    for (const r of n.rooms ?? [])
      for (const id of [r.chapter, ...r.files]) ok(baseline(id.toLowerCase()) ?? baseline(id), id)
    const zh = [...n.say, ...(n.rooms ?? []).map((r) => r.say)]
    const en = [...n.say_en, ...(n.rooms ?? []).map((r) => r.say_en)]
    ok(!zh.some((s) => /[\uff0c\u3001\u3002]/.test(s)), 'no Chinese commas on this page')
    ok(!en.some((s) => /[\u3001-\u9fff\uff00-\uffef]/.test(s)))
  }
})
