// A made-up official repository and a made-up folder of verified files, for the tests.
// Rooms, keys and names are invented. Real changes are never used here: this repository is public.
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { clock, flat, frames, rooms, split, type Reads } from '../next/core.js'
import { BASELINES, baseline } from '../next/baselines.js'
import { pad } from '../next/keys.js'
import { hash } from '../server/core.js'
import {
  CHAPTERS,
  advance,
  credit,
  gather,
  isAlone,
  type Commit,
  type Fetch,
  type Official,
} from '../server/next-official.js'
import type { Extra } from '../scripts/next-build.js'

/** A room label and the lines under it. The last line of a file is its timing. */
export const tas = (parts: [room: string, lines: string[]][], time: number, kind = 'ChapterTime') =>
  parts.flatMap(([room, lines]) => [`#lvl_${room}`, ...lines.map(pad), '']).join('\n') +
  `\n${kind}: ${clock(time)}(${time})\n`

type Change = { title: string; author: string; date: string; files: Record<string, string> }
/** A commit the way git writes it into a mail: long lines are folded, and other letters than ours spelled out. */
function mail(c: Change & { sha: string }, number: string) {
  const spelled = (s: string) =>
    /^[ -~]*$/.test(s)
      ? s
      : `=?UTF-8?q?${encodeURIComponent(s).replace(/_/g, '%5F').replace(/%20/g, '_').replace(/%/g, '=')}?=`
  const title = `[PATCH${number}] ${spelled(c.title)}`.replace(/(.{60,}?) /g, '$1\n ')
  const diffs = Object.keys(c.files).map(
    (p) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n@@ -1 +1 @@\n-a\n+b\n`,
  )
  const date = new Date(c.date).toUTCString().replace('GMT', '+0000')
  return `From ${c.sha} Mon Sep 17 00:00:00 2001\nFrom: ${spelled(c.author)}\n <someone@example.com>\nDate: ${date}\nSubject: ${title}\n\nMore about it.\n---\n x | 2 +-\n\n${diffs.join('')}-- \n2.40\n\n`
}
export class Repo {
  commits: (Change & { sha: string; all: Record<string, string> })[] = []
  /** Every address asked for, newest last. */
  asked: string[] = []
  down = false
  /** Commits that are not in the list of what changed, and a file that cannot be read. */
  hidden: string[] = []
  broken = ''
  commit(title: string, files: Record<string, string>, date: string, author = 'Someone') {
    const all = { ...this.commits.at(-1)?.all, ...files }
    const sha = hash(`${this.commits.length} ${title}`).slice(0, 40)
    this.commits.push({ sha, title, author, date, files, all })
    return sha
  }
  get head() {
    return this.commits.at(-1)!.sha
  }
  at = (sha: string, path: string) => this.commits.find((c) => c.sha === sha)?.all[path] ?? null
  textAt = async (sha: string, path: string) => (await gather(path, async (p) => this.at(sha, p)))!
  /** The commits that touched a file, newest first. */
  log = (path: string) => this.commits.filter((c) => path in c.files).reverse()
  fetch: Fetch = async (url) => {
    this.asked.push(url)
    if (this.down) throw Error('fetch failed')
    const answer = (body: string | null) => new Response(body ?? '', { status: body === null ? 404 : 200 })
    const u = new URL(url)
    if (u.pathname.endsWith('/info/refs')) return answer(`001e# service\n0000014f${this.head} HEAD\0caps\n`)
    if (u.hostname === 'raw.githubusercontent.com') {
      const [, , , sha, ...path] = u.pathname.split('/')
      if (this.broken && path.includes(this.broken)) return new Response('', { status: 500 })
      return answer(this.at(sha, path.map(decodeURIComponent).join('/')))
    }
    const [, ...ends] = /\/compare\/(\w+)\.\.\.(\w+)\.patch$/.exec(u.pathname)!
    const [from, to] = ends.map((sha) => this.commits.findIndex((c) => c.sha === sha))
    if (from < 0) return answer(null)
    const list = this.commits.slice(from + 1, to + 1).filter((c) => !this.hidden.includes(c.sha))
    return answer(list.map((c, i) => mail(c, list.length > 1 ? ` ${i + 1}/${list.length}` : '')).join(''))
  }
  /** The same record the site would have built by following this repository from the start. */
  async record() {
    const chapters: Record<string, Official> = {}
    for (const b of BASELINES.filter(({ path }) => path in this.commits.at(-1)!.all)) {
      const { id, path } = b
      let o: Official | null = null
      for (const c of this.commits) {
        const reads: string[] = o?.now.reads ?? []
        if (!(path in c.files) && !reads.some((r) => r in c.files)) continue
        const version: Commit = { commit: c.sha, path, date: c.date, who: credit(c.title, c.author) }
        o = advance(o, version, (await gather(path, async (p) => this.at(c.sha, p), isAlone(b)))!)
      }
      chapters[id] = o!
    }
    return { at: '2030-01-05T00:00:00Z', head: this.head, chapters }
  }
}

