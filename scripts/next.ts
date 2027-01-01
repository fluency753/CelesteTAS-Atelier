// Puts the verified files into the new site's tables, or builds the history of the official repository.
//
//   npm run next -- sync <folder>            has the site look at the official repository, lists what would
//                                            change, writes nothing of it
//   npm run next -- sync <folder> --write    writes it
//   npm run --silent next -- english <folder> lists what the site says that has no English yet, to be filled in and
//                                            put into 英文.json in that folder
//   npm run next -- history <clone>          reads a clone of the official repository, needed once
//   npm run next -- account <ref> <region>   makes this computer an account on the public site's database
//                                            (--new: with a new password)
//   npm run next -- backup                   copies the public site's tables here and tries the copy
//                                            (--tokens: with those who are signed in, to move the site)
//   npm run next -- restore <backup>         makes the new tables what they were in that backup
//                                            (--desk: what visitors sent in instead, only on this computer)
//   npm run next -- restore <backup> --empty-db
//                                            makes a new database out of all of it: DATABASE_URL says which
//   npm run next -- desk                     says how the main switch is set and how much was sent in
//   npm run next -- desk off|paused|open     sets it
//   npm run next -- waiting <empty folder>   copies the files that still have to run in the real game there
//   npm run next -- played <id>...           notes down that they ran from start to finish
//   npm run next -- count <id> <rooms> <frames> <into> <on>   what a file saves in ours, as the simulator had it
//   npm run next -- move <id> <chapter> <file> <sha>   has a file about collecting that waits count for the
//                                            chapter that plays the same rooms. `sha`: of what was sent in
//   npm run next -- failed <id> "<reason>"   takes one that did not off the list, back to who sent it
//   npm run next -- relist <id>              puts one back that failed took off by mistake
//   npm run next -- people                   says whose the names in our own credits are, and who the keepers are
//   npm run next -- people sign <name> <public name of the account>   (also: unsign, keep, unkeep)
//   npm run next -- proxy                    says how it is with the account that sends in what others found, for them
//   npm run next -- proxy make <name>        makes it. Nobody can sign in to it
//   npm run next -- proxy token              makes a new token for it, which goes into proxy_token.txt in the --extra
//                                            folder (for --online, otherwise proxy_token_local.txt) and is not shown.
//                                            The ones before end. `off` only ends them
//   npm run next -- tables                   makes the tables in the public database that came after the move
//   npm run next -- vault account            makes the account that only makes backups, and puts the address with
//                                            its password on the clipboard
//   npm run next -- vault take|put           gets the newest backup from the private repository, puts one there
//   npm run next -- judge                    plays the files that wait on the simulator of this computer, and
//                                            lets in those that do what they say
//
// sync, restore and those after it go to the database on this computer unless --online is given, and
// change it only with --write.
// --extra <folder> is where extra.json and official.json are (.local/next by default), and whole.json when
// it is not in the folder that sync is given. The leads are in leads.json in that folder, or else in extra.json.
// --sha <sha> for played (one id), failed and count (including count <id> 0) checks that the file is still
// the one exported by waiting. Give at least the first 12 digits of its SHA-256.
// --remove also deletes what is no longer in the list.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { Pool } from 'pg'
import { readRoom } from '../next/core.js'
import type { Mode } from '../next/desk.js'
import { pool } from '../server/store.js'
import { gather, officialFile, type Text } from '../server/next-official.js'
import { Away, Refused, build, type Extra } from './next-build.js'
import { inWords } from './next-copy.js'
import {
  MODES,
  NOT_YET,
  count,
  desk,
  failed,
  move,
  played,
  relist,
  turn,
  useless,
  waiting,
} from './next-desk.js'
import { history } from './next-history.js'
import {
  READER,
  SINCE,
  account,
  addTables,
  asOwner,
  byUrl,
  fill,
  keep,
  online,
  ownerUrl,
  putBack,
  trusted,
} from './next-online.js'
import { judge, kept } from './next-judge.js'
import { HOW, people } from './next-people.js'
import { PROXY, proxy } from './next-proxy.js'
import { FILE, lacking, readEnglish, spoken, toFill } from './next-english.js'
import { lackShort } from './next-short.js'
import { put, reader, take } from './next-vault.js'
import {
  describe,
  fileOf,
  theirsOf,
  keepLeads,
  load,
  look,
  missing,
  plan,
  started,
  steady,
  total,
  translate,
  write,
  type Seeds,
} from './next-sync.js'
import { PORT, local } from './local.js'

