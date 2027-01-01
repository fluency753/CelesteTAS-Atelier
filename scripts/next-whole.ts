// Files of other kinds, played in the real game from start to finish with our chapters in them. Whoever plays
// them leaves whole.json and the files, and says there which of our changes were in each. Where nothing is said,
// that is seen by looking at the rooms.
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { BASELINES, baseline } from '../next/baselines.js'
import { flat, rooms, type Room, readRoom } from '../next/core.js'
import type { Block, Entry, Other, Share } from '../server/next-data.js'
import { gather } from '../server/next-official.js'
import { sentAs } from '../server/next-split.js'
import { Refused } from './next-build.js'

export type Whole = {
  /** When the last one was played, in UTC. */
  放完: string
  /** Two folders: the official files, and those that were played, with our chapters among them. In both of them
   *  everything lies side by side, also what has a folder of its own in the official repository. */
  官方稿: string
  我们的稿: string
  /** The commit of the official repository that both were made from. Without it there is nothing to download. */
  官方提交?: string
  /** Frames, as the game says, also for the official one: what its file says can be out of date. A file that was not played, or not to its end, is not here. */
  稿子: {
    稿: string
    官方: number
    我们: number
    用上?: Place[]
    没用上?: Place[]
    /** Where the frames come from, measured room by room. */
    明细?: Part[]
  }[]
}
/** `处`: null where it is nothing of ours, and then `说` tells what it is, in English in `英`. `经由`: for a whole
 *  run, the files it plays that have it. `帧` is how many it saves in this file, which can be none. */
type Part = { 处: string | null; 房间: string; 帧: number; 说?: string; 英?: string; 经由?: string[] }
/** One of our changes, called after its file. */
type Place = {
  处: string
  为什么?: string
  /** Of one that was not used: every room of it that this file plays is played in some newer way of ours. */
  换掉了?: boolean
}
/** Of all the reasons why one was not used, this is the one that somebody can do something about: it was tried,
 *  and what comes after it does not work. In the others the file does not play that room, or in a way of its own, or
 *  it would be slower by its own clock. Nothing waits there, also when the official file has the same keys. */
const STUCK = '接不上'
/** A room, and the files that its lines are from. */
type Played = Room & { files: string[] }
/** The rooms of a file by their label. One that is played twice is there twice. */
type Book = Map<string, Played[]>
const label = (room: string) => room.split('#')[0]
/** How often these lines come one after the other in any of the rooms. */
function count(list: Room[], lines: string[]) {
  const want = lines.map((l) => l.trim())
  return list.flatMap((r) => r.raw.filter((_, i) => want.every((l, k) => r.raw[i + k] === l))).length
}

/** Every file in a folder, opened with all that it reads. */
function shelf(folder: string) {
  if (!existsSync(folder)) throw Error(`没有 ${folder} 这个文件夹`)
  const text = async (path: string) => {
    const file = resolve(folder, basename(path))
    return existsSync(file) ? readFileSync(file, 'utf8') : null
  }
  const known = new Map<string, Promise<Book>>()
  const read = async (name: string) => {
    const all = await gather(name, text)
    const lines = all ? flat(all.lines, all.reads, name) : []
    const book: Book = new Map()
    for (const r of rooms(lines)) {
      const files = [...new Set(r.at.map((i) => basename(lines[i][1])))]
      book.set(label(r.id), [...(book.get(label(r.id)) ?? []), { ...r, files }])
    }
    return book
  }
  return (name: string) => {
    const found = known.get(name) ?? read(name)
    known.set(name, found)
    return found
  }
}

/** The parts of a file, one for each entry. They have to add up to what it saves, or its page would say one thing at the
 *  top and another one below: then nothing is written at all. */
function shares(
  { 稿, 官方, 我们, 明细 }: Whole['稿子'][number],
  called: (place: string) => string | undefined,
): Share[] | undefined {
  if (!明细) return undefined
  const no = (what: string) => new Refused(`whole.json 的 ${稿}：${what}`)
  const sum = 明细.reduce((n, x) => n + x.帧, 0)
  if (sum !== 官方 - 我们) throw no(`明细加起来是 ${sum} 帧，整份快 ${官方 - 我们} 帧，对不上`)
  const out: Share[] = []
  for (const { 处, 房间, 帧, 说, 英, 经由 } of 明细) {
    if (!处 && !说) throw no(`明细里 ${房间} 没写是哪一处，也没写原因`)
    const id = 处 ? called(处) : undefined
    const through = (经由 ?? []).filter((x) => baseline(x))
    const same = id && out.find((x) => x.id === id)
    if (same) {
      same.frames += 帧
      const all = [...new Set([...(same.through ?? []), ...through])]
      if (all.length) same.through = all
      continue
    }
    out.push({
      ...(id && { id }),
      ...{ rooms: 房间.split('、').map(readRoom), frames: 帧 },
      ...(!处 && { say: 说, ...(英 && { say_en: 英 }) }),
      ...(through.length > 0 && { through }),
    })
  }
  return out
}