/** Six lines of keys. No line comes twice in a chapter: `start` is different for each of its rooms. */
const filler = (seed: string, start: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const n = parseInt(hash(seed + i).slice(0, 6), 16)
    return `${start + i},${['R', 'L', 'R,U', 'R,J', 'L,X', 'R,K,G'][n % 6]}`
  })
const total = (text: string) => frames(split(text).map((l, i) => [l, '', i + 1])).length
export const timed = (parts: [string, string[]][], kind?: string) => tas(parts, total(tas(parts, 0)), kind)
export const at = (day: number) => `2030-01-0${day}T12:00:00Z`

export const ROOMS: Record<string, [string, string[]][]> = Object.fromEntries(
  CHAPTERS.map((id) => [id, ['r-01', 'r-02', 'r-03'].map((r, i) => [r, filler(id + r, 10 + i * 10)])]),
)
const time = (n: number) => `FileTime: ${clock(n)}(${n})\n`
/** Some of each other kind: they read 3A, the golden one from a folder of its own, and the whole run is put
 *  together from all of them. One does not say how long it takes, and one reads 2B. */
export const OTHERS: Record<string, string> = {
  '0 - Prologue.tas': timed([['p-01', filler('p', 10)]]),
  '1D.tas': timed([['d-01', filler('1d', 10)]]),
  '9NMG.tas': timed([['n-01', filler('nmg', 10)]]),
  '1SH1.tas': '#lvl_1\n  10,R\n',
  '3HC.tas': `Read,3A,lvl_r-01,lvl_r-03\n\n#lvl_h-01\n  40,R\n   1,R,J\n${time(300)}`,
  '202/2BG.tas': `#Start\n  60\n\nRead,../2B,lvl_r-01,lvl_r-03\n${time(150)}`,
  '202/3AG.tas': `#Start\n  60\n\nRead,../3A,lvl_r-02\n${time(200)}`,
  '0 - Any%.tas': `${time(900)}Read,Load\nRead,0 - Prologue,Start\nRead,Load,0,City\nRead,3HC,Start,lvl_h-01
Read,3A,lvl_r-03\nRead,5A,Start,Overworld\n  30\nRead,5A,lvl_z-01\nRead,202/3AG,Start,Return\n`,
}
/** 2B has three changes, 5A one inside a file it reads, and 6A one that the official version made too. */
export function world() {
  const repo = new Repo()
  const part: [string, string[]][] = [
    ['s-01', filler('s-01', 10)],
    ['s-02', filler('s-02', 20)],
  ]
  const shared = '#Start\n' + timed(part).replace(/\nChapterTime.*/, '') + '\n#End\n'
  const files = Object.fromEntries(CHAPTERS.map((id) => [id + '.tas', timed(ROOMS[id])]))
  const five = tas([['a-01', filler('5a', 30)]], 0).replace(/ChapterTime.*\n/, '')
  const all =
    five + 'Read,5S,Start,End\n' + tas([['z-01', filler('5z', 40)]], 0).replace(/ChapterTime.*\n/, '')
  const long = frames(flat(split(all), { '5S.tas': split(shared) })).length
  files['5S.tas'] = shared
  files['5A.tas'] = `${all}FileTime: ${clock(long)}(${long})\n`
  Object.assign(files, OTHERS)
  repo.commit('First version', files, at(1), 'Founder')
  const shorter = ROOMS['1A'].map(([r, l]): [string, string[]] => [
    r,
    r === 'r-02' ? ['9,R', ...l.slice(1)] : l,
  ])
  repo.commit(`-1f 1A.tas from Ada & Bo`, { '1A.tas': timed(shorter) }, at(2), 'Bot')
  return repo
}

const swap = (text: string, from: string, to: string[]) => {
  const lines = split(text)
  const i = lines.findIndex((l) => l.trim() === from)
  lines.splice(i, 1, ...to.map(pad))
  return lines.join('\n')
}
/** Puts new lines in and corrects the timing. */
export function change(text: string, edits: [from: string, to: string[]][], saved: number) {
  const out = edits.reduce((t, [from, to]) => swap(t, from, to), text)
  return out.replace(/(\w+Time): .*\((\d+)\)/, (_, kind, n) => `${kind}: ${clock(+n - saved)}(${+n - saved})`)
}

