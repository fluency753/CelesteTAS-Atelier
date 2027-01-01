// What visitors sent in, for those who look after the site: the main switch, the files that still have to
// run in the real game, and how that went. This is all the account of this computer may do with them (see
// the end of migrations/003-desk.sql).
import { HEAD, writeRooms } from '../next/core.js'
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { Pool, PoolClient } from 'pg'
import { baseline } from '../next/baselines.js'
import {
  HIDDEN,
  LIMITS,
  retimedOf,
  simulatedOf,
  type Event,
  type Kind,
  type Mode,
  type Stage,
} from '../next/desk.js'
import { here } from '../next/time.js'
import { Problem, hash, now } from '../server/core.js'
import { again, already, fromFile, instead } from '../server/next-check.js'
import type { Brief, Detail, Entry } from '../server/next-data.js'
import { COME_BACK, MOVED_ON, numberOf } from '../server/next-desk.js'
import { undraw } from '../server/next-drawn.js'
import { moment, type Fetch } from '../server/next-official.js'
import { counted } from '../server/next-verdict.js'
import { Away, Refused } from './next-build.js'
import { knownOf } from './next-judge.js'

export const MODES: Record<Mode, string> = {
  off: '关着，网站和没有交稿的时候一样',
  paused: '暂停，能登录能看，不收新的',
  open: '开着，能登录，能交',
}
const STAGES = { waiting: '还没审', returned: '退回了', withdrawn: '撤回了' }
export const NOT_YET = '还没有写。看过没问题，在后面加上 --write 再跑一遍。'
type Row = {
  id: string
  kind: Kind
  stage: Stage
  played: boolean
  d: { entry: Entry; sender: string }
  log: Event[]
  sha: string
  sent: Date
}

/** These tables came later than the others. */
export const hasDesk = async (db: Pool | PoolClient): Promise<boolean> =>
  (await db.query("select to_regclass('atelier_desk.submissions') is not null as ok")).rows[0].ok
