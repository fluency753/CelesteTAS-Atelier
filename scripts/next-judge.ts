// Plays the files that visitors sent in on a simulator of the game, and lets in those that do what they say:
// from the start of the chapter to its end, without dying, in the time that is written in them. The others go
// on waiting for a reviewer, with the reason written down for them and for whoever sent it.
//
// The simulator is a program of its own. It is on this computer only, .local/next/judge.json says where, and
// nothing of it is in this repository or on the site. What a stranger wrote is played here, so:
// 1. every check of the site is made once more, and nothing the database says about the file is believed;
// 2. it is put into an empty folder with the official files it reads, and can read nothing else;
// 3. next-judge.py plays it with so much memory and so much time, and what it takes too much of ends it;
// 4. what the programs print stays here. The database gets one of the sentences of `told`, in next-verdict.ts;
// 5. one file at a time, with a low priority.
import { spawn } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { SENDABLE } from '../next/baselines.js'
import { CLOUD, type Event, type Mode } from '../next/desk.js'
import { Problem, now } from '../server/core.js'
import { allRooms, already, type FromFile, type Known } from '../server/next-check.js'
import { visitor, type Brief, type Chapter, type Detail, type Other } from '../server/next-data.js'
import { ASIDE, putAside } from '../server/next-desk.js'
import { fileRooms, moment, type Fetch, type Now, type Official } from '../server/next-official.js'
import {
  Answer,
  asPlayed,
  ready,
  told,
  tried,
  verdict,
  type Ran,
  type Verdict,
} from '../server/next-verdict.js'
import { Refused } from './next-build.js'

/* ---------- where it all is ---------- */
const PLACES = {
  python: 'Python',
  program: '模拟器的程序',
  package: '模拟器的 Python 接口（文件夹）',
  cutter: '切段的程序 whole_tas.py',
  finder: '换算按键的仓库（文件夹）',
  starts: '起点（文件夹）',
  maps: '地图（文件夹）',
}
const Config = z.strictObject({
  /** Written down with every result. A new one has everything that still waits played again. */
  version: z.string().regex(/^[\w.-]{1,40}$/),
  ...(Object.fromEntries(Object.keys(PLACES).map((k) => [k, z.string().min(1)])) as Record<
    keyof typeof PLACES,
    z.ZodString
  >),
  /** What the programs need in their environment. */
  env: z.record(z.string(), z.string()).default({}),
})
export type Config = z.infer<typeof Config>
export function config(folder: string): Config {
  const at = join(folder, 'judge.json')
  if (!existsSync(at)) throw new Refused(`没有 ${at}，里面要写模拟器、地图和起点在哪`)
  let c
  try {
    c = Config.parse(JSON.parse(readFileSync(at, 'utf8')))
  } catch (e) {
    throw new Refused(`${at} 读不了：${e instanceof z.ZodError ? z.prettifyError(e) : (e as Error).message}`)
  }
  for (const [k, what] of Object.entries(PLACES))
    if (!existsSync(c[k as keyof typeof PLACES]))
      throw new Refused(`${what}不在 ${c[k as keyof typeof PLACES]}，改一下 ${at}`)
  return c
}

/* ---------- playing one file ---------- */
/** A chapter takes 4 seconds and 110 MB. `wait`: for something that hangs without doing anything. */
export const CAPS = { memory: 2 ** 30, seconds: 60, wait: 180_000 }

/** A folder with these files and nothing else. A path that leads out of it is refused. */
export function lay(folder: string, files: Record<string, string[]>) {
  for (const [path, lines] of Object.entries(files)) {
    const at = resolve(folder, path)
    const inside = relative(folder, at)
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Refused(`${path} 在文件夹外面`)
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, lines.join('\n'))
  }
}
/** `files`: the one to play is called `name`, the others are what it reads. `heard`: what the programs said
 *  when it went wrong. */
