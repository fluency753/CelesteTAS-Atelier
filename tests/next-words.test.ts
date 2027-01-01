// Everything that is said in Chinese has an English side, and the other way round nothing is left over.
import test from 'node:test'
import { deepStrictEqual as eq, ok } from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import ts from 'typescript'
import { BASELINES, CATEGORIES } from '../next/baselines.js'
import { WHOLE_RUN } from '../next/desk.js'
import pages from '../next/en.js'
import { counted, fill, formed, keyOf, plain } from '../next/fill.js'
import { inEnglish as dateOf, zone } from '../next/time.js'
import sentences from '../server/en.js'
import { inEnglish, isOpen, nameOf, said } from '../server/next-words.js'

const CHINESE = /[\u3001\u3002\u4e00-\u9fff\uff00-\uffef]/
const at = (path: string) => new URL('../' + path, import.meta.url)
const parse = (path: string) =>
  ts.createSourceFile(path, readFileSync(at(path), 'utf8'), ts.ScriptTarget.Latest, true)
const partsOf = (n: ts.TemplateLiteral) =>
  ts.isTemplateExpression(n) ? [n.head.text, ...n.templateSpans.map((s) => s.literal.text)] : [n.text]
type Found = { key: string; tag?: string; line: string }
/** Every text of a file with Chinese in it, and what stands before it. Not what only compares: that is data. */
function texts(path: string): Found[] {
  const file = parse(path)
  const out: Found[] = []
  const data = (n: ts.Node) => {
    const p = n.parent
    if (ts.isLiteralTypeNode(p) || ts.isElementAccessExpression(p) || ts.isImportDeclaration(p)) return true
    if (ts.isPropertyAssignment(p) && p.name === n) return true
    if (ts.isBinaryExpression(p) && /^[=!]==$/.test(p.operatorToken.getText())) return true
    const of = ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && p.expression.name.text
    return !!of && ['split', 'replace', 'replaceAll', 'startsWith', 'includes'].includes(of)
  }
  const visit = (n: ts.Node) => {
    const line = `${path}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}`
    if (ts.isTemplateLiteral(n) || ts.isStringLiteral(n)) {
      const key = keyOf(ts.isStringLiteral(n) ? [n.text] : partsOf(n))
      const tag = ts.isTaggedTemplateExpression(n.parent) ? n.parent.tag.getText() : undefined
      if (tag === 't' || (CHINESE.test(key) && !data(n))) out.push({ key, tag, line })
    }
    ts.forEachChild(n, visit)
  }
  visit(file)
  return out
}
/** The numbers of the values that a translation has a place for. */
const holes = (english: string) => [...new Set([...english.matchAll(/\{(\d)[^{}]*\}/g)].map((m) => +m[1]))]
const values = (key: string) => key.split('{}').length - 1

/** What the pages take from the server or from a list, and look up as it is. */
const NAMES = [
  ...Object.values(CATEGORIES).flatMap(({ title, about }) => [title, about]),
  ...[WHOLE_RUN, '文件计时', '章节计时'],
  // The kinds of jumps in the routes, all that there are in the real ones
  ...['地面跳', '狼跳', '抓跳', '蹬墙跳', '蹭墙跳', '水面跳', '梦境跳', '弹簧', '进房上冲', '其他跳'],
  ...texts('server/next-view.ts')
    .map((x) => x.key)
    .filter((key) => /^(官方版（|这|收录版$|旧版$|上一版$|改自的)/.test(key) && key.length < 12),
]
/** Not said by the pages: read by the server as well, or a language of its own. */
const SHARED = ['api.ts', 'baselines.ts', 'core.ts', 'desk.ts', 'en.ts', 'fill.ts', 'time.ts']