/** All of it or nothing. */
async function run<T>(db: Pool, write: boolean, work: (sql: PoolClient) => Promise<T>) {
  if (!(await hasDesk(db))) throw new Refused('库里还没有交稿的表。先跑 migrations/003-desk.sql')
  const sql = await db.connect()
  try {
    await sql.query(write ? 'begin' : 'begin read only')
    const out = await work(sql)
    await sql.query('commit')
    return out
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
}
/** Pages are kept under this number, so it goes up when they are to look different. */
const changed = (sql: PoolClient) => sql.query('update atelier_next.state set rev=rev+1')
const event = (e: Omit<Event, 'at'>) => JSON.stringify({ at: moment(now()), ...e } satisfies Event)
/** What somebody wrote, on one line and without anything a terminal would act on. */
const plain = (s: string) => s.replace(new RegExp(`(?:\\s|${HIDDEN.source})+`, 'g'), ' ').trim()
/** With the start of the checksum: somebody may have sent another file since the one that was run. */
const line = ({ id, sha, d: { entry: e, sender } }: Row) =>
  `  ${id}：${e.chapter} ${writeRooms(e.rooms)}，-${e.frames}f，${plain(sender)} 交的，SHA-256 ${sha.slice(0, 12)}`

export const desk = (db: Pool) =>
  run(db, false, async (sql) => {
    const { mode, ...n } = (
      await sql.query(`select (select mode from atelier_desk.state) as mode,
        count(*) filter(where stage='waiting') as waiting,
        count(*) filter(where stage='returned') as returned,
        count(*) filter(where stage='withdrawn' and not ${MOVED_ON}) as withdrawn,
        count(*) filter(where stage='listed') as listed,
        count(*) filter(where stage='listed' and kind='tas' and not played) as unplayed,
        count(*) filter(where played) as played,
        count(*) filter(where stage='listed' and kind='lead') as leads
        from atelier_desk.submissions`)
    ).rows[0]
    return [
      `总开关：${mode}，${MODES[mode as Mode]}`,
      `待审 ${n.waiting}，退回 ${n.returned}，撤回 ${n.withdrawn}`,
      `在列表里 ${n.listed}：待实机 ${n.unplayed}，实机验过 ${n.played}，线索 ${n.leads}`,
    ]
  })
export const turn = (db: Pool, mode: Mode, write: boolean) =>
  run(db, write, async (sql) => {
    const { mode: was } = (await sql.query('select mode from atelier_desk.state')).rows[0]
    if (was === mode) return [`总开关本来就是 ${mode}，不用拨。`]
    if (write) {
      await sql.query('update atelier_desk.state set mode=$1', [mode])
      await changed(sql)
    }
    return [`总开关：${was} -> ${mode}，${MODES[mode]}`, write ? '拨好了。' : NOT_YET]
  })

/** The files with these numbers. If one of them is something else, nothing is done with the others.
 *  `again`: those that are marked as played count too. */
async function files(sql: PoolClient, ids: string[], write: boolean, again = false, sha?: string) {
  if (sha !== undefined && ids.length !== 1) throw new Refused('带投稿 SHA-256 时一次只写一条的编号')
  const rows: Row[] = (
    await sql.query(
      `select id,kind,stage,played,d,log,sha from atelier_desk.submissions
       where id=any($1) order by id${write ? ' for update' : ''}`,
      [ids],
    )
  ).rows
  const wrong = [...new Set(ids)].flatMap((id) => {
    const r = rows.find((r) => r.id === id)
    if (!r) return [`交来的里没有 ${id}`]
    if (r.kind === 'lead') return [`${id} 是线索，不放`]
    if (r.stage !== 'listed') return [`${id} ${STAGES[r.stage]}，不在列表里`]
    return r.played && !again ? [`${id} 已经标过了`] : []
  })
  if (wrong.length) throw new Refused(wrong.join('；'))
  if (sha !== undefined) sameFile(rows[0], sha)
  return rows
}
/** The sender may have replaced the exported file without changing its number. */
function sameFile(row: Pick<Row, 'id' | 'sha'>, sha: string) {
  if (!/^[0-9a-f]{12,64}$/.test(sha)) throw new Refused('投稿 SHA-256 要写前 12 到 64 位，用小写')
  if (row.sha.startsWith(sha)) return
  const n = row.sha.startsWith(sha.slice(0, 12)) ? sha.length : 12
  throw new Refused(`${row.id} 现在的文件是 ${row.sha.slice(0, n)}，不是 ${sha.slice(0, n)}：他后来又交过`)
}
export const played = (db: Pool, ids: string[], write: boolean, sha?: string) =>
  run(db, write, async (sql) => {
    const rows = await files(sql, ids, write, false, sha)
    if (write) {
      await sql.query(
        'update atelier_desk.submissions set played=true,rev=rev+1,log=log||$2::jsonb where id=any($1)',
        [ids, event({ what: 'played' })],
      )
      await changed(sql)
    }
    return ['标成实机验过：', ...rows.map(line), write ? '标好了。' : NOT_YET]
  })
export async function failed(db: Pool, id: string, why: string, write: boolean, sha?: string) {
  const reason = plain(why)
  const [min, max] = LIMITS.reason
  const n = [...reason].length
  if (n < min || n > max) throw new Refused(`原因要 ${min} 到 ${max} 个字，这里是 ${n} 个`)
  return run(db, write, async (sql) => {
    const rows = await files(sql, [id], write, true, sha)
    if (write) {
      await sql.query(
        `update atelier_desk.submissions
         set stage='returned',played=false,listed=null,rev=rev+1,log=log||$2::jsonb where id=$1`,
        [id, event({ what: 'failed', reason })],
      )
      await sql.query(COME_BACK, [id, event({ what: 'back' })])
      await undraw(sql, id)
      await changed(sql)
    }
    return [
      '从列表里撤下，退回给交的人：',
      ...rows.map(line),
      `  原因：${reason}`,
      write ? '退回了。' : NOT_YET,
    ]
  })
}

/** Puts one back on the list that `failed` took off by mistake. Nobody sent it again since: that is what its record
 *  ends with. The file, what was written about it, whose it is and when it was sent stay, and it waits for the real
 *  game once more. */
export const relist = (db: Pool, id: string, write: boolean) =>
  run(db, write, async (sql) => {
    const [row] = (
      await sql.query(
        `select id,kind,stage,d,log,sha from atelier_desk.submissions where id=$1${write ? ' for update' : ''}`,
        [id],
      )
    ).rows as Row[]
    if (!row) throw new Refused(`交来的里没有 ${id}`)
    if (row.stage !== 'returned')
      throw new Refused(`${id} ${row.stage === 'listed' ? '就在列表里' : STAGES[row.stage]}，不用放回来`)
    const last = row.log.at(-1)!
    if (last.what !== 'failed') throw new Refused(`${id} 不是用 failed 退回的，是管理员退的，不放回来`)
    const { chapter, after } = row.d.entry
    const [same] = (
      await sql.query(
        `select id from atelier_desk.listed where kind='tas' and chapter=$1 and entry->'after'=$2::jsonb
         union all select id from atelier_next.entries where status<>'lead' and chapter=$1 and brief->'after'=$2::jsonb`,
        [chapter, JSON.stringify(after)],
      )
    ).rows
    if (same) throw new Refused(`${id} 和列表里的 ${same.id} 按键一样，不放回来`)
    if (write) {
      await sql.query(
        `update atelier_desk.submissions
         set stage='listed',played=false,listed=now(),rev=rev+1,log=log||$2::jsonb where id=$1`,
        [id, event({ what: 'restored' })],
      )
      await changed(sql)
    }
    return [
      '放回列表，待实机：',
      line(row),
      `  ${here(last.at).join(' ')} 退回的，原因写的是：${last.reason}`,
      write ? '放回来了。' : NOT_YET,
    ]
  })

/** What the simulator made of a file in ours. `rooms`: the ones that are another way in our file with it, and
 *  `frames`: by how much that is faster. `into`: our file before that, and `on`: the one it was made on, each by its
 *  checksum or the first letters of it, or `OFFICIAL`. A file of another kind can have what was found in the chapters
 *  and nothing of its own. Then there is no such file here, and `into` is how many frames it took with that. */
export type Count = { id: string; rooms: string[]; frames: number; into: string; on: string; sha?: string }
export const OFFICIAL = /^(官方版|official)$/
/** Writes down what a file is worth in ours. The site only shows it. One that waited for this comes on the list. */
export async function count(db: Pool, c: Count, write: boolean, github: Fetch) {
  const said = (e: Brief) => `${e.chapter} ${writeRooms(e.rooms)}，-${e.frames}f`
  const { id, frames, rooms } = c
  if (!Number.isInteger(frames) || frames < 1 || frames > LIMITS.frames)
    throw new Refused(`帧数要是 1 到 ${LIMITS.frames} 的整数，这里是 ${c.frames}`)
  return run(db, write, async (sql) => {
    // In the same order as reviewers: take the decision lock before locking a submission.
    if (write) await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
    const { row, held } = await toCount(sql, id, write, c.sha)
    const known = await knownOf(sql, github)
    const { chapter, d } = row
    const there = known.rooms.find((r) => r.id === chapter)!.rooms.map(([r]) => r.split('#')[0])
    const odd = rooms.filter((r) => !there.includes(r))
    if (odd.length || !rooms.length) throw new Refused(`${chapter} 没有这间房：${odd.join('、')}`)
    const mine = known.chapters.get(chapter)
    const took = /^\d{1,6}$/.test(c.into) && baseline(chapter)!.kind !== 'side' ? +c.into : undefined
    const fileOf = (sha: string) => {
      if (OFFICIAL.test(sha) || (took && sha === c.into)) return undefined
      const f = [...(mine?.ours ?? []), ...(mine?.older ?? [])].find((f) => f.sha.startsWith(sha))
      if (sha.length < 12 || !f) throw new Refused(`${chapter} 的收录版里没有 ${sha}，现在的和以前的都没有`)
      return f
    }
    const [into, on] = [fileOf(c.into), fileOf(c.on)]
    const has = (e: Pick<Brief, 'before'>, room: string) => e.before.some(([r]) => r.split('#')[0] === room)
    // The lines to replace are those against the file it was made on, and only where it counts.
    let entry: Brief & Detail = d.entry
    if (entry.on?.sha !== on?.sha || !rooms.every((r) => has(entry, r))) {
      const text = unpack(row.body, row.sha)?.toString()
      if (!text) throw new Refused(`${id}：库里的文件和它的 SHA-256 对不上`)
      const entries = known.entries.filter((e) => e.id !== id)
      const made = await fromFile(text, { chapter }, { ...known, entries, on: on?.sha ?? null }).catch(
        (e) => {
          throw e instanceof Problem ? new Refused(`${id}：${e.details.say ?? e.code}`) : e
        },
      )
      entry = again(made, entry)
    }
    if (!rooms.some((r) => has(entry, r))) throw new Refused(`${id}：${writeRooms(rooms)} 他都没改`)
    const keep = (room: string) => rooms.includes(room.split('#')[0])
    const then = new Map(into && 'keys' in into ? into.keys : into?.rooms)
    if (entry.after!.filter(([r]) => keep(r)).every(([r, h]) => then.get(r) === h))
      throw new Refused(
        `${chapter} 的那份收录版（${into?.frames} 帧）里已经有他这一处，并进去以前的是更早的一份`,
      )
    const before = took ?? into?.frames ?? entry.base.frames
    const now = counted(entry, rooms, frames, { sha: into?.sha, frames: before })
    // A file that passed while held was still invisible to the next one. Check just what will be listed.
    const same = held && already(now.after!, chapter, known)
    if (same) throw new Refused(`${id} 和列表里的 ${same.join('、')} 按键一样，不重复公开`)
    const was = `  ${id}：${said(d.entry)}${held ? '，待算' : ''}`
    const is = `    写成 ${said(now)}，并进去以前是 ${now.into!.frames} 帧${held ? '，写完就公开' : ''}`
    if (!write) return [was, is, NOT_YET]
    const sim = held && { what: 'listed' as const, sim: simulatedOf(row.log)!.sim }
    await sql.query(
      `update atelier_desk.submissions set d=jsonb_set(d,'{entry}',$2::jsonb),rev=rev+1,
         log=log||$3::jsonb||coalesce($4::jsonb,'[]'),stage='listed',listed=coalesce(listed,now()) where id=$1`,
      [id, JSON.stringify(now), event({ what: 'counted' }), sim ? event(sim) : null],
    )
    await changed(sql)
    return [was, is, '写好了。']
  })
}
/** One that saves nothing in our file goes back to its sender. */
export const useless = (db: Pool, id: string, write: boolean, sha?: string) =>
  run(db, write, async (sql) => {
    const { held } = await toCount(sql, id, write, sha)
    if (!held) throw new Refused(`${id} 已经公开了，要撤下来用 failed`)
    const reason = '收录版里这一间已经一样快，或者更快，并进来不省帧'
    if (write)
      await sql.query(
        `update atelier_desk.submissions set stage='returned',rev=rev+1,log=log||$2::jsonb where id=$1`,
        [id, event({ what: 'returned', reason })],
      )
    return [`  ${id}：退回给交的人，原因：${reason}`, write ? '退回了。' : NOT_YET]
  })

/** Files about collecting, and the chapter that plays some of their rooms. What saves frames in those counts there. */
export const HOME: Record<string, string> = { '5S': '5A', '8S': '8A', '9S': '9' }
/** `sha`: the first letters at least of the file that this was made from. Its sender may have put another one in its
 *  place since. */
export type Move = { id: string; chapter: string; file: Buffer; sha: string }
/** Has a file that waits count for that chapter: `file` is the official one with his rooms in it. Not a key of it may
 *  differ from what was sent. It gets a number of its own and waits, played by nobody yet. The old one stays with the
 *  file that was sent, and leads there. */
export async function move(db: Pool, { id, chapter, file, sha }: Move, write: boolean, github: Fetch) {
  if (!/^[0-9a-f]{12,64}$/.test(sha)) throw new Refused('最后写他交的那份的 SHA-256，前 12 位以上')
  const text = file.toString()
  if (!Buffer.from(text).equals(file)) throw new Refused('换成的那份文件不是 UTF-8 的')
  return run(db, write, async (sql) => {
    const [row] = (
      await sql.query(
        `select id,kind,stage,chapter,d,log,sha from atelier_desk.submissions where id=$1${write ? ' for update' : ''}`,
        [id],
      )
    ).rows as (Row & { chapter: string })[]
    if (!row) throw new Refused(`交来的里没有 ${id}`)
    if (row.kind === 'lead') throw new Refused(`${id} 是线索，不换`)
    if (row.log.some((e) => e.what === 'moved')) throw new Refused(`${id} 已经换过了`)
    if (row.stage !== 'waiting')
      throw new Refused(`${id} ${row.stage === 'listed' ? '已经公开了' : STAGES[row.stage]}，只换待审的`)
    if (row.log.some((e) => e.what === 'listed')) throw new Refused(`${id} 公开过，不换`)
    if (HOME[row.chapter] !== chapter)
      throw new Refused(`${row.chapter} 不能换成 ${chapter}，只有 ${Object.entries(HOME).map((x) => x.join(' 换 ')).join('、')}`) // prettier-ignore
    if (!row.sha.startsWith(sha))
      throw new Refused(`${id} 现在的文件是 ${row.sha.slice(0, 12)}，不是 ${sha.slice(0, 12)}：他后来又交过`)

    const known = await knownOf(sql, github)
    const made = await fromFile(text, { chapter }, known).catch((e) => {
      if (!(e instanceof Problem)) throw e
      const say = String(e.details.say ?? e.code)
      throw e.status >= 500 ? new Away(say) : new Refused(`换成的那份网站不收：${say}`)
    })
    const [was, is] = [row.d.entry, made.entry].map((e) => new Map(e.after))
    const odd = (what: string, rooms: string[]) => (rooms.length ? [`${what} ${rooms.join('、')}`] : [])
    const wrong = [
      ...odd(
        '少了',
        [...was.keys()].filter((r) => !is.has(r)),
      ),
      ...odd(
        '多了',
        [...is.keys()].filter((r) => !was.has(r)),
      ),
      ...odd(
        '按键不一样的',
        [...is.keys()].filter((r) => was.has(r) && was.get(r) !== is.get(r)),
      ),
    ]
    if (wrong.length) throw new Refused(`换成的那份和他交的对不上：${wrong.join('，')}`)

    const next = numberOf(chapter, made.entry.rooms[0], id.split('-').at(-1)!)
    if ((await sql.query('select from atelier_desk.submissions where id=$1', [next])).rowCount)
      throw new Refused(`已经有 ${next} 了`)
    const checksum = hash(file)
    const said = [
      line(row),
      `    换成 ${chapter} ${writeRooms(made.entry.rooms)}，-${made.entry.frames}f，照${made.entry.on ? '收录版' : '官方版'}改，SHA-256 ${checksum.slice(0, 12)}`,
    ]
    if (!write) return [...said, `会换成：${next}`, NOT_YET]
    // Whose it is, when it came, and every word of it stay. What a simulator said was about the other file.
    const d = instead({ ...row.d, entry: { ...row.d.entry, id: next } }, made)
    const from = { id, chapter: row.chapter, sha: row.sha }
    const log = [...row.log.filter((e) => !e.sim), { at: moment(now()), what: 'moved', from }]
    await sql.query(
      `insert into atelier_desk.submissions(id,owner,agent,kind,sent,chapter,d,log,sha,body)
       select $2,owner,agent,kind,sent,$3,$4,$5,$6,$7 from atelier_desk.submissions where id=$1`,
      [id, next, chapter, JSON.stringify(d), JSON.stringify(log), checksum, gzipSync(file, { level: 9 })],
    )
    await sql.query(
      `update atelier_desk.submissions set stage='withdrawn',rev=rev+1,log=log||$2::jsonb where id=$1`,
      [id, event({ what: 'moved', to: next })],
    )
    return [...said, `换好了：${next}`]
  })
}

/** A file that the simulator let through and that waits for this, or one that is on the list. */
async function toCount(sql: PoolClient, id: string, write: boolean, sha?: string) {
  const [row] = (
    await sql.query(
      `select id,stage,sha,body,chapter,d,log from atelier_desk.submissions
       where id=$1 and kind='tas'${write ? ' for update' : ''}`,
      [id],
    )
  ).rows
  if (!row) throw new Refused(`交来的里没有 ${id}，或者它不是文件`)
  const held = row.stage === 'waiting' && simulatedOf(row.log)?.is === 'passed'
  if (!held && row.stage !== 'listed')
    throw new Refused(`${id} ${STAGES[row.stage as Exclude<Stage, 'listed'>]}，还不能算`)
  if (sha !== undefined) sameFile(row, sha)
  return { row, held }
}

/** Where a file goes in the folder. Neither part can lead out of it, and Windows takes both: it has names
 *  that are devices, and a colon means something else there. */
export function spot(id: string, name: string) {
  if (!/^[0-9][a-z0-9-]{3,79}$/.test(id)) throw new Refused(`这个编号不能当文件夹名：${plain(id)}`)
  const stem = name
    .replace(/\.tas$/i, '')
    .replace(/[^\w-]+/g, '_')
    .slice(0, 80)
  return `${id}/${/^(con|prn|aux|nul|com\d|lpt\d|)$/i.test(stem) ? '_' : ''}${stem}.tas`
}
/** One file in the list for whoever runs them, who knows some of these names from fastest.json. */
function about({ id, sha, sent, log, d: { entry: e, sender } }: Row) {
  const { name, time, frames, needs } = e.download!
  const from = log.findLast((e) => e.from)?.from
  const right = retimedOf(log)
  return {
    编号: id,
    章: e.chapter,
    房间: e.rooms.map((r) => r || HEAD),
    省几帧: e.frames,
    /** Then the two above are only what the site makes of it, and `count` is still to come. */
    待算: !e.into,
    文件: spot(id, name),
    'SHA-256': sha,
    计时: { 种类: e.base.timing, 时间: time, 帧: frames },
    改自: { 文件: e.base.file, 提交: e.base.commit, 日期: e.base.date, 帧: e.base.frames },
    /** Our file it was made on. Then 房间 and 省几帧 are what is new since that one. null: the official one. */
    照收录版改: e.on ? { 文件名: e.on.name, 'SHA-256': e.on.sha, 帧: e.on.frames } : null,
    附属文件: needs,
    /** What it was sent in as, when it was made to count for this chapter by `move`. */
    换自: from ? { 编号: from.id, 章: from.chapter, 'SHA-256': from.sha } : null,
    /** The time that was in it, when that was wrong and the simulator took another one, and the file it was in then. */
    改过计时: right ? { 原来: right.was, 改成: right.is, 'SHA-256': right.sha } : null,
    /** The version of the simulator that let it in. null: a reviewer did. */
    模拟器: simulatedOf(log)?.is === 'passed' ? simulatedOf(log)!.sim : null,
    说明: e.how,
    归属: e.by,
    交的人: sender,
    /** The last time, when it was sent more than once. Of two that save the same, this says who was first. */
    交的时间: moment(sent.toISOString()),
  }
}
const told = (a: ReturnType<typeof about>, i: number) => `
${i + 1}. ${a.章} ${a.房间.join('、')}，-${a.省几帧}f
   编号：${a.编号}${a.换自 ? `，交的是 ${a.换自.章}，${a.换自.编号}` : ''}
   文件：${a.文件}
   计时：${a.计时.时间}（${a.计时.帧} 帧，${a.计时.种类}）${a.改过计时 ? `，原来写的 ${a.改过计时.原来}，照模拟器改的` : ''}
${a.照收录版改 ? `   照收录版改：${a.照收录版改.文件名}，${a.照收录版改.帧} 帧，SHA-256 ${a.照收录版改['SHA-256'].slice(0, 12)}\n` : ''}   改自：官方版 ${a.改自.文件}，${here(a.改自.日期)[0]}，提交 ${a.改自.提交}
${a.附属文件.length ? `   要放在一起：官方那次提交里的 ${a.附属文件.join('、')}\n` : ''}   模拟器：${a.模拟器 ? `从头放到尾过，版本 ${a.模拟器}` : '没放过，或者没放通过，是管理员放进来的'}
   说明：${plain(a.说明)}
   归属：${plain(a.归属.join('、'))}
   交的人：${plain(a.交的人)}，${here(a.交的时间).join(' ')} 交的
   SHA-256：${a['SHA-256']}
`
/** The file, if it is what its checksum says. */
function unpack(body: Buffer | null, sha: string) {
  try {
    const text = gunzipSync(body!)
    return hash(text) === sha ? text : null
  } catch {
    return null
  }
}
/** Copies the files that wait for the real game into an empty folder. */
export async function waiting(db: Pool, dir: string) {
  if (existsSync(dir) && (!statSync(dir).isDirectory() || readdirSync(dir).length))
    throw new Refused(`${dir} 里已经有东西了，换一个空文件夹`)
  const rows: (Row & { body: Buffer | null })[] = await run(db, false, async (sql) => {
    const found = await sql.query(`select id,stage,sent,d,log,sha,body from atelier_desk.submissions
      where kind='tas' and not played and (stage='listed' or stage='waiting' and log->-1->>'what'='passed')
      order by listed,sent,id`)
    return found.rows
  })
  if (!rows.length) return ['没有待实机的文件。']
  const list = rows.map(about)
  const texts = rows.map(({ id, sha, body }) => {
    const text = unpack(body, sha)
    if (!text) throw new Refused(`${id}：库里的文件和它的 SHA-256 对不上`)
    return text
  })
  mkdirSync(dir, { recursive: true })
  const put = (path: string, text: string | Buffer) => writeFileSync(join(dir, path), text, { flag: 'wx' })
  list.forEach((a, i) => {
    mkdirSync(join(dir, a.编号))
    put(a.文件, texts[i])
  })
  put('清单.json', JSON.stringify(list, null, 2) + '\n')
  put('清单.txt', `进了列表、待实机的文件，${list.length} 份\n${list.map(told).join('')}`)
  return [`导出了 ${list.length} 份，在 ${dir}`, ...rows.map(line)]
}
