// Every file of the official repository that is a result of its own: the 25 chapters, and 78 more of other
// kinds. Pages, server and commands read the list from here. What is not in it, because the files say so
// themselves: times, names and dates, and what a whole run is put together from.
import { CHAPTERS } from './chapters.js'

export type Category = 'side' | 'nmg' | 'dashless' | 'collect' | 'golden' | 'full' | 'other'
export type Baseline = {
  /** Also its address: #c-3hc. */
  id: string
  /** In the official repository. */
  path: string
  kind: Category
  /** The chapter it belongs to. A whole run has none. */
  of?: string
  /** What the official repository calls it. This is what lists show. */
  short: string
  /** For its own page. */
  name: string
  name_en: string
  /** Where one trip into the chapter is not enough to have everything: which one this is, "1/3". */
  trip?: string
}

/** In the order of the pages. */
export const CATEGORIES: Record<Category, { title: string; about: string }> = {
  side: { title: '单章', about: '每一章从头跑到尾，什么都不收集。' },
  nmg: { title: '不用大漏洞', about: '不用大漏洞（No Major Glitches）走完第 9 章，不算在 25 章里。' },
  dashless: { title: '无冲', about: '整章一次冲刺都不用。' },
  collect: { title: '收集', about: '把一章里的草莓、磁带、水晶之心拿到。' },
  golden: { title: '金草莓', about: '带着金草莓从头跑到尾，中间不能死。' },
  full: { title: '整局', about: '从新开的存档一路跑下去，由各章的稿子拼成。' },
  other: { title: '序章和尾声', about: '整局里用到，不算在 25 章里。' },
}

type Row = [id: string, name: string]
/** Those with a G are the ones that the 202 berries run enters. They are in the folder of the golden runs, and have no
 *  golden berry: that run gets those by other files. */
const COLLECT: Row[] = [
  ['1HC', '1A 心＋磁带'],
  ['1SH0', '1A 草莓＋心，第 1 趟'],
  ['1SH0G', '1A 草莓＋心，第 1 趟，202 草莓用'],
  ['1SH1', '1A 草莓，第 2 趟'],
  ['1SH2', '1A 草莓，第 3 趟'],
  ['1SHC', '1A 全收集，第 3 趟'],
  ['2S', '2A 全草莓'],
  ['2HC', '2A 心＋磁带'],
  ['2SHC', '2A 全收集'],
  ['2SHCG', '2A 全收集，202 草莓用'],
  ['3SH', '3A 全草莓＋心'],
  ['3HC', '3A 心＋磁带'],
  ['3SHC', '3A 全收集'],
  ['3SHCG', '3A 全收集，202 草莓用'],
  ['4SH0', '4A 草莓＋心，第 1 趟'],
  ['4SH1', '4A 草莓，第 2 趟'],
  ['4HC', '4A 心＋磁带'],
  ['4SHC', '4A 全收集，第 1 趟'],
  ['4SHCG', '4A 全收集，第 1 趟，202 草莓用'],
  ['5S', '5A 全草莓'],
  ['5AC', '5A 只拿磁带'],
  ['5HC', '5A 心＋磁带'],
  ['5SHC', '5A 全收集'],
  ['5SHCG', '5A 全收集，202 草莓用'],
  ['6AC', '6A 只拿磁带'],
  ['6HC', '6A 心＋磁带'],
  ['7S', '7A 全草莓'],
  ['7HC', '7A 心＋磁带'],
  ['7SHC', '7A 全收集'],
  ['7SHCG', '7A 全收集，202 草莓用'],
  ['8S', '8A 全草莓'],
  ['8AC', '8A 只拿磁带'],
  ['8SCG', '8A 全草莓＋磁带，202 草莓用'],
  ['9S', '9 月莓'],
]
const GOLDEN: Row[] = [
  ['1BG', '1B 金草莓'],
  ['1CG', '1C 金草莓'],
  ['1DG', '1A 无冲 金草莓'],
  ['2AG', '2A 金草莓'],
  ['2BG', '2B 金草莓'],
  ['2CG', '2C 金草莓'],
  ['3AG', '3A 金草莓'],
  ['3BG', '3B 金草莓'],
  ['3CG', '3C 金草莓'],
  ['4AG', '4A 金草莓'],
  ['4BG', '4B 金草莓'],
  ['4CG', '4C 金草莓'],
  ['5AG', '5A 金草莓'],
  ['5BG', '5B 金草莓'],
  ['5CG', '5C 金草莓'],
  ['6AG', '6A 金草莓'],
  ['6BG', '6B 金草莓'],
  ['6CG', '6C 金草莓'],
  ['7AG', '7A 金草莓'],
  ['7BG', '7B 金草莓'],
  ['8AG', '8A 金草莓'],
  ['8BG', '8B 金草莓'],
  ['8CG', '8C 金草莓'],
  ['9G', '9 金草莓'],
]
/** The name of the file begins with "0 - ". */
const WHOLE: [...Row, file: string][] = [
  ['any', 'Any%', 'Any%'],
  ['any-pure', 'Any% Pure', 'Any% Pure'],
  ['true-ending', '真结局', 'True Ending'],
  ['all-a', '全 A 面', 'All A Sides'],
  ['all-b', '全 B 面', 'All B Sides'],
  ['all-c', '全 C 面', 'All C Sides'],
  ['cassettes', '全磁带', 'All Cassettes'],
  ['hearts', '全水晶之心', 'All Hearts'],
  ['red-berries', '全红草莓', 'All Red Berries'],
  ['chapters', '全章节', 'All Chapters'],
  ['100', '100%', '100%'],
  ['202', '202 草莓', '202 Berries'],
  ['bny', 'Bny%', 'Bny%'],
  ['crash', 'Crash%', 'Crash%'],
  ['crash-pure', 'Crash% Pure', 'Crash% Pure'],
  ['prologue', '序章', 'Prologue'],
  ['epilogue', '尾声', 'Epilogue'],
  ['epilogue-fast', '尾声，快的一版', 'EpilogueFast'],
]