/** `called`: which entry a place in whole.json is. Those that nobody knows go to `lost`. `came`: when a visitor sent
 *  something in, in UTC. What came later than the last run was in none of them, also when one of its rooms was played
 *  that way before: whoever goes on with ours can put a room back. */
export async function wholeRuns(
  file: string,
  entries: Entry[],
  called: (place: string) => string | undefined = () => undefined,
  lost: (place: string) => void = () => {},
  came: (id: string) => string | undefined = () => undefined,
): Promise<Other[]> {
  const list = JSON.parse(readFileSync(file, 'utf8')) as Whole
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(list.放完))
    throw Error('“放完”要写成 2030-01-04T12:00:00Z 这样')
  const names = new Set(BASELINES.map((b) => basename(b.path)))
  for (const { 稿 } of list.稿子) if (!names.has(稿)) throw Error(`官方仓库里没有 ${稿}`)
  const [official, played] = [list.官方稿, list.我们的稿].map((f) => shelf(resolve(dirname(file), f)))
  const done = entries.filter((e) => e.status !== 'lead' && e.blocks?.length)
  const out: Other[] = []
  for (const b of BASELINES.filter((b) => b.kind !== 'side')) {
    const name = basename(b.path)
    const [before, after] = await Promise.all([official(name), played(name)])
    const row = list.稿子.find((x) => x.稿 === name)
    /** What is said about an entry. */
    const said = new Map<string, 'with' | 'not' | 'gone' | undefined>()
    const about = (places: Place[] = [], as: (x: Place) => 'with' | 'not' | 'gone' | undefined) => {
      for (const x of places) {
        const id = called(x.处)
        if (id) said.set(id, as(x))
        else lost(x.处)
      }
    }
    // What saves something is in there. One that was replaced since has its frames still, and is not: that is said below.
    about(row?.明细?.flatMap(({ 处 }) => (处 ? [{ 处 }] : [])), () => 'with') // prettier-ignore
    about(row?.没用上, (x) =>
      !x.换掉了 && x.为什么?.includes(STUCK) ? 'not' : x.换掉了 || x.为什么 ? 'gone' : undefined,
    )
    about(row?.用上, () => 'with')
    const found = { with: [] as string[], not: [] as string[], gone: [] as string[] }
    for (const e of done) {
      if (said.has(e.id)) {
        const as = said.get(e.id)
        if (as) found[as].push(e.id)
        continue
      }
      if ((came(sentAs(e)) ?? '') > list.放完) continue
      const home = basename(baseline(e.chapter)!.path)
      const [was, own] = await Promise.all([official(home), played(home)])
      const spots = [...new Set(e.blocks!.map((k) => k.room))].map((room) => {
        const at = (book: Book) => book.get(label(room)) ?? []
        const blocks = e.blocks!.filter((k) => k.room === room)
        /** Whether what it changes is different there from what it is here. */
        const changed = (here: Room[], there: Room[], { old, new: own }: Block) =>
          old.length ? count(there, old) < count(here, old) : count(there, own) > count(here, own)
        const [old, ours] = [was, own].map((c) => at(c).filter((r) => r.id === room))
        // Only back at the official keys: every run that plays the official room has that.
        const now = e.after?.find(([r]) => r === room)?.[1]
        if (e.on && e.before?.some(([r, h]) => r === room && h === now)) return 'newer'
        // Our own file of the chapter did not have it then, or had only others in the same room.
        // Lines that were changed in our file are not in the official one. Then the keys of the room tell.
        const took = () => e.on && e.after?.some(([r, h]) => r === room && h === ours[0]?.h)
        if (!blocks.some((k) => changed(old, ours, k)) && !took()) return 'newer'
        // The official run can have played the room that way before us, from another file. That is nothing of ours.
        const often = (book: Book) => at(book).filter((r) => r.h === ours[0]?.h).length
        if (often(after) > often(before)) return 'in'
        if (at(after).some((r) => r.h === old[0]?.h))
          // A copy of the room in some other file is not touched by ours. Nobody has tried it there.
          return at(before).some((r) => r.h === old[0].h && basename(r.file) === home) ? 'left out' : 'copy'
        // It plays only a part of the room, or a room of another chapter that is called the same.
        const there = blocks.some((k) => {
          const parts = at(before).filter((r) => r.files.includes(basename(k.file)))
          return count(parts, k.old) > 0 && changed(at(before), at(after), k)
        })
        return there ? 'in' : 'other'
      })
      if (spots.includes('left out')) found.not.push(e.id)
      else if (spots.includes('in')) found.with.push(e.id)
    }
    const run = row && row.我们 > 0 && row.我们 < row.官方 && row
    const parts = run && shares(run, called)
    // Also those of which there is nothing to say: something may have been said before.
    out.push({
      id: b.id,
      ...(run && { run: { frames: run.我们, at: list.放完, official: run.官方 } }),
      ...{ with: run ? found.with : [], not: found.not },
      ...(found.gone.length > 0 && { gone: found.gone }),
      ...(parts && { shares: parts }),
    })
  }
  return out
}