const args = process.argv.slice(2)
const flag = (name: string) => args.includes('--' + name)
const option = (name: string) => (flag(name) ? args[args.indexOf('--' + name) + 1] : undefined)
const [command, ...given] = args.filter(
  (a, i) => !a.startsWith('--') && args[i - 1] !== '--extra' && args[i - 1] !== '--sha',
)
const [folder, second] = given
const extraAt = resolve(option('extra') ?? '.local/next')
const say = (s: string) => console.log(s)

/** After a crash the database says for a while that it is starting up. Starting it again here would end
 *  with stopping it, also for the site that is waiting for it. */
async function answers(db: Pool) {
  for (let n = 0; n < 90; n++) {
    try {
      await db.query('select 1')
      return true
    } catch (e) {
      if ((e as { code?: string }).code !== '57P03') return false
    }
    await new Promise((done) => setTimeout(done, 1000))
  }
  return false
}
/** Puts the text on the clipboard of Windows, and looks whether it got there. */
function copied(text: string) {
  if (process.platform !== 'win32') return false
  spawnSync('clip', { input: text })
  const read = spawnSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' })
  const plain = (s: string) => s.replace(/\r/g, '').trim()
  return plain(read.stdout ?? '') === plain(text)
}
async function database() {
  if (flag('online')) {
    const { db, where, took } = await online(extraAt)
    return { db, where, took, close: () => db.end() }
  }
  // Use the database `npm run dev` is running, or start it when the site is not running.
  const secret = '.local/postgres.local'
  if (existsSync(secret)) {
    const db = pool(`postgres://postgres:${readFileSync(secret, 'utf8')}@127.0.0.1:${PORT}/postgres`)
    if (await answers(db)) return { db, where: '这台电脑上的库', close: () => db.end() }
    await db.end()
  }
  const env = await local(PORT, true)
  return { db: env.db.pool, where: '这台电脑上的库', close: () => env.stop() }
}

/** Says which database it is, and then what came of the work. */
async function on(work: (db: Pool) => Promise<string[]>) {
  const { db, where, close } = await database()
  try {
    say(`库：${where}`)
    for (const line of await work(db)) say(line)
  } finally {
    await close()
  }
}

/** Official files by commit, from GitHub, kept on disk because a commit never changes. */
function texts() {
  const cache = join(extraAt, 'official')
  const waiting = new Map<string, Promise<Text>>()
  return (commit: string, path: string) => {
    const key = commit + '/' + path
    if (!waiting.has(key))
      waiting.set(
        key,
        gather(path, async (p) => {
          const at = join(cache, commit, ...p.split('/'))
          if (existsSync(at)) return readFileSync(at, 'utf8')
          const text = await officialFile(fetch, commit, p)
          if (text !== null) {
            mkdirSync(dirname(at), { recursive: true })
            writeFileSync(at, text)
          }
          return text
        }).then((text) => {
          if (!text) throw new Refused(`GitHub 上没有 ${path}（提交 ${commit.slice(0, 7)}）`)
          return text
        }),
      )
    return waiting.get(key)!
  }
}

