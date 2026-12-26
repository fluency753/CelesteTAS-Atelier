// The English of the explanations. It is in a list of its own beside the others, by the Chinese sentence, so that it
// makes no difference where a sentence comes from. Nothing waits for it: what nobody translated yet is counted and
// named, and stays in Chinese on the pages.
import { existsSync, readFileSync } from 'node:fs'
import { isOpen, nameOf } from '../server/next-words.js'

export const FILE = '英文.json'
type Told = {
  how?: string
  gap?: string
  sure?: string
  alone_note?: string
  detail?: string
  tried?: string[]
}
const COLUMNS = {
  how: '怎么省的',
  gap: '还差多少',
  sure: '怎么量的',
  alone_note: '要和谁一起用',
  detail: '补充说明',
  tried: '试过什么',
} as const
/** Every sentence that has to be translated by hand, by its name, with where it stands. */
export type Spoken = Map<string, { text: string; at: string[] }>
export function spoken(entries: (Told & { id: string })[], notes: [chapter: string, note: string][]): Spoken {
  const all: Spoken = new Map()
  const add = (at: string, text?: string) => {
    if (!text || !isOpen(text)) return
    const name = nameOf(text)
    if (!all.has(name)) all.set(name, { text, at: [] })
    all.get(name)!.at.push(at)
  }
  for (const e of entries)
    for (const [column, title] of Object.entries(COLUMNS) as [keyof typeof COLUMNS, string][])
      for (const text of [e[column]].flat()) add(`${e.id} ${title}`, text)
  for (const [chapter, note] of notes) add(`${chapter} 实机结果的说明`, note)
  return all
}

/** Mostly Chinese is no English: somebody copied the sentence, or mixed up the two sides. */
const isEnglish = (text: string) => {
  const letters = text.replace(/\s/g, '')
  return !!letters && (text.match(/[\u4e00-\u9fff]/g)?.length ?? 0) * 2 <= letters.length
}
/** What the list has, by name. A string says why it cannot be read: it is written while this looks at it. */
export function readEnglish(file: string): Map<string, string> | string {
  if (!existsSync(file)) return `没有 ${FILE}`
  try {
    const list = JSON.parse(readFileSync(file, 'utf8').replace(/^\ufeff/, '')) as Record<string, unknown>
    if (!list || typeof list !== 'object' || Array.isArray(list)) return `${FILE} 不是一份对照表`
    const found = new Map<string, string>()
    for (const [zh, en] of Object.entries(list))
      if (typeof en === 'string' && isEnglish(en)) found.set(nameOf(zh), en.trim())
    return found
  } catch (e) {
    return `${FILE} 读不了：${(e as Error).message}`
  }
}

/** What the database should have: only what the pages show. */
export const wanted = (all: Spoken, list: ReadonlyMap<string, string>) =>
  new Map([...all.keys()].flatMap((name) => (list.has(name) ? [[name, list.get(name)!] as const] : [])))
/** Always a line with the number, and then which ones, the first of them. */
export function lacking(all: Spoken, words: ReadonlyMap<string, string>, most = 20) {
  const open = [...all].filter(([name]) => !words.has(name)).map(([, x]) => x)
  const out = [`缺英文 ${open.length} 句`]
  for (const { text, at } of open.slice(0, most))
    out.push(`  ${at[0]}${at.length > 1 ? ` 等 ${at.length} 处` : ''}：${text}`)
  if (open.length > most)
    out.push(`  还有 ${open.length - most} 句。全部列出来：npm run --silent next -- english <清单文件夹>`)
  return out
}
/** The list of those that are missing, to be filled in. */
export const toFill = (all: Spoken, list: ReadonlyMap<string, string>) =>
  Object.fromEntries([...all].filter(([name]) => !list.has(name)).map(([, { text }]) => [text, '']))