/** One frame of input is one row, the player walks right a pixel a frame, and rooms are 30 wide. */
export function route(chapter: string, text: string, reads: Reads, kind: string) {
  const lines = flat(split(text), reads, chapter + '.tas')
  const input = frames(lines)
  const n = input.length
  const home = new Map(rooms(lines).flatMap((r) => r.at.map((i) => [i, r.id] as const)))
  const visits: [string, number, number][] = []
  input.forEach((line, row) => {
    const id = home.get(line)!
    if (visits.at(-1)?.[0] === id) visits.at(-1)![2] = row
    else visits.push([id, row, row])
  })
  const row = (c: string) => c.repeat(n)
  const zero = Array(n).fill(0)
  return {
    格式: 'celeste-route/2',
    章: chapter,
    sha256: hash(text),
    n,
    总计时: n,
    计时种类: kind,
    没放的: 0,
    tas展开后行数: n,
    段: [{ 行: [0, n - 1] }],
    // The game has one name for a room, however often it is played.
    房间: visits.map(([id, ...rows]): (typeof visits)[number] => [id.replace(/ \(\d+\)$/, ''), ...rows]),
    行号: [[0, 0]],
    插入: [],
    事件: visits.slice(1).map(([id, from]) => [from - 3, 'room', id.replace(/ \(\d+\)$/, '')]),
    t: row('1'),
    px: zero.map((_, i) => (i ? 1 : 100)),
    py: zero.map((_, i) => (i ? 0 : 50)),
    sx: zero,
    sy: zero,
    vx: zero.map(() => 60),
    vy: zero,
    st: [[0, 'Normal']],
    d: row('1'),
    g: row('1'),
    f: row('1'),
    boxes: [[8, 11, -4, -11, 8, 9, -4, -11]],
    bx: [[0, 0]],
    pn: {
      ...Object.fromEntries([...'jcdmrlzaw'].map((k) => [k, row('0')])),
      ...Object.fromEntries(['wl', 'wr', 'cd', 'aj', 'nc'].map((k) => [k, row('0')])),
      ...Object.fromEntries(['mv', 'rv', 'lb', 'wd', 's', 'mf'].map((k) => [k, [[0, 0]]])),
      jk: [[5, '地面跳']],
    },
    mv: {},
  }
}
const map = (name: string) => ({
  name,
  x: 96,
  y: 0,
  w: 160,
  h: 64,
  solids: Array(8).fill('#..................#'),
  ents: [
    { t: 'Spikes', id: 1, x: 120, y: 56, k: '伤害', d: 'Up', b: [['方', 8, 3, 0, -3]] },
    { t: 'EventTrigger', id: 2, x: 0, y: 0, k: '触发', b: [['方', 8, 8, 0, 0]] },
    { t: 'musicFadeTrigger', id: 3, x: 0, y: 0, k: '触发', b: [['方', 8, 8, 0, 0]] },
  ],
})

/** Puts the route of a file where the exports lie, and says what a list of them says about it. */
export function drawn(dir: string, chapter: string, text: string, reads: Reads, more: object) {
  const kind = /FileTime/.test(text) ? '文件计时' : '章节计时'
  const track = route(chapter, text, reads, kind)
  const at = `tracks/${chapter}_${track.sha256.slice(0, 12)}.json`
  writeFileSync(join(dir, 'routes', at), JSON.stringify(track))
  const { 章, sha256, 总计时, 计时种类 } = track
  return { 章, sha256, 总计时, 计时种类, 路线: at, ...more }
}

/** A file of another kind with one frame less in one of its rooms, and what the folder says about it. */
export function ownChange(dir: string, repo: Repo, id: string, room: string, more: object = {}) {
  const { path } = baseline(id)!
  const was = repo.at(repo.head, path)!
  const line = split(was)[2].trim()
  const [n, keys] = line.split(/,(.*)/)
  const lines = ['1,D', `${+n - 2},${keys}`]
  const text = change(was, [[line, lines]], 1)
  const clockOf = (s: string) => {
    const [, kind, time, frames] = /(\w+)Time: ([\d:.]+)\((\d+)\)/.exec(s)!
    return { 种类: kind === 'File' ? '文件计时' : '章节计时', 时间: time, 帧: +frames }
  }
  const [文件名, 文件] = [basename(path), '别的种类/' + basename(path)]
  mkdirSync(join(dir, '别的种类'), { recursive: true })
  writeFileSync(join(dir, 文件), text)
  const row = {
    稿: id,
    官方: { 计时: clockOf(was), 'SHA-256': hash(was) },
    我们: { 计时: clockOf(text), 文件名, 文件, 'SHA-256': hash(text), 比官方快几帧: 1 },
    改动: [{ 房间: room, 帧: 1, 谁找到的: '乙', 说明: '早 1 帧起跳。后面照搬。', 状态: '在用', 也用在: [] }],
    核对: { 实机: '通过 2030-01-04' },
    ...more,
  }
  return { was, text, line, lines, row }
}