export async function play(
  c: Config,
  name: string,
  files: Record<string, string[]>,
  heard: (s: string) => void = () => {},
  caps = CAPS,
): Promise<Ran> {
  const home = mkdtempSync(join(tmpdir(), 'atelier-judge-'))
  try {
    const [tas, room] = [join(home, 'tas'), join(home, 'room')]
    mkdirSync(room)
    lay(tas, files)
    const windows = process.platform === 'win32'
    const child = spawn(
      c.python,
      ['-I', '-B', '-X', 'utf8', fileURLToPath(new URL('next-judge.py', import.meta.url))],
      {
        cwd: room,
        // Not the environment of this process: that can have the way into the database.
        env: {
          ...(windows ? { SystemRoot: process.env.SystemRoot } : { PATH: process.env.PATH }),
          TEMP: room,
          TMP: room,
          TMPDIR: room,
          HOME: room,
          DOTNET_EnableDiagnostics: '0',
          DOTNET_gcServer: '0',
          CELESTE_SIM_MAPS: c.maps,
          ...c.env,
        },
        stdio: 'pipe',
        windowsHide: true,
        detached: !windows,
      },
    )
    // On Windows the fence ends with it. Elsewhere all of them are one group.
    const stop = () => (windows ? child.kill() : process.kill(-child.pid!, 'SIGKILL'))
    let late = false
    const timer = setTimeout(() => {
      late = true
      stop()
    }, caps.wait)
    let [out, err] = ['', '']
    child.stdout.setEncoding('utf8').on('data', (s: string) => (out = (out + s).slice(0, 4e6)))
    child.stderr.setEncoding('utf8').on('data', (s: string) => (err = (err + s).slice(-8000)))
    child.stdin.on('error', () => {}) // it ended before it read this
    const { program, cutter, finder, starts } = c
    child.stdin.end(
      JSON.stringify({
        program,
        cutter,
        finder,
        starts,
        package: c.package,
        file: join(tas, name),
        room,
        ...caps,
      }) + '\n',
    )
    const [code, signal] = await new Promise<[number | null, string | null]>((done, failed) => {
      child.on('error', failed)
      child.on('close', (code, signal) => done([code, signal]))
    }).finally(() => clearTimeout(timer))
    if (err) heard(err)
    const answer = Answer.safeParse(json(out))
    if (answer.success) return answer.data
    // Windows ends what has used up its time with "quota exceeded", Linux with a signal.
    if (late || code === 0xc0000044 || signal === 'SIGXCPU') return { failed: 'time' }
    heard(`没有回答，退出码 ${code ?? signal}`)
    return { failed: 'silent' }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}
const json = (text: string) => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/* ---------- which ones ---------- */
/** The one row that is read when there is nothing to do. A file that was played is not played again before it
 *  is sent again, or there is another version of the simulator. What did not get through in the cloud is not played
 *  here as well. What did is: then somebody has to count what it saves in ours. */
const TODO = `select (select mode from atelier_desk.state) as mode,
  array(select s.id from atelier_desk.submissions s where s.stage='waiting' and s.kind='tas'
    and s.log->-1->>'sim' is distinct from $1
    and not (s.log->-1->>'what'='tried' and s.log->-1->>'sim' like '${CLOUD}%')
    and not exists(select from atelier.accounts a where a.id=s.owner and (a.d->>'suspended')::boolean)
    order by s.sent,s.id limit 50) as files,
  exists(${ASIDE}) as aside`

type Sql = Pick<PoolClient, 'query'>
type Row = {
  id: string
  rev: number
  chapter: string
  sha: string
  body: Buffer
  d: { entry: Brief & Detail }
}

/** What the site holds a file against, read from the tables once more for every file: it may be the same as the
 *  one before. */
export async function knownOf(sql: Sql, github: Fetch): Promise<Known> {
  const rows = async <T>(q: string, v: unknown[] = []) => (await sql.query(q, v)).rows as T[]
  const today = await rows<{ id: string; now: Now }>(
    'select chapter as id,now from atelier_next.official where chapter=any($1)',
    [SENDABLE],
  )
  const chapters = await rows<{ d: Chapter | Other }>('select d from atelier_next.chapters')
  // Of what was sent in and is in pieces now, the whole is among the others.
  const ours = await rows<{ brief: Brief }>(
    "select brief from atelier_next.entries where not brief ? 'split'",
  )
  const sent = await rows<{ id: string; entry: Brief; sender: string; played: boolean }>(
    `select id,entry,sender,played from atelier_desk.listed where kind='tas' order by id collate "C"`,
  )
  const by = new Map(chapters.flatMap(({ d }): [string, Chapter][] => ('ours' in d ? [[d.id, d]] : [])))
  const others = new Map(
    chapters.flatMap(({ d }): [string, Other][] => ('with' in d ? [[d.id, d as Other]] : [])),
  )
  return {
    rooms: allRooms(
      today.map(({ id, now }) => fileRooms(id, now)),
      by,
    ),
    history: async (chapter) =>
      (
        await rows<Official>('select now,steps,history from atelier_next.official where chapter=$1', [
          chapter,
        ])
      )[0],
    chapters: by,
    others,
    entries: [...ours.map((r) => r.brief), ...sent.map((r) => visitor(r))],
    file: async (sha) =>
      (
        await rows<{ body: Buffer }>('select body from atelier_next.files where sha=$1', [sha])
      )[0]?.body.toString(),
    github,
  }
}
/** Official files by commit never change, so they are kept on disk. */
export const kept =
  (folder: string, fetcher: Fetch): Fetch =>
  async (url, init) => {
    const [, commit, path] =
      /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\/(.+)$/.exec(url) ?? []
    if (!commit) return fetcher(url, init)
    const at = join(
      folder,
      commit,
      ...path.split('/').map((p) => decodeURIComponent(p).replace(/[\\/:]|^\.+$/g, '_')),
    )
    if (existsSync(at)) return new Response(readFileSync(at))
    const res = await fetcher(url, init)
    if (!res.ok) return res
    const text = await res.text()
    mkdirSync(dirname(at), { recursive: true })
    writeFileSync(at, text)
    return new Response(text)
  }
export type Options = {
  /** Where judge.json is, and where official files are kept. */
  folder: string
  write: boolean
  /** What passes is not public before somebody has counted what it saves in our file. */
  hold?: boolean
  say: (line: string) => void
  fetcher?: Fetch
  caps?: typeof CAPS
}
/** Plays everything that waits, one after the other, and writes each result down before the next. */
export async function judge(db: Pool, { folder, write, hold = false, say, fetcher = fetch, caps }: Options) {
  const c = config(folder)
  const sql = await db.connect()
  let mine = false
  try {
    const todo = (
      await sql.query(TODO, [c.version]).catch((e) => {
        if (/^(42P01|3F000)$/.test(e.code))
          throw new Refused('库里还没有交稿的表。先跑 migrations/003-desk.sql')
        throw e
      })
    ).rows[0] as { mode: Mode; files: string[]; aside: boolean }
    if (todo.mode === 'off') return say('总开关关着，不核。')
    if (!todo.files.length && !todo.aside) return say('没有新稿。')
    mine = (await sql.query("select pg_try_advisory_lock(hashtextextended('desk judge',0)) as ok")).rows[0].ok
    if (!mine) return say('上一次还没核完，这次先不核。')

    const github = kept(join(folder, 'official'), fetcher)
    const heard = (id: string) => (s: string) =>
      appendFileSync(join(folder, 'judge.log'), `${now()} ${id}\n${s.trimEnd()}\n\n`)
    const officials = new Map<string, Ran>()
    let wrong = 0
    for (const id of todo.files) {
      const find = `select id,rev,chapter,sha,body,d from atelier_desk.submissions where id=$1 and stage='waiting'`
      const row: Row | undefined = (await sql.query(find, [id])).rows[0]
      if (!row) continue
      try {
        const { v, made } = await look(row)
        const done = write
          ? await settle(row, v, made)
          : v.is === 'passed'
            ? hold
              ? '会等着算快几帧'
              : '会进列表'
            : '会记下原因，留在待审'
        say(
          `  ${id}：${v.is === 'passed' ? '通过，' : v.is !== 'unsure' ? '没通过，' : v.why === 'glitch' ? '' : '没核成，'}${told(v)}。${done}`,
        )
      } catch (e) {
        if (e instanceof Refused) throw e
        // Nothing the file is to blame for. The others go on, and this one gets another try.
        wrong++
        heard(id)(e instanceof Error ? (e.stack ?? e.message) : String(e))
        say(`  ${id}：核的时候出错了，下次再核。写在 ${join(folder, 'judge.log')}`)
      }
    }
    for (const line of await aside()) say(line)
    if (!write) say('还没有写。看过没问题，在后面加上 --write 再跑一遍。')
    if (wrong) throw new Refused(`有 ${wrong} 份没核完`)

    async function look(row: Row): Promise<{ v: Verdict; made?: FromFile }> {
      const r = await ready(row, await knownOf(sql, github)).catch((e) => {
        throw e instanceof Problem && e.status >= 500 ? new Refused('官方仓库这会儿连不上，下次再核') : e
      })
      if ('is' in r) return { v: r }
      const { made, official: o } = r
      const { base, chapter } = made.entry
      const name = join(dirname(o.path), chapter + '.tas')
      const key = `${chapter} ${base.commit}`
      const files = (lines: string[]) => {
        const f = asPlayed(chapter, lines, o)
        return { ...f.reads, [name]: f.lines }
      }
      if (!officials.has(key)) {
        const ran = await play(c, name, files(o.lines), heard(`官方 ${key}`), caps)
        // Then it is not about the file. Nothing is written down, and the next time it is tried again.
        if ('failed' in ran && ran.failed !== 'cut')
          throw new Refused(
            `连 ${chapter} 的官方版都放不了，是模拟器这边的事。看 ${join(folder, 'judge.log')}`,
          )
        officials.set(key, ran)
      }
      const ran = await play(c, name, files(r.lines), heard(row.id), caps)
      return { v: verdict(chapter, officials.get(key)!, ran, r.says, base.timing, r.had), made }
    }
    /** All of it or nothing. Reviewers decide one after the other, and this counts as one of them. */
    async function change<T>(work: (event: (e: Omit<Event, 'at'>) => string, at: string) => Promise<T>) {
      await sql.query('begin')
      try {
        await sql.query("select pg_advisory_xact_lock(hashtextextended('desk decisions',0))")
        const at = moment(now())
        const out = await work((e) => JSON.stringify({ at, ...e }), at)
        await sql.query('commit')
        return out
      } catch (e) {
        await sql.query('rollback')
        throw e
      }
    }
    async function settle(row: Row, v: Verdict, made?: FromFile) {
      const stale = '刚刚变过，下次再核。'
      return change(async (event) => {
        if (v.is !== 'passed') {
          // The file did not change, so whoever has it open can still decide on it, or send it again.
          const log = event(tried(v, c.version))
          const q = `update atelier_desk.submissions set log=log||$3::jsonb where id=$1 and rev=$2 and stage='waiting'`
          return (await sql.query(q, [row.id, row.rev, log])).rowCount ? '记下原因了，留在待审。' : stale
        }
        // A reviewer may just have let in the same keys.
        if (already(made!.entry.after!, row.chapter, await knownOf(sql, github))) return stale
        if (hold) {
          const q = `update atelier_desk.submissions set log=log||$3::jsonb where id=$1 and rev=$2 and stage='waiting'`
          const log = event({ what: 'passed', sim: c.version })
          return (await sql.query(q, [row.id, row.rev, log])).rowCount ? '等着算快几帧，先不公开。' : stale
        }
        const { rowCount } = await sql.query(
          `update atelier_desk.submissions set stage='listed',listed=now(),played=false,rev=rev+1,log=log||$3::jsonb
           where id=$1 and rev=$2 and stage='waiting'`,
          [row.id, row.rev, event({ what: 'listed', sim: c.version })],
        )
        if (!rowCount) return stale
        await sql.query('update atelier_next.state set rev=rev+1')
        return '进列表了，待实机。'
      })
    }
    async function aside(): Promise<string[]> {
      const line = (r: { id: string; to: string }) => `  ${r.id}：同一个人的 ${r.to} 在同一处省得更多，`
      if (!write) return (await sql.query(ASIDE)).rows.map((r) => line(r) + '会收起来。')
      return change(async (_, at) => {
        const rows = await putAside(sql, at)
        if (rows.length) await sql.query('update atelier_next.state set rev=rev+1')
        return rows.map((r) => line(r) + '收起来了，旧网址跳过去。')
      })
    }
  } finally {
    if (mine) await sql.query("select pg_advisory_unlock(hashtextextended('desk judge',0))").catch(() => {})
    sql.release()
  }
}
