// What was found and is not done yet. Those who look for frames keep these in leads.json, beside the list, with
// the fields that they had in extra.json before. From there they go to the site without anybody looking at them
// first, so each one is held against what the site can take.
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { readRoom } from '../next/core.js'
import { CHAPTERS } from '../next/chapters.js'

/** Beside leads.json: the .tas of those that have one. */
export const KEYS = 'leads'
/** What means something only to those who work on this: where a file is, what a program is called, the letter and
 *  number of a helper. A .tas may be named. */
const PRIVATE =
  /\S*\\\w\S*|(?<!\w)\/\w+\/\S*|\w+\.(?:py|md|jsonl?|csv|txt|log|cs|m?[jt]s|exe|dll|zip)\b|(?<![\w-])[A-Z]\d(?!\w)|会话|子代理/
/** The first thing in a text that nobody outside can make sense of. */
export const inside = (text: string) => PRIVATE.exec(text)?.[0]
const word = z.string('要写成文字')
const text = word
  .trim()
  .min(1, '是空的')
  .refine((s) => !inside(s), {
    error: ({ input }) => `里面有“${inside(String(input))}”，外面的人看不懂，换个说法`,
  })
const list = <T extends z.ZodType>(of: T) => z.array(of, '要写成列表')
const FIELDS = z.object({
  id: word.regex(/^\d[a-z0-9-]*-lead$/, '要写成 6a-05-lead 这样'),
  chapter: word.refine((c) => CHAPTERS.includes(c), '没有这一章'),
  rooms: list(word.transform(readRoom)).min(1, '一间都没有'),
  frames: z.int('要写成整数').min(0, '不能比 0 小'),
  how: text,
  by: list(text).min(1, '一个都没有'),
  gap: text.optional(),
  gap_size: z.number('要写成数字').min(0, '不能比 0 小').optional(),
  tried: list(text).optional(),
  sure: text.optional(),
  /** The commit of the official file it was found on, or the beginning of that. */
  at: word.regex(/^[0-9a-f]{7,40}$/, '要写官方那一版的提交号，至少 7 位'),
  done_by: word.optional(),
  /** The frames it has so far are in our file already as a -0f: the address of that one. */
  zero_by: word.optional(),
  /** Its keys: a whole .tas, in which only what the lead is about was changed. */
  file: word.regex(/^[\w-]+\.tas$/, '只写文件名，像 6a-05-lead.tas').optional(),
  /** What that file was made from: our file of the chapter, or the official one. */
  on: z.enum(['ours', 'official'], '要写 ours 或者 official').optional(),
  /** The file plays to the end and takes as long as the one it was made from: what it saves is waited for later. */
  plays_through: z.boolean('要写 true 或者 false').optional(),
})
const LEAD = FIELDS.refine((l) => !l.file || l.on, { path: ['on'] })
export type Lead = z.infer<typeof LEAD>
/** `id` is the lead that cannot go to the site as it is written. Where that is not known, there is none. */
export type Wrong = { id?: string; why: string }

export function readLeads(file: string) {
  const leads: Lead[] = []
  const wrong: Wrong[] = []
  const all = whole(file)
  if (typeof all === 'string') return { leads, wrong: [{ why: all }] }
  all.forEach((one, i) => {
    // Nothing in a field is the same as no such field.
    const lead = Object.fromEntries(Object.entries(one ?? {}).filter(([, v]) => v !== null && v !== ''))
    const { data, error } = LEAD.safeParse(lead)
    const which = `leads.json 第 ${i + 1} 条${lead.id ? ' ' + lead.id : ''}`
    if (data && !leads.some((l) => l.id === data.id)) leads.push(data)
    else if (data) wrong.push({ id: data.id, why: `${which}：前面已经有一条同名的` })
    else {
      const what = error.issues.map(({ path, message }) => {
        const [field] = path.map(String)
        return `${field} ${field in lead ? message : '没有写'}`
      })
      const known = FIELDS.shape.id.safeParse(lead.id).data
      wrong.push({ ...(known && { id: known }), why: `${which}：${what.join('；')}` })
    }
  })
  return { leads, wrong }
}
function whole(file: string): unknown[] | string {
  try {
    const all: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\ufeff/, ''))
    return Array.isArray(all) ? all : 'leads.json 要写成一个列表'
  } catch (e) {
    return `leads.json 读不了，${(e as Error).message}`
  }
}