/** What the folder says about one chapter of ours. */
export type Mine = {
  chapter: string
  text: string
  changes: {
    room: string
    frames: number
    single?: string
    text?: string
    state?: string
    by?: string
    /** Its address on the site, when a visitor sent it in. */
    sent?: string
    /** Which one it is, where that was several changes, and the file of ours that `text` was made from. */
    nth?: number
    under?: string
    /** Of one that saves nothing in the end: how many frames it is earlier in each room, and what is said about that. */
    each?: [room: string, frames: number, zh?: string, en?: string][]
  }[]
}
/** Writes the folder the way the maintainers of the list do. */
export async function folder(dir: string, repo: Repo, mine: Mine[], words: string[], tracks: string[] = []) {
  mkdirSync(join(dir, 'single'), { recursive: true })
  for (const d of ['rooms', 'tracks']) mkdirSync(join(dir, 'routes', d), { recursive: true })
  const put = (name: string, text: string) => writeFileSync(join(dir, name), text)
  const index: object[] = []
  const add = (...of: [chapter: string, text: string, reads: Reads, more: object]) =>
    index.push(drawn(dir, ...of))
  const clockOf = (text: string) => {
    const m = /(FileTime|ChapterTime): ([\d:.]+)\((\d+)\)/.exec(text)
    return m && { 种类: m[1] === 'FileTime' ? '文件计时' : '章节计时', 时间: m[2], 帧: +m[3] }
  }
  let sum = 0
  const list = []
  for (const id of [...CHAPTERS, '5S']) {
    const official = repo.at(repo.head, id + '.tas')!
    const ours = mine.find((m) => m.chapter === id)
    const text = ours?.text ?? official
    const saved = (clockOf(official)?.帧 ?? 0) - (clockOf(text)?.帧 ?? 0)
    sum += saved
    put(id + '.tas', text)
    for (const c of ours?.changes ?? []) if (c.single) put(c.single, c.text!)
    list.push({
      章: id,
      上游: { 计时: clockOf(official), 'SHA-256': hash(official) },
      我们: { 计时: clockOf(text), 文件名: id + '.tas', 'SHA-256': hash(text), 比上游快几帧: saved },
      改动: (ours?.changes ?? []).map((c) => ({
        房间: c.room,
        帧: c.frames,
        谁找到的: c.by ?? '甲会话',
        单处文件: c.single ?? '',
        状态: c.state ?? '在用',
        编号: c.sent,
        第几条: c.nth,
        照收录版: c.under && { 帧: clockOf(c.under)!.帧, sha256: hash(c.under) },
        分帧: c.each?.map(([房间, 帧, 说, 英]) => ({ 房间, 帧, 说, 英 })),
      })),
      核对: { 实机: '通过 2030-01-04' },
      附属文件: id === '5A' ? ['5S.tas'] : [],
    })
    if (id === '5S') continue
    put(
      `routes/rooms/${id}.json`,
      JSON.stringify({ 格式: 'celeste-rooms/2', rooms: ['r-01', 'r-02', 'r-03', 'd-01'].map(map) }),
    )
    if (!tracks.includes(id)) continue
    const { reads } = await repo.textAt(repo.head, id + '.tas')
    add(id, official, reads, { 版本: '官方现行版', 提交: repo.log(id + '.tas')[0].sha.slice(0, 7) })
    if (ours) add(id, text, reads, { 版本: '我们的' })
  }
  put('routes/index.json', JSON.stringify(index))
  put('fastest.json', JSON.stringify({ 合计快几帧: sum, 章: list }))
  put(`试验_${words.length}处_各章优化说明汇总.txt`, words.join('\n'))
}
export const EXTRA: Extra = {
  uploader: 'Player A with Model X',
  who: [
    ['甲会话', 'Player A with Model X'],
    ['乙', 'Player B'],
  ],
  texts: {},
  notes: {},
  unclear: {},
  leads: [],
  kept: [],
}
