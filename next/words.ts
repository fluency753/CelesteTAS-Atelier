// The language of the pages. The code has every text in Chinese behind a t, and en.ts has it in English.
import { counted as inWords, fill, formed, keyOf, plain, type Words } from './fill.js'

type Language = 'zh' | 'en'
const KEPT = 'atelier-lang'
/** What this device keeps, or only this tab. Where nothing can be kept it is asked for once more next time. */
const store = (area: 'localStorage' | 'sessionStorage') => ({
  get(key: string) {
    try {
      return window[area].getItem(key)
    } catch {
      return null
    }
  },
  put(key: string, value: string | null) {
    try {
      if (value === null) window[area].removeItem(key)
      else window[area].setItem(key, value)
    } catch {
      // Then it is not kept.
    }
  },
})
export const device = store('localStorage')
export const tab = store('sessionStorage')
const known = (s?: string | null): Language | undefined => (s === 'zh' || s === 'en' ? s : undefined)
/** Whether this tab was told that English is a translation: see notice.ts. */
export const NOTED = 'atelier-ai-note'
/** Tests read some of the pages without a browser. */
const here = typeof document !== 'undefined'
/** What an address says goes before what was picked on this device, and that before what the browser prefers. */
const asked = here ? known(new URLSearchParams(location.search).get('lang')) : 'zh'
export const LANG: Language =
  asked ?? known(here ? device.get(KEPT) : null) ?? (/^zh\b/i.test(navigator.language) ? 'zh' : 'en')
export const EN = LANG === 'en'
/** Goes in front of the #, for as long as the address that was opened had it. */
export const QUERY = here && asked ? '?lang=' + asked : ''

/** Only those who read it load it. Until then index.html would still be there in Chinese. */
const load = async (): Promise<Words> => {
  document.body.style.visibility = 'hidden'
  try {
    return (await import('./en.js')).default
  } catch {
    return {}
  } finally {
    document.body.style.visibility = ''
  }
}
const WORDS: Words = EN ? await load() : {}
if (EN) {
  document.documentElement.lang = 'en'
  for (const e of document.querySelectorAll('[data-t]')) {
    const text = WORDS[e.textContent.trim()]
    if (text !== undefined) e.textContent = text
    for (const name of ['aria-label', 'title']) {
      const said = WORDS[e.getAttribute(name) ?? '']
      if (said !== undefined) e.setAttribute(name, said)
    }
  }
}

/** A text of the pages. */
export function t(parts: TemplateStringsArray, ...values: unknown[]) {
  const english = EN ? WORDS[keyOf(parts)] : undefined
  return english === undefined ? plain(parts, values) : fill(keyOf(parts), english, values)
}
/** The same for a word that comes from the server or stands in a list. */
export const word = (text: string) => (EN ? (WORDS[text] ?? formed(text) ?? text) : text)
/** How many, in front of 间. */
export const counted = (n: number) => (EN ? String(n) : inWords(n))
/** Said only in Chinese: beside it stands what the game calls it. */
export const only = (parts: TemplateStringsArray) => (EN ? '' : parts[0])
/** A name in the middle of a sentence: the official version. */
export const the = (name: string) =>
  EN ? 'the ' + name.replace(/^(?!Atelier)./, (c) => c.toLowerCase()) : name

/** To the other language, on the page that is open. Everything is said anew, so it is loaded anew. */
export function swap() {
  const to = EN ? 'zh' : 'en'
  device.put(KEPT, to)
  tab.put(NOTED, null)
  location.href = `/?lang=${to}${location.hash}`
}