test('every text of the pages is there in English, and no more than that', () => {
  const files = readdirSync(at('next')).filter((f) => f.endsWith('.ts') && !SHARED.includes(f))
  const all = files.flatMap((f) => texts('next/' + f))
  eq(
    all.filter((x) => !['t', 'only'].includes(x.tag ?? '') && !/^中文$/.test(x.key)).map((x) => x.line),
    [],
    'a text without a t before it is only there in Chinese',
  )
  const html = readFileSync(at('index.html'), 'utf8')
  const marked = [...html.matchAll(/<\w+([^>]*\sdata-t[^>]*)>([^<]*)/g)].flatMap(([, attributes, text]) => [
    ...[...attributes.matchAll(/(?:aria-label|title)="([^"]*)"/g)].map((m) => m[1]),
    ...(text.trim() ? [text.trim()] : []),
  ])
  const said = html.replace(/<!--.*?-->/gs, '').match(/[^<>"\n]*[\u4e00-\u9fff][^<>"\n]*/g)!
  eq(
    said.map((s) => s.trim()).filter((s) => !marked.includes(s)),
    [],
    'index.html',
  )
  const used = new Set([...all.filter((x) => x.tag === 't').map((x) => x.key), ...NAMES, ...marked])
  eq(
    [...used].filter((key) => !Object.hasOwn(pages, key)),
    [],
    'without English',
  )
  eq(
    Object.keys(pages).filter((key) => !used.has(key)),
    [],
    'left over',
  )
})
test('everything the server says is there in English, and no more than that', () => {
  const files = ['check', 'verdict', 'desk', 'account', 'archive'].map((f) => `server/next-${f}.ts`)
  const used = new Set([...files.flatMap(texts).map((x) => x.key), '放得到底，', WHOLE_RUN])
  // The parts of lists, and what says which kind of timing a file has.
  for (const key of ['、', '，', '文件计时', '章节计时']) used.delete(key)
  eq(
    [...used].filter((key) => !Object.hasOwn(sentences, key)),
    [],
    'without English',
  )
  eq(
    Object.keys(sentences).filter((key) => !used.has(key)),
    [],
    'left over',
  )
})
test('a translation has a place for every value', () => {
  /** These have a word of their own for it, or say it another way. */
  const without = new Set([
    '复制{}',
    '把{}{}做成的改动换进去',
    '{}{}把{}{}（{} 行）换成复制的这些。',
    '或者自己改：{}{}删掉{}{}（{}）。',
  ])
  for (const [name, list] of Object.entries({ pages, sentences }))
    for (const [key, english] of Object.entries(list)) {
      ok(!/[\u4e00-\u9fff]/.test(english), `${name}: ${key}`)
      const has = holes(english)
      ok(
        has.every((n) => n >= 1 && n <= values(key)),
        `${name}: ${key} has a value too many`,
      )
      if (!without.has(key)) eq(has.length, values(key), `${name}: ${key}`)
    }
})
test('values, plurals and full stops', () => {
  eq(fill('省了 {} 帧', 'saves {1|frame}', [1]), 'saves 1 frame')
  eq(fill('省了 {} 帧', 'saves {1|frame}', ['1,204']), 'saves 1,204 frames')
  eq(fill('{} 份', '{1|entry|entries}', ['<b>2</b>']), '<b>2</b> entries')
  eq(fill('线索 {}', '{1:Lead|Leads} {1}', [3]), 'Leads 3')
  eq(fill('改了 {}。', 'Changed {1}.', ['a']), 'Changed a. ', 'the next sentence begins after a space')
  eq(fill('改了 {}', 'Changed {1}.', ['{2}']), 'Changed {2}.')
  eq(fill('官方版{}里：{}', 'in{1}: {2}, {2}', [' 6A.tas ', ' a']), 'in 6A.tas: a, a', 'no space too many')
  eq(plain(['线索§多'], []), '线索')
  eq(plain(['第 ', ' 行§题'], [4]), '第 4 行')
  eq([2, 9, 12].map(counted), ['两', '九', '12'])
})
test('what explanations say the same way every time', () => {
  const all: [string, string | undefined][] = [
    ['横向差 0.25 像素', '0.25 px off horizontally'],
    ['高度差 7 到 10 像素', '7 to 10 px off vertically'],
    ['横向差 4 像素左右', 'About 4 px off horizontally'],
    ['横速差 6', 'Horizontal speed off by 6'],
    ['横速差 6 左右', 'Horizontal speed off by about 6'],
    ['下落速度差 1.23', 'Falling speed off by 1.23'],
    ['差 0.17 到 0.21 像素', '0.17 to 0.21 px off'],
    ['还差 1 帧', '1 frame short'],
    ['还差 2 帧凑满 3 帧', '2 frames short of a full 3'],
    ['快 1 帧', 'Saves 1 frame'],
    ['两间要一起套，整章快 4 帧', 'These 2 rooms go in together and save 4 frames over the whole chapter'],
    ['12间要一起套', 'These 12 rooms go in together'],
    ['3 旗', 'flag 3'],
    ['5～6 旗', 'flags 5–6'],
    ['后一处', 'second part'],
    ['和另外 1 条一起交的，说明在总的那一页', 'Sent in together with 1 other. The explanation is on the page of the whole file'],
    ['横向差 0.25 像素，再高一点', undefined],
    ['单套这一处会死在刺上', undefined],
  ] // prettier-ignore
  for (const [chinese, english] of all) eq(formed(chinese), english, chinese)
})
test('dates and time zones', () => {
  eq(['2030-01-05', '01-05', '2029-12'].map(dateOf), ['5 Jan 2030', '5 Jan', 'Dec 2029'])
  ok(/UTC[+−]\d/.test(zone(new Date(), true)) && !CHINESE.test(zone(new Date(), true)))
})
test('a translation is found by its sentence', () => {
  eq(nameOf(' 后面照搬官方版，进果冻。 '), '后面接续官方版，进梦境块')
  eq(['早跳 1 帧。', '横向差 2 像素', 'Jumps earlier'].map(isOpen), [true, false, false])
  const words = new Map([['早跳 1 帧', 'Jumps 1 frame earlier'], ['没成', 'No luck']]) // prettier-ignore
  const e = { how: '早跳 1 帧。', gap: '高度差 2 像素', sure: '没翻的', tried: ['没成', '也没翻'] }
  eq(inEnglish(e, words), {
    how_en: 'Jumps 1 frame earlier',
    gap_en: '2 px off vertically',
    tried_en: ['No luck', null],
  })
  eq(inEnglish({ how: '没翻的', tried: ['也没翻'] }, words), {}, 'nothing instead of an empty one')
})
test('the English of a finished sentence', () => {
  const all: [string, string | undefined][] = [
    ['怎么省的太短了，至少 6 个字。', 'How it saves time is too short, at least 6 characters.'],
    ['一天最多交 5 条，已经满了，3 小时以后再来。', 'At most 5 submissions a day, and that is used up. Come back in 3 hours.'],
    ['死在 r-02，进房后第 7 帧', 'dies in r-02, on frame 7 of the room'],
    ['少拿了 a-03 的草莓 2 颗、金草莓', 'does not collect: strawberry of a-03 ×2, golden strawberry'],
    ['文件里写的是快 1 帧，放出来慢 2 帧', 'the file says 1 frame faster, but played it is 2 frames slower'],
    ['放到 a-03，模拟器放得太久，停掉了', 'it plays up to a-03, it took too long in the simulator and was stopped'],
    [
      '第 3 行太长，一行最多 200 个字，第 5 行是断点，一共 12 行。这样的行不收，删掉再交。只收按键、注释和你改的那一版官方文件里有的指令。',
      'Not accepted: line 3 is too long, at most 200 characters, line 5 is a breakpoint, 12 lines in all. Delete such lines and submit again. Only inputs, comments and commands of the official file you changed are accepted.',
    ],
    [
      '房间和收录版对不上：少了 a-1、a-2 等 9 间，多了 开头。先交一条线索说清楚。',
      'The rooms do not match the Atelier version: a-1, a-2 … 9 rooms in all missing, opening added. Submit a lead first and explain.',
    ],
    ['管理员随手写的一句', undefined],
  ] // prettier-ignore
  for (const [chinese, english] of all) eq(said(chinese)?.trim(), english, chinese)
  // What somebody typed stays what it is.
  ok(
    said('第 6 行“坏的”。这样的行不收，删掉再交。只收按键、注释和你改的那一版官方文件里有的指令。')!.includes(
      '“坏的”',
    ),
  )
})