async function sync() {
  if (!folder) throw new Refused('要写明清单在哪个文件夹')
  const extra = JSON.parse(readFileSync(join(extraAt, 'extra.json'), 'utf8')) as Extra
  extra.kept = extra.kept.map((k) => ({ ...k, file: join(extraAt, k.file) }))
  extra.whole = [folder, extraAt].map((at) => resolve(at, 'whole.json')).find((file) => existsSync(file))
  const leads = resolve(folder, 'leads.json')
  if (existsSync(leads)) extra.leadsIn = leads
  const seeds = JSON.parse(readFileSync(join(extraAt, 'official.json'), 'utf8')) as Seeds
  const { db, where, took, close } = await database()
  try {
    say(`库：${where}`)
    const old = await started(db)
    if (old) say(await look(db, true))
    const once = async () => {
      const have = await load(db, flag('online') ? join(extraAt, 'seen') : undefined)
      const official = { ...seeds.chapters, ...Object.fromEntries(have.official) }
      const known = {
        entries: [...have.entries.values()],
        tracks: have.tracks,
        sent: have.sent,
        came: have.came,
        chapters: have.chapters,
        file: fileOf(db),
        theirs: theirsOf(db),
      }
      let last = 0
      const rows = await build(resolve(folder), extra, official, known, texts(), (s) => {
        if (Date.now() - last < 5000) return
        last = Date.now()
        say('  正在切' + s)
      })
      for (const line of rows.notes) say(line)
      const p = plan(rows, have, missing(have, seeds))
      const remove = flag('remove')
      const list = readEnglish(resolve(folder, FILE))
      const all = translate(p, rows, have, list, remove)
      if (typeof list === 'string') say(`${list}，网站上的英文先不动`)
      if (!have.words) say('库里还没有放英文的表，先不写。线上的用 tables --online 加')
      for (const line of describe(p, rows, have, remove)) say(line)
      keepLeads(p, have, extra.leadsIn ? 'leads.json' : '清单文件夹里没有 leads.json，extra.json')
      const left = p.entries.gone.length + p.files.gone.length + p.tracks.gone.length + p.maps.gone.length
      if (left && !remove) say('清单里没有了的先留着。要一起删，加上 --remove')
      if (!total(p, remove)) say('和库里一样，不用写。')
      else if (!flag('write')) say(NOT_YET)
      else {
        await write(db, p, rows, have, seeds, remove)
        say('写好了。')
      }
      for (const line of lacking(all, rows.english ?? have.words ?? new Map())) say(line)
      for (const line of lackShort(rows.entries, rows.uploader)) say(line)
    }
    await steady(once, say)
    // What official.json brought into a new database can be some days old.
    if (flag('write') && !old) say(await look(db))
  } finally {
    await close()
    if (took) say(`库：一共取了 ${inWords(took())}`)
  }
}

/** Only the list goes to the output, so that it can be put into a file. */
async function english() {
  if (!folder) throw new Refused('要写明清单在哪个文件夹')
  const list = readEnglish(resolve(folder, FILE))
  const { db, where, close } = await database()
  try {
    const have = await load(db, flag('online') ? join(extraAt, 'seen') : undefined)
    const all = spoken(
      [...[...have.entries.values()].filter((e) => !e.split), ...have.said],
      [...have.chapters.values()].flatMap(({ id, tested }) => (tested?.note ? [[id, tested.note]] : [])),
    )
    const has = typeof list === 'string' ? new Map<string, string>() : list
    const open = toFill(all, has)
    say(JSON.stringify(open, null, 1))
    console.error(`库：${where}`)
    if (typeof list === 'string') console.error(list)
    const spare = [...has.keys()].filter((name) => !all.has(name)).length
    console.error(`缺英文 ${Object.keys(open).length} 句。${FILE} 里有 ${spare} 句网站上用不着了，留着没关系`)
  } finally {
    await close()
  }
}

