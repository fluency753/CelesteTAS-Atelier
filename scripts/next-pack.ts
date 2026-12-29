// What was played of a whole run, or of a collectibles or golden one, as a .zip that is put over the official
// repository: only the files that are not the official ones. The same files give the same .zip, byte for byte.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { BASELINES, type Baseline, type Category } from '../next/baselines.js'
import { clock, split } from '../next/core.js'
import type { Other, Pack } from '../server/next-data.js'
import { REPOSITORY, readsOf } from '../server/next-official.js'
import type { Whole } from './next-whole.js'

const KINDS: Category[] = ['full', 'nmg', 'collect', 'golden']
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')

type Item = { path: string; body: Buffer }
/** A .zip with these files in this order, all of them from the first day that a .zip can say. */
export function zip(items: Item[]) {
  const DAY = 0x21
  const UTF8 = 0x800
  const [files, index]: Buffer[][] = [[], []]
  let at = 0
  for (const { path, body } of items) {
    const name = Buffer.from(path)
    const data = deflateRawSync(body, { level: 9 })
    const about = Buffer.alloc(26)
    about.writeUInt16LE(20, 0)
    about.writeUInt16LE(UTF8, 2)
    about.writeUInt16LE(8, 4)
    about.writeUInt16LE(DAY, 8)
    about.writeUInt32LE(crc32(body), 10)
    about.writeUInt32LE(data.length, 14)
    about.writeUInt32LE(body.length, 18)
    about.writeUInt16LE(name.length, 22)
    // What follows the length of the name in the index: a comment, a disk, and rights. There are none.
    const rest = Buffer.alloc(14)
    rest.writeUInt32LE(at, 10)
    const file = [Buffer.from('PK\x03\x04'), about, name, data]
    files.push(...file)
    index.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), about, rest, name)
    at += file.reduce((n, b) => n + b.length, 0)
  }
  const list = Buffer.concat(index)
  const end = Buffer.alloc(18)
  end.writeUInt16LE(items.length, 4)
  end.writeUInt16LE(items.length, 6)
  end.writeUInt32LE(list.length, 8)
  end.writeUInt32LE(at, 12)
  return Buffer.concat([...files, list, Buffer.from('PK\x05\x06'), end])
}

const PATHS = new Map(BASELINES.map((b) => [basename(b.path).toLowerCase(), b.path]))
/** Where a file lies in the official repository. In the two folders everything lies side by side. */
export const inPlace = (name: string) => PATHS.get(name.toLowerCase()) ?? name
/** The text of a file as it has to be where it lies in the repository: there the golden files have a folder of
 *  their own, and what they read is one folder up. Also in lines that somebody took out with a #. */
export function moved(text: string, path: string, known: (name: string) => string | undefined) {
  const folder = dirname(path)
  return text.replace(/^([ \t]*#?[ \t]*Read[ \t]*,[ \t]*)([^,\r\n]*[^,\s])/gim, (line, read, asked) => {
    const name = known(basename(asked) + '.tas')
    if (!name) return line
    const its = dirname(inPlace(name))
    return read + (its === folder ? '' : folder === '.' ? its + '/' : '../') + basename(asked)
  })
}

/** The .tas files of a folder, however their names are written where they are asked for. */
function shelf(folder: string) {
  if (!existsSync(folder)) throw Error(`没有 ${folder} 这个文件夹`)
  const names = new Map(
    readdirSync(folder)
      .filter((name) => /\.tas$/i.test(name))
      .map((name) => [name.toLowerCase(), name]),
  )
  const known = (name: string) => names.get(basename(name).toLowerCase())
  const read = (name: string) => readFileSync(resolve(folder, name), 'utf8')
  return { known, read }
}
type Shelf = ReturnType<typeof shelf>
/** Every file of ours that this one plays, itself among them, and that is not the official one. */
function changed(name: string, ours: Shelf, official: Shelf): Item[] {
  const names = new Set<string>()
  const open = (asked: string) => {
    const name = ours.known(asked)
    if (!name || names.has(name)) return
    names.add(name)
    for (const file of readsOf(split(ours.read(name)))) open(file)
  }
  open(name)
  return [...names].flatMap((name) => {
    const path = inPlace(name)
    const text = moved(ours.read(name), path, ours.known)
    const was = official.known(name)
    const same =
      was && split(moved(official.read(was), path, official.known)).join('\n') === split(text).join('\n')
    return same ? [] : [{ path, body: Buffer.from(text) }]
  })
}

/** What a .zip says about itself, in Chinese and then in English. Without a day it is the same whenever these files
 *  were played. */
