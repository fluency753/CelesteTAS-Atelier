// English beside the Chinese. Explanations are translated by hand, and the sync brings them in by the Chinese
// sentence, whoever wrote it. What the server says itself is put together in Chinese from the templates in the code,
// and en.ts has the same templates in English.
import type { Page } from '../next/api.js'
import { fill, formed } from '../next/fill.js'
import type { Simulated } from '../next/desk.js'
import en from './en.js'

const CHINESE = /[\u3001\u3002\u4e00-\u9fff\uff00-\uffef]/
export const isChinese = (text: string) => CHINESE.test(text)

/* ---------- explanations ---------- */
/** Words of the list for which the site has its own. */
export const WORDS: [theirs: RegExp, ours: string][] = [
  [/照[搬抄](?:官方版?)?/g, '接续官方版'],
  [/果冻块?/g, '梦境块'],
]
export const inOurWords = (text: string) => WORDS.reduce((s, [theirs, ours]) => s.replace(theirs, ours), text)
/** What a sentence is found by. A full stop at its end and a word that the site replaces make no difference. */
export const nameOf = (text: string) => inOurWords(text.trim()).replace(/。$/, '')
/** Mostly Chinese is no English: somebody copied the sentence, or mixed up the two sides. One Chinese character says
 *  more than two letters do, and numbers are the same in both. */
export function isEnglish(text: string) {
  const many = (what: RegExp) => text.match(what)?.length ?? 0
  return !!text.trim() && many(/[\u4e00-\u9fff]/g) * 2 <= many(/\p{Script=Latin}/gu)
}
/** By the name of the Chinese one. */
export type English = ReadonlyMap<string, string>
export const englishOf = (text: string, words: English) => {
  const name = nameOf(text)
  return formed(name) ?? words.get(name)
}
/** Whether somebody has to translate it. */
export const isOpen = (text: string) => isChinese(text) && formed(nameOf(text)) === undefined

type Told = {
  how?: string
  gap?: string
  sure?: string
  alone_note?: string
  detail?: string
  tried?: string[]
}
type InEnglish = Pick<Page, 'how_en' | 'gap_en' | 'sure_en' | 'alone_note_en' | 'detail_en' | 'tried_en'>
/** What is said about an entry, once more in English as far as there is any. Whoever sends something in writes both,
 *  and nobody translates that anew. */
export function inEnglish(
  e: Told & { how_en?: string; gap_en?: string; tried_en?: string[] },
  words: English,
): InEnglish {
  const one = (text?: string, own?: string) => (text ? (own ?? englishOf(text, words)) : undefined)
  const tried = e.tried?.map((t, i) => one(t, e.tried_en?.[i]) ?? null)
  const all = {
    ...{ how_en: one(e.how, e.how_en), gap_en: one(e.gap, e.gap_en), sure_en: one(e.sure) },
    ...{ alone_note_en: one(e.alone_note), detail_en: one(e.detail) },
    tried_en: tried?.some(Boolean) ? tried : undefined,
  }
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined))
}

/* ---------- what the server says ---------- */
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** One thing of a list, which is not taken for all of it. */
const ITEMS = ['{} {} 颗', '{} 的{}']
const both = (key: string) =>
  (ITEMS.includes(key) ? ['([^、]*)'] : ['(.*?)', '(.*)']).map(
    (any) => new RegExp(`^${key.split('{}').map(escaped).join(any)}$`, 's'),
  )
const FORMS = Object.keys(en)
  .filter((key) => key.includes('{}'))
  .map((key) => ({ key, forms: both(key) }))
/** `whole`: nothing in it was left as it came. */
type Half = { english: string; whole: boolean }
function list(parts: string[]): Half | undefined {
  const english = parts.length > 1 ? parts.map(find) : []
  return english.length && english.every((x) => x?.whole)
    ? { english: english.map((x) => x!.english).join(', '), whole: true }
    : undefined
}
function find(text: string): Half | undefined {
  if (!isChinese(text)) return { english: text, whole: true }
  if (Object.hasOwn(en, text)) return { english: fill(text, en[text], []), whole: true }
  // Sentences beside each other, before anything that could be one of them with the rest in it.
  const beside = list(text.split(/，(?=多了 )/))
  if (beside) return beside
  let half: Half | undefined
  for (const { key, forms } of FORMS)
    for (const form of forms) {
      const m = form.exec(text)?.slice(1)
      if (!m) continue
      const values = m.map(find)
      const whole = values.every((v) => v?.whole)
      const words = values.map((v, i) => v?.english ?? m[i])
      const found = { english: fill(key, en[key], words), whole }
      if (whole) return found
      // What somebody typed can stand in a sentence. It stays as it is, unless the sentence can be read another way.
      half ??= found
    }
  return list(text.split('、')) ?? list(text.split(/，(?=第 \d+ 行)/)) ?? half
}
/** The English of a sentence of this server, or undefined when it is not one of its own. */
export const said = (text: string) => find(text)?.english
const answer = (text: unknown) => (typeof text === 'string' ? said(text)?.trim() : undefined)
/** For an answer that says what is wrong. */
export const alsoInEnglish = (say: unknown) => {
  const say_en = answer(say)
  return say_en === undefined ? {} : { say_en }
}
/** For what the simulator said. */
export const told = (s?: Simulated): Simulated | undefined => s && { ...s, reason_en: answer(s.reason) }