try {
  const sha = option('sha')
  if (
    args.some((s) => s.startsWith('--sha=')) ||
    args.filter((s) => s === '--sha').length > 1 ||
    (flag('sha') && (!sha || sha.startsWith('--')))
  )
    throw new Refused('投稿的 SHA-256 只写一次，写成 --sha <SHA-256>')
  if (sha !== undefined && !['played', 'failed', 'count'].includes(command))
    throw new Refused('--sha 只能跟在 played、failed、count 后面')
  if (command === 'sync') await sync()
  else if (command === 'english') await english()
  else if (command === 'history') {
    if (!folder) throw new Refused('要写明官方仓库的副本在哪个文件夹')
    const at = new Date().toISOString()
    const made = await history(resolve(folder), undefined, say)
    mkdirSync(extraAt, { recursive: true })
    writeFileSync(join(extraAt, 'official.json'), JSON.stringify({ at, ...made }))
    say(`写好了 ${join(extraAt, 'official.json')}，到提交 ${made.head.slice(0, 7)}`)
  } else if (command === 'account') {
    const { sql, file, secret } = account(extraAt, folder ?? '', second ?? '', flag('new'))
    const lines = sql.trimEnd().split('\n')
    say(
      copied(sql)
        ? 'SQL 已经在剪贴板里。打开 Supabase 的 SQL Editor，直接粘贴，点 Run。'
        : `打开 ${file}，全选，复制，贴进 Supabase 的 SQL Editor，点 Run。`,
    )
    say(`贴对了是 ${lines.length} 行，第一行是：${lines[0]}`)
    say(`只贴这一段。密码在 ${secret} 里，那个文件不要打开，也不要贴到任何地方。`)
  } else if (command === 'backup') {
    const { db, where } = await online(extraAt)
    say(`库：${where}`)
    await keep(db, '.local/backup', say, undefined, flag('tokens')).finally(() => db.end())
  } else if (command === 'restore' && flag('empty-db')) {
    if (!folder || !existsSync(join(folder, 'next'))) throw new Refused('要写明是哪个备份文件夹')
    const { db, where } = byUrl(process.env.DATABASE_URL)
    say(`库：${where}`)
    if (!flag('write'))
      say('会在这个空库里建好所有的表，放进这份备份里的全部内容。确定的话，加上 --write 再跑一遍。')
    else {
      for (const line of await fill(db, resolve(folder))) say(line)
      // Pages are kept under this number, and the lost database may have used some more since the backup.
      await db.query('update atelier_next.state set rev=rev+1000')
      say('放好了。登录凭证不在备份里，所有人要重新登录。')
    }
    await db.end()
  } else if (command === 'restore') {
    if (!folder || !existsSync(join(folder, 'next'))) throw new Refused('要写明是哪个备份文件夹')
    const part = flag('desk') ? 'desk' : 'next'
    if (part === 'desk' && flag('online'))
      throw new Refused(
        '--desk 只能用在这台电脑上的库。线上的账号加不了也删不了别人交来的东西，真要恢复线上，得另外想办法',
      )
    if (!existsSync(join(folder, part))) throw new Refused('这份备份里没有交来的东西，那时候还没有这几张表')
    await on(async (db) =>
      flag('write')
        ? [...(await putBack(db, resolve(folder), part)), '换回去了。']
        : [
            part === 'desk'
              ? '会把总开关和交来的东西整个换成这份备份里的样子，别的表不动。确定的话，加上 --write 再跑一遍。'
              : '会把新表整个换成这份备份里的样子，旧表和交来的东西不动。确定的话，加上 --write 再跑一遍。',
          ],
    )
  } else if (command === 'desk') {
    if (folder && !Object.hasOwn(MODES, folder)) throw new Refused('总开关只有三档：off、paused、open')
    await on((db) => (folder ? turn(db, folder as Mode, flag('write')) : desk(db)))
  } else if (command === 'waiting') {
    if (given.length !== 1) throw new Refused('要写明导出到哪个文件夹，路径里有空格就放在一对引号里')
    await on((db) => waiting(db, resolve(folder)))
  } else if (command === 'played') {
    if (!folder) throw new Refused('要写明是哪几条，写它们的编号')
    await on((db) => played(db, given, flag('write'), sha))
  } else if (command === 'count') {
    const [id, rooms, frames, into, base] = given
    if (given.length !== 5 && !(given.length === 2 && rooms === '0'))
      throw new Refused(
        '要写明编号、房间、帧数、并进去以前的那份收录版、照哪一份改的；并进来不快的，编号后面写 0',
      )
    const github = kept(join(extraAt, 'official'), fetch)
    const c = {
      id,
      rooms: rooms ? rooms.split(/[、,]/).map(readRoom) : [],
      frames: +frames,
      into,
      on: base,
      sha,
    }
    const work = (db: Pool) =>
      given.length === 2 ? useless(db, id, flag('write'), sha) : count(db, c, flag('write'), github)
    await on(async (db) => {
      if (!flag('online') || !flag('write')) return work(db)
      // The account of this computer may not change what was sent in. The administrator does this one thing.
      const owner = asOwner(extraAt, '改交来的内容要用管理账号，这台电脑上没有')
      return work(owner).finally(() => owner.end())
    })
  } else if (command === 'move') {
    const [id, chapter, path, sha] = given
    if (given.length !== 4) throw new Refused('要写明编号、换成哪一章、换成的那份文件、他交的那份的 SHA-256')
    if (!existsSync(path)) throw new Refused(`没有 ${path}`)
    const github = kept(join(extraAt, 'official'), fetch)
    const work = (db: Pool) => move(db, { id, chapter, file: readFileSync(path), sha }, flag('write'), github)
    await on(async (db) => {
      if (!flag('online') || !flag('write')) return work(db)
      const owner = asOwner(extraAt, '改交来的内容要用管理账号，这台电脑上没有')
      return work(owner).finally(() => owner.end())
    })
  } else if (command === 'failed') {
    if (given.length !== 2) throw new Refused('要写明编号和原因，原因放在一对引号里')
    await on((db) => failed(db, folder, second, flag('write'), sha))
  } else if (command === 'relist') {
    if (given.length !== 1) throw new Refused('要写明编号，一次一条')
    await on((db) => relist(db, folder, flag('write')))
  } else if (command === 'judge') {
    // Each result is said when it is there: the next file can take some seconds.
    await on(async (db) => {
      const owner = () => asOwner(extraAt, '改交来的内容要用管理账号，这台电脑上没有')
      await judge(db, {
        ...{ folder: extraAt, write: flag('write'), hold: flag('hold'), only: given, say },
        ...(flag('online') && { owner }),
      })
      return []
    })
  } else if (command === 'tables') {
    if (!flag('online')) throw new Refused('只有线上的库要这样加表。这台电脑上的，开站的时候自己会加')
    if (!flag('write'))
      say(`会在线上的库里跑 ${SINCE.join('、')}：缺的表加上，有的不动。确定的话，加上 --write 再跑一遍。`)
    else {
      for (const migration of SINCE) await addTables(extraAt, migration)
      say('加好了。')
    }
  } else if (command === 'vault' && folder === 'account') {
    if (!flag('online')) throw new Refused('只有线上的库要这个账号，加上 --online')
    const none = '建账号要用管理账号，这台电脑上没有'
    if (!flag('write'))
      say(`会在线上的库里建账号 ${READER}，只能读备份要的那些表；建过了就换一个密码，以前那个连接串作废。确定的话，加上 --write 再跑一遍。`) // prettier-ignore
    else {
      const owner = asOwner(extraAt, none)
      const url = await reader(owner, ownerUrl(extraAt, none), trusted(extraAt)).finally(() => owner.end())
      if (!copied(url)) throw new Refused('账号建好了，连接串没放进剪贴板。再跑一遍，会换一个新的')
      say('账号建好了，它读到的和管理账号读到的一样。')
      say('连接串在剪贴板里，贴进私有仓库 Settings → Secrets and variables → Actions，名字写 DATABASE_URL。')
      say('别贴到别的地方。贴完随便复制点别的，把它盖掉。')
    }
  } else if (command === 'vault' && folder === 'take') say(take('.local/backup'))
  else if (command === 'vault' && folder === 'put') put('.local/backup').forEach(say)
  else if (command === 'people') {
    await on(async (db) => {
      if (!flag('online') || !flag('write') || !folder) return people(db, given, flag('write'))
      const owner = asOwner(extraAt, '改这几张表要用管理账号，这台电脑上没有')
      return people(owner, given, true).finally(() => owner.end())
    })
  } else if (command === 'proxy') {
    const file = join(extraAt, flag('online') ? 'proxy_token.txt' : 'proxy_token_local.txt')
    await on(async (db) => {
      if (!flag('online') || !flag('write') || !folder) return proxy(db, given, flag('write'), file)
      const owner = asOwner(extraAt, '建账号和令牌要用管理账号，这台电脑上没有')
      return proxy(owner, given, true, file).finally(() => owner.end())
    })
  } else
    throw new Refused(
      '可用的命令：sync <清单文件夹>，english <清单文件夹>，history <官方仓库副本>，account <项目编号> <地区>，backup，' +
        'restore <备份文件夹>，desk [off|paused|open]，waiting <空文件夹>，played <编号>…，count <编号> <房间> <帧数> <并之前> <照哪一份>，move <编号> <章> <文件> <原来的 SHA-256>，failed <编号> "<原因>"，relist <编号>，' +
        'played（单条）、failed、count（含 count <编号> 0）可加 --sha <投稿的 SHA-256>。' +
        'judge，tables，vault account|take|put，' +
        `${HOW}，${PROXY}`,
    )
} catch (e) {
  if (e instanceof Refused) {
    // Whoever runs this one by a program stops for the first of these, and for the other one tries again later.
    console.error((e instanceof Away && command === 'move' ? '没连上：' : '没有写：') + e.message)
    // Once nothing is left to do, the embedded database ends the process with 0, whatever was set before.
    process.once('exit', () => (process.exitCode = 1))
  } else throw e
}
