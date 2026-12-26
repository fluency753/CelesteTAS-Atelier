// How a sentence is said in another language. The code has the sentences in Chinese, as templates; a list has what
// each of them is in English, by the Chinese one with {} for what stands in it.

export type Words = Record<string, string>
export const keyOf = (parts: readonly string[]) => parts.join('{}')

/** What a value counts, also when it is written 1,234 or stands in a tag. */
const counts = (v: unknown) => Number(String(v).replace(/<[^>]+>|,/g, ''))
/** The English of a sentence with its values in it. {1} is the first value, {1|frame} "1 frame" or "2 frames", and
 *  {1:Lead|Leads} only the word. In Chinese a sentence follows the one before it without a space, and Latin letters
 *  have spaces around them that are one too many beside a comma, or beside another space. */
export function fill(chinese: string, english: string, values: readonly unknown[]) {
  const text = english.replace(
    /\{(\d)(?:([:|])([^{}|]*)(?:\|([^{}]*))?)?\}/g,
    (all, n: string, how: string | undefined, one = '', many = one + 's', from: number) => {
      const value = values[+n - 1]
      if (!how) {
        const said = /[\s(]/.test(english[from - 1] ?? '') ? String(value).trimStart() : String(value)
        return /[.,:;!?)]/.test(english[from + all.length] ?? '') ? said.trimEnd() : said
      }
      const word = counts(value) === 1 ? one : many
      return how === '|' ? `${value} ${word}` : word
    },
  )
  return /[。！？；：，]$/.test(chinese) && /[.!?;:,]$/.test(english) ? text + ' ' : text
}
/** The sentence as it stands. What comes after § tells two meanings of the same words apart, and is not shown. */
export const plain = (parts: readonly string[], values: readonly unknown[]) =>
  parts.map((s, i) => s.replace(/§.*$/s, '') + (i < values.length ? String(values[i]) : '')).join('')

const DIGITS = '零一两三四五六七八九'
/** Two rooms are 两间, and twelve 12 间. */
export const counted = (n: number) => DIGITS[n] ?? String(n)

/* ---------- what explanations say in the same way every time ---------- */
const about = (text?: string, first = true) => (text ? (first ? 'About ' : 'about ') : '')
const range = (a: string, b?: string) => (b ? `${a} to ${b}` : a)
const WAY: Record<string, string> = {
  横向: 'off horizontally',
  高度: 'off vertically',
  竖向: 'off vertically',
  落地高度: 'off vertically on landing',
}
const SPEED: Record<string, string> = { 横速: 'Horizontal speed', 下落速度: 'Falling speed' }
const PART: Record<string, string> = {
  前一处: 'first part',
  后一处: 'second part',
  开头: 'start',
  末尾: 'end',
}
const frames = (n: string) => `${n} frame${n === '1' ? '' : 's'}`
const rooms = (n: string) => (DIGITS.includes(n) ? String(DIGITS.indexOf(n)) : n)
const FORMS: [form: RegExp, english: (m: RegExpExecArray) => string][] = [
  [
    /^(横向|高度|竖向|落地高度)差 ?([\d.]+)(?: 到 ([\d.]+))? 像素( ?左右)?$/,
    ([, way, a, b, or]) => `${about(or)}${range(a, b)} px ${WAY[way]}`,
  ],
  [
    /^(横速|下落速度)差 ?([\d.]+)(?: 到 ([\d.]+))?( ?左右)?$/,
    ([, what, a, b, or]) => `${SPEED[what]} off by ${about(or, false)}${range(a, b)}`,
  ],
  [/^差 ?([\d.]+)(?: 到 ([\d.]+))? 像素( ?左右)?$/, ([, a, b, or]) => `${about(or)}${range(a, b)} px off`],
  [/^还差 (\d+) 帧(?:凑满 (\d+) 帧)?$/, ([, a, b]) => `${frames(a)} short${b ? ` of a full ${b}` : ''}`],
  [/^快 (\d+) 帧$/, ([, n]) => `Saves ${frames(n)}`],
  [
    /^([两三四五六七八九]|\d+)间要一起套(?:，整章快 (\d+) 帧)?$/,
    ([, n, f]) =>
      `These ${rooms(n)} rooms go in together${f ? ` and save ${frames(f)} over the whole chapter` : ''}`,
  ],
  [
    /^和另外 (\d+) 条一起交的，说明在总的那一页$/,
    ([, n]) =>
      `Sent in together with ${n} other${n === '1' ? '' : 's'}. The explanation is on the page of the whole file`,
  ],
  [/^(\d+)(?:～(\d+))? 旗$/, ([, a, b]) => (b ? `flags ${a}–${b}` : `flag ${a}`)],
  [/^(前一处|后一处|开头|末尾)$/, ([, part]) => PART[part]],
]
/** The English of one of these. Undefined for everything else: that is translated by hand. */
export function formed(chinese: string) {
  for (const [form, english] of FORMS) {
    const m = form.exec(chinese)
    if (m) return english(m)
  }
}
