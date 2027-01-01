// The short explanations of what we found: a sentence or two that stand before the full one, in both languages. They are
// in a list of their own beside the others. Nothing waits for it: whatever is wrong in it is named, and that entry has
// only its full explanation then.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import type { Entry } from '../server/next-data.js'
import { inOurWords, isChinese, isEnglish } from '../server/next-words.js'

export const SHORT = '讲解.json'
const text = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1))
const One = z.object({
  /** What it saved when this was written. When it saves something else by now, this is about another way. */
  frames: z.int(),
  zh: text,
  en: text,
  date: z.string().default(''),
  /** Whose words these are, where they are not ours, and the message they are from. */
  by: z.string().nullish(),
  src: z.string().nullish(),
})
type One = z.infer<typeof One>
const MESSAGE = 'https://discord.com/channels/'
const COLUMNS: Record<string, string> = { frames: '帧数', zh: '中文', en: '英文' }

/** What the list says, or why it cannot be read: somebody can be writing it. */
function readShort(file: string): Record<string, unknown> | string | undefined {
  if (!existsSync(file)) return undefined
  try {
    const list = JSON.parse(readFileSync(file, 'utf8').replace(/^\ufeff/, ''))
    return list && typeof list === 'object' && !Array.isArray(list) ? list : `${SHORT} 不是一份对照表`
  } catch (e) {
    return `${SHORT} 读不了：${(e as Error).message}`
  }
}
const wrong = (o: One, e: Entry) =>
  !isChinese(o.zh)
    ? '中文里没有汉字'
    : !isEnglish(o.en)
      ? '英文大半是汉字'
      : o.by && !o.src?.startsWith(MESSAGE)
        ? `写了是 ${o.by} 的话，没有消息链接`
        : o.frames !== e.frames
          ? `说的是快 ${o.frames} 帧，现在是 ${e.frames} 帧，要重写`
          : undefined

/** Puts them to our entries, and says what is wrong with the list. `called`: which entry a file of one change belongs to,
 *  by its name. `was`: the entries that the site has. */
export function shorten(
  folder: string,
  entries: Entry[],
  called: ReadonlyMap<string, string>,
  was: Entry[],
  theirs: (id: string) => boolean,
): string[] {
  const list = readShort(join(folder, SHORT))
  // Of a -0f these are the sentences that the list has for each of its rooms.
  const mine = new Map(
    entries.filter((e) => e.status !== 'lead' && !e.split && !e.by_room).map((e) => [e.id, e]),
  )
  if (list === undefined || typeof list === 'string') {
    const old = new Map(was.map((e) => [e.id, e]))
    for (const e of mine.values()) {
      const o = old.get(e.id)
      if (o?.short && o.frames === e.frames)
        Object.assign(e, { short: o.short, short_en: o.short_en, short_by: o.short_by })
    }
    return list === undefined ? [] : [`${list}。网站上的短说明先不动`]
  }
  const found = new Map<Entry, { key: string; one: One }>()
  const notes: string[] = []
  for (const [key, value] of Object.entries(list)) {
    const id = entries.some((e) => e.id === key) ? key : (called.get(key) ?? key)
    const e = mine.get(id)
    const one = One.safeParse(value)
    const why = !e
      ? theirs(id) || entries.some((x) => x.id === id && x.split)
        ? '是别人交的'
        : entries.some((x) => x.id === id)
          ? entries.some((x) => x.id === id && x.by_room)
            ? '0 帧的用“分帧”里写的'
            : '是线索'
          : '没有这一条'
      : !one.success
        ? `${[...new Set(one.error.issues.map((i) => COLUMNS[String(i.path[0])] ?? String(i.path[0] ?? '这一项')))].join('、')}没写对`
        : wrong(one.data, e)
    if (why) {
      notes.push(`短说明 ${key} 没用上：${why}`)
      continue
    }
    const before = found.get(e!)
    if (!before || before.one.date <= one.data!.date) found.set(e!, { key, one: one.data! })
  }
  for (const e of mine.values()) {
    const one = found.get(e)?.one
    for (const k of ['short', 'short_en', 'short_by'] as const) delete e[k]
    if (!one) continue
    Object.assign(e, { short: inOurWords(one.zh), short_en: one.en })
    if (one.by) e.short_by = { name: one.by, url: one.src! }
  }
  return notes
}
/** Those of whoever keeps the list that have none yet. Others write what they find themselves. */
export function lackShort(entries: Entry[], uploader: string, most = 20) {
  const name = (by: string) => by.split(' with ')[0]
  const open = entries.filter(
    (e) => e.status !== 'lead' && !e.split && !e.short && e.by.some((by) => name(by) === name(uploader)),
  )
  const some = open.slice(0, most).map((e) => e.id)
  return [
    `缺短说明 ${open.length} 条`,
    ...(open.length ? [`  ${some.join('、')}${open.length > most ? ' 等' : ''}`] : []),
  ]
}