const ENGLISH: Record<string, string> = {
  '不用大漏洞（NMG）': 'No Major Glitches (NMG)',
  无冲: 'Dashless',
  '无冲 金草莓': 'Dashless Golden',
  金草莓: 'Golden',
  草莓: 'Berries',
  全草莓: 'All Berries',
  心: 'Heart',
  磁带: 'Cassette',
  只拿磁带: 'Cassette Only',
  全收集: 'Full Clear',
  月莓: 'Moon Berry',
  '202 草莓用': 'for 202 Berries',
}
/** 1A 草莓＋心，第 1 趟 is 1A Berries + Heart, visit 1. */
const english = (name: string) =>
  name
    .split('，')
    .map((part) => {
      if (ENGLISH[part]) return ENGLISH[part]
      const [, of, what] = /^(\w+) (.+)$/.exec(part.replace(/^第 (\d) 趟$/, 'visit $1')) ?? ['', part, '']
      return [
        of,
        ...(what
          ? [
              what
                .split('＋')
                .map((w) => ENGLISH[w] ?? w)
                .join(' + '),
            ]
          : []),
      ].join(' ')
    })
    .join(', ')
/** 3HC and 3BG belong to 3A and 3B, and the chapter with no sides is 9. */
const chapterOf = (id: string) => (id[0] === '9' ? '9' : id[0] + (/^.([BC])/.exec(id)?.[1] ?? 'A'))
/** How many trips it takes to have every strawberry. */
const TRIPS: Record<string, number> = { '1A': 3, '4A': 2 }
/** Where the 202 berries run has its own: all golden ones, and some that collect. */
const folderOf = (kind: Category, id: string) =>
  kind === 'golden' || (kind === 'collect' && id.endsWith('G')) ? '202/' : ''
function inChapter(kind: Category) {
  return ([id, name]: Row): Baseline => {
    const of = chapterOf(id)
    const trip = /第 (\d) 趟/.exec(name)?.[1]
    const names = { short: id, name, name_en: english(name) }
    const file = { id, path: `${folderOf(kind, id)}${id}.tas`, kind, of, ...names }
    return trip ? { ...file, trip: `${trip}/${TRIPS[of]}` } : file
  }
}
export const BASELINES: Baseline[] = [
  ...CHAPTERS.map((id): Row => [id, id]).map(inChapter('side')),
  inChapter('nmg')(['9NMG', '9 不用大漏洞（NMG）']),
  inChapter('dashless')(['1D', '1A 无冲']),
  ...COLLECT.map(inChapter('collect')),
  ...GOLDEN.map(inChapter('golden')),
  ...WHOLE.map(([id, name, file]): Baseline => {
    const kind = /logue/.test(file) ? 'other' : 'full'
    return { id, path: `0 - ${file}.tas`, kind, short: file, name, name_en: file }
  }),
]
/** What somebody can send something in for: files that play one chapter by themselves. The others are put together
 *  from these. */
export const SENDABLE = BASELINES.filter((b) => b.kind !== 'full' && b.kind !== 'other').map((b) => b.id)
/** Those that are about not dashing: 1D, and the golden run of it. */
export const isDashless = (id: string) => /^1D/.test(id)
/** The one without the big glitch. No program can tell whether a file uses it, so somebody looks at each of them. */
export const isNoGlitch = (id: string) => baseline(id)?.kind === 'nmg'
const BY = new Map(BASELINES.map((b) => [b.id.toLowerCase(), b]))
/** However it is written: 3hc, 3HC. */
export const baseline = (id: string) => BY.get(id.toLowerCase())