function about(b: Baseline, run: Run, commit: string, items: Item[], added: string[], day = '') {
  const { frames, official } = run
  const github = `https://github.com/${REPOSITORY}`
  const itself = items.some((x) => x.path === b.path)
  // The whole runs have this line themselves. It was put in when the others were played.
  const menu = b.kind !== 'full'
  const called = (name: string) => (name === b.short ? '' : name)
  const zh = (n: number) => `${n} 帧（${clock(n)}）`
  const en = (n: number) => `${n} ${n === 1 ? 'frame' : 'frames'}`
  const chinese = [
    `${b.short}${called(b.name) && `，${b.name}`}    来自 CelesteTAS Atelier`,
    '',
    `官方：${zh(official)}`,
    `我们：${zh(frames)}，快 ${official - frames} 帧`,
    `${day}（UTC）在真实游戏里从头放到尾过，计时照游戏报的写。`,
    '',
    '有 AI 参与，按社区约定请不要提交到人类 TAS 仓库。',
    '',
    '怎么用',
    `1. 下载官方仓库 ${commit.slice(0, 7)} 这一次提交的整个仓库，解开：`,
    `   ${github}/archive/${commit}.zip`,
    '   别的提交里官方可能又改过，盖上去不一定放得到底。',
    `2. 把这里的 ${items.length} 份 .tas 照原来的文件夹盖上去。`,
    `3. 打开 ${b.path}，从头放。`,
    ...(itself ? [] : ['   这一份没改过，不在这里，用官方仓库里的；里面写的计时也还是官方的。']),
    ...(menu
      ? [
          '   单独放的时候，暂停菜单里不能有“模组选项”，不然有几份会停在末尾，按不到“保存并退出”。',
          '   我们放的时候在文件开头加了一行 Set,Everest.ShowModOptionsInGame,False，你也加上。',
        ]
      : []),
    '',
    '这里只有和官方不一样的，没改过的不在里面。官方那次提交：',
    `${github}/tree/${commit}`,
    ...(added.length ? [`官方仓库里没有、我们另加的：${added.join('、')}`] : []),
  ]
  const english = [
    `${b.short}${called(b.name_en) && `, ${b.name_en}`}    from CelesteTAS Atelier`,
    '',
    `Official: ${en(official)} (${clock(official)})`,
    `Ours: ${en(frames)} (${clock(frames)}), ${en(official - frames)} faster`,
    `Played from start to end in the real game on ${day} (UTC). The time is the one the game reported.`,
    '',
    'AI took part in the changes here. The community asks you not to submit them to the human TAS repository.',
    '',
    'How to use it',
    `1. Download the whole official repository as of commit ${commit.slice(0, 7)} and unpack it:`,
    `   ${github}/archive/${commit}.zip`,
    '   In other commits the official files can have changed, and then these may not play to the end.',
    `2. Copy the ${items.length} .tas ${items.length === 1 ? 'file' : 'files'} from here over it, each into the same folder.`,
    `3. Open ${b.path} and play it from the start.`,
    ...(itself
      ? []
      : [
          '   It has not changed and is not in here: use the one of the official repository. The time written in it is',
          '   still the official one.',
        ]),
    ...(menu
      ? [
          '   When it is played on its own, the pause menu must not have "Mod Options". With it some of these files stop',
          '   at the end, because they miss "Save and Quit". We added this line at the top of the file, and so should you:',
          '   Set,Everest.ShowModOptionsInGame,False',
        ]
      : []),
    '',
    'Only the files that differ from the official ones are in here. That official commit:',
    `${github}/tree/${commit}`,
    ...(added.length ? [`Not in the official repository, added by us: ${added.join(', ')}`] : []),
  ]
  return [
    ...[...chinese, '', '-'.repeat(60), '', ...english, '', 'SHA-256'],
    ...items.map((x) => `${sha256(x.body)}  ${x.path}`),
    '',
  ].join('\r\n')
}

type Run = { frames: number; official: number }
export type Packed = Pack & { id: string; body: Buffer }
/** `runs`: which of them are faster in the real game, `kept`: what the site has. When only the day is another one,
 *  the .zip that is there stays as it is. `now`: what there is of each, `made`: those that are new. */
export function packs(file: string, runs: Other[], kept: (id: string) => Pack | undefined) {
  const list = JSON.parse(readFileSync(file, 'utf8')) as Whole
  const commit = list.官方提交
  const [now, made] = [new Map<string, Pack>(), [] as Packed[]]
  if (!commit) return { now, made }
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('“官方提交”要写完整的 40 位')
  const [theirs, ours] = [list.官方稿, list.我们的稿].map((f) => shelf(resolve(dirname(file), f)))
  for (const b of BASELINES.filter((b) => KINDS.includes(b.kind))) {
    const run = runs.find((o) => o.id === b.id)?.run
    if (!run) continue
    const items = changed(basename(b.path), ours, theirs).sort((x, y) => (x.path < y.path ? -1 : 1))
    if (!items.length) throw Error(`${b.path} 快了，“我们的稿”里却没有哪一份和官方不一样`)
    const added = items.map((x) => x.path).filter((path) => !theirs.known(path))
    const say = (day?: string) =>
      Buffer.from(about(b, { frames: run.frames, official: run.official! }, commit, items, added, day))
    // The checksums of the files are in there too.
    const of = sha256(say()).slice(0, 12)
    const was = kept(b.id)
    if (was?.made === of) {
      now.set(b.id, was)
      continue
    }
    const body = zip([{ path: '说明.txt', body: say(run.at.slice(0, 10)) }, ...items])
    const name = `${b.short.replace('%', ' percent')} ${run.frames}.zip`
    const pack: Pack = { sha: sha256(body), name, bytes: body.length, files: items.length, commit, made: of }
    now.set(b.id, pack)
    made.push({ ...pack, id: b.id, body })
  }
  return { now, made }
}
