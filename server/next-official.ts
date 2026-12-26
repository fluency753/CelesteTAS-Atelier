// The official repository (VampireFlower/CelesteTAS): what each of its files looks like today and how it got
// there. Kept in the database: commits, dates, names, frame counts and room fingerprints. Not kept: the
// files themselves. They are fetched from GitHub by commit when somebody needs them.
import type { Pool } from 'pg'
import {
  DEEP,
  fingerprints,
  flat,
  pathOf,
  readOf,
  roomOf,
  rooms,
  signature,
  split,
  times,
  type FileRooms,
  type Fingerprint,
  type History,
  type Kind,
  type Reads,
  type Update,
} from '../next/core.js'
import { baseline, type Baseline } from '../next/baselines.js'
import { CHAPTERS } from '../next/chapters.js'
import { Problem, check, hash } from './core.js'

export { CHAPTERS }
export const REPOSITORY = 'VampireFlower/CelesteTAS'
const HOUR = 3600e3
const TIMEOUT = 8000

/** The day here, and in `Now`, is for reading the table. The exact time of a commit is in the history. */
export type Step = [day: string, who: string, frames: number, change: number, commit: string]
export type Now = {
  commit: string
  path: string
  reads: string[]
  /** Hash of the file, and of each file it reads. Tells whether two versions are the same text. */
  text: string
  date: string
  who: string
  kind: Kind
  frames: number
  time: string
  sig: string
  /** Room, fingerprint, and where it sits: file, first line after the label, number of lines. */
  rooms: [id: string, hash: string, file: string, line: number, length: number][]
  /** Its labels that are not rooms, in small letters, and the room each is in. A whole run can stop at one. */
  labels?: Record<string, number>
  /** For a whole run: the files it plays one after the other, and from where to where. */
  parts?: [path: string, from: string, to: string][]
}
export type Official = { now: Now; steps: Step[]; history: History }
export type Commit = { commit: string; path: string; date: string; who: string }
export type Text = { lines: string[]; reads: Reads }

/** Credit goes to the name in the title. The bot that updates files in bulk is nobody. */
export function credit(title: string, author: string) {
  const from = / from (.+)$/.exec(title)?.[1]
  // "from any%", "from 3A" and "from comment time to FileTime" say where it was taken from, not who did it.
  const other = /%|^\d[A-D]?\b|\b(?:to|days|faster|latest|improvements)\b/.test(from?.split(',')[0] ?? '')
  const name = other ? '' : (from ?? '')
  return name.replace(/\bme\b/, author) || (/tracker/.test(author) ? '' : author)
}
/** The files that a file asks for with `Read`. Without a path it lies next to the chapters. */
export const readsOf = (lines: string[], path = '') => [
  ...new Set(lines.flatMap((l) => readOf(l)?.[0] ?? []).map((name) => pathOf(name, path))),
]
/** A file with everything it reads. `get` returns null for a file that is not there. `alone`: only its own
 *  lines. A whole run reads half of the repository, and those files have records of their own. */
export async function gather(path: string, get: (path: string) => Promise<string | null>, alone = false) {
  const main = await get(path)
  if (main === null) return null
  const reads: Reads = {}
  let next = alone ? [] : readsOf(split(main), path)
  for (let depth = 0; next.length && depth < DEEP; depth++) {
    const found = await Promise.all(next.map(async (file) => [file, await get(file)] as const))
    for (const [file, text] of found) if (text !== null) reads[file] = split(text)
    const more = found.flatMap(([file, text]) => (text ? readsOf(split(text), file) : []))
    next = [...new Set(more)].filter((file) => !(file in reads))
  }
  return { lines: split(main), reads } satisfies Text
}
export const textKey = (t: Text) =>
  [
    t.lines,
    ...Object.keys(t.reads)
      .sort()
      .map((k) => t.reads[k]),
  ]
    .map((lines) => hash(lines.join('\n')).slice(0, 12))
    .join('-')

/** Whether only its own lines are looked at. */
export const isAlone = (b: Baseline) => b.kind === 'full'

/** The record of a file with one more version. */
export function advance(before: Official | null, version: Commit, text: Text): Official {
  const lines = flat(text.lines, text.reads, version.path)
  const found = rooms(lines)
  const all = times(text.lines)
  const kind: Kind = all['文件计时']
    ? '文件计时'
    : all['章节计时']
      ? '章节计时'
      : (before?.now.kind ?? '章节计时')
  const timing = all[kind] ?? null
  // A file saved without its timing line keeps the time it had.
  const shown = timing ?? (before?.now.kind === kind ? before.now : null)
  const history: History = { h: [...(before?.history.h ?? [])], v: [...(before?.history.v ?? [])] }
  const index = new Map(history.h.map((k, i) => [k, i]))
  const list = found.map((r) => {
    const key = r.id + '|' + r.h
    if (!index.has(key)) index.set(key, history.h.push(key) - 1)
    return index.get(key)!
  })
  const key = textKey(text)
  history.v.push([version.date, version.who, timing?.frames ?? null, version.commit, version.path, list, key])
  const steps = before?.now.kind === kind ? [...before.steps] : []
  const previous = steps[steps.length - 1]
  if (timing && timing.frames !== previous?.[2])
    steps.push([
      version.date.slice(0, 10),
      version.who ||
        namesSince(history, previous?.[4]) ||
        (Object.keys(text.reads).length && previous?.[1]) ||
        '',
      timing.frames,
      previous ? timing.frames - previous[2] : 0,
      version.commit,
    ])
  const marks = fingerprints(found)
  const labels: Record<string, number> = {}
  found.forEach((r, n) => {
    for (const [text, file] of r.at.map((i) => lines[i])) {
      const name = /^#\s*([\w-]+)$/.exec(text.trim())?.[1].toLowerCase()
      if (name && file === version.path) labels[name] ??= n
    }
  })
  const parts = text.lines.flatMap((l): [string, string, string][] => {
    const [name, from = '', to = ''] = readOf(l) ?? []
    const path = name && pathOf(name, version.path)
    return path && !(path in text.reads) ? [[path, from, to]] : []
  })
  return {
    now: {
      commit: version.commit,
      path: version.path,
      reads: Object.keys(text.reads).sort(),
      text: key,
      date: version.date.slice(0, 10),
      who: version.who,
      kind,
      frames: shown?.frames ?? 0,
      time: shown?.time ?? '',
      sig: signature(marks),
      rooms: found.map((r) => [r.id, r.h, r.file, r.line, r.raw.length]),
      ...(Object.keys(labels).length > 0 && { labels }),
      ...(parts.length > 0 && { parts }),
    },
    steps,
    history,
  }
}
/** A file that reads another one gets its timing from a later commit, by the bot: name the people in between. */
function namesSince(history: History, commit?: string) {
  const from = commit ? history.v.findIndex((v) => v[3] === commit) + 1 : history.v.length
  // Reformatting a file saves nothing: only versions that press something else count.
  const played = history.v.filter((v, i) => i >= from && v[5].join() !== history.v[i - 1]?.[5].join())
  return [...new Set(played.map((v) => v[1]))].filter(Boolean).join('、')
}
export const roomsNow = (now: Pick<Now, 'rooms'>): Fingerprint[] => now.rooms.map(([id, h]) => [id, h])
/** What tells it apart from the other files. */
export const fileRooms = (id: string, now: Pick<Now, 'path' | 'reads' | 'rooms'>): FileRooms => ({
  ...{ id, path: now.path, reads: now.reads, rooms: roomsNow(now) },
  elsewhere: now.rooms.flatMap(([, , file], i) => (file === now.path ? [] : [i])),
})
export const roomsAt = (o: Pick<Official, 'history'>, version: number): Fingerprint[] =>
  o.history.v[version][5].map((k) => roomOf(o.history.h[k]))
/** Everything the official file did after one of its versions. */
export function updatesSince(o: Pick<Official, 'history'>, version: number): Update[] {
  const out: Update[] = []
  for (let i = version + 1; i < o.history.v.length; i++) {
    const [date, who, frames, commit, , list] = o.history.v[i]
    const was = new Set(o.history.v[i - 1][5])
    out.push({
      date: moment(date),
      who,
      commit,
      d: frames !== null && o.history.v[i - 1][2] !== null ? frames - o.history.v[i - 1][2]! : 0,
      rooms: list.filter((k) => !was.has(k)).map((k) => roomOf(o.history.h[k])[0]),
    })
  }
  return out
}
/** Which version of the official file a text is, newest first. -1 when it is none of them. */
export const versionOf = (o: Pick<Official, 'history'>, text: string) =>
  o.history.v.findLastIndex((v) => v[6] === text)

/* ---------- GitHub ---------- */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export const encode = (path: string) => path.split('/').map(encodeURIComponent).join('/')
async function get(fetcher: Fetch, url: string, init: RequestInit = {}) {
  const res = await fetcher(url, {
    ...init,
    headers: { 'User-Agent': 'CelesteTAS-Atelier', ...init.headers },
    signal: AbortSignal.timeout(TIMEOUT),
  })
  if (res.status === 404) return null
  if (!res.ok) throw Error(`GitHub answered ${res.status}`)
  return res
}
/** One official file at one commit. */
export async function officialFile(fetcher: Fetch, commit: string, path: string) {
  const res = await get(fetcher, `https://raw.githubusercontent.com/${REPOSITORY}/${commit}/${encode(path)}`)
  return res ? res.text() : null
}
/** The newest commit. This address has no hourly limit, unlike the API. */
async function head(fetcher: Fetch) {
  const url = `https://github.com/${REPOSITORY}.git/info/refs?service=git-upload-pack`
  const body = await (await get(fetcher, url))?.text()
  const sha = /([0-9a-f]{40}) HEAD/.exec(body ?? '')?.[1]
  if (!sha) throw Error('GitHub did not say what the newest commit is')
  return sha
}
/** GitHub answers in UTC, where an evening in America is already tomorrow. */
const eastern = (iso: string) =>
  new Date(iso).toLocaleString('sv-SE', { timeZone: 'America/New_York' }).replace(' ', 'T')
/** The time of a commit in UTC. Git writes an offset behind it. Without one it comes from `eastern`. */
export function moment(date: string) {
  const short = (at: number) => new Date(at).toISOString().slice(0, 19) + 'Z'
  if (/(Z|[+-]\d\d:\d\d)$/.test(date)) return short(Date.parse(date))
  const behind = (at: number) => at - Date.parse(eastern(short(at)) + 'Z')
  const wall = Date.parse(date + 'Z')
  // Twice, in case the clocks were changed in between.
  return short(wall + behind(wall + behind(wall)))
}
/** In the head of a mail anything but plain letters is written like =?UTF-8?q?Cl=C3=A9ment?=. */
const plain = (s: string) =>
  s
    .replace(/\?= =\?utf-8\?q\?/gi, '')
    .replace(/=\?utf-8\?q\?(.*?)\?=/gi, (_, q: string) =>
      decodeURIComponent(q.replace(/_/g, ' ').replace(/%/g, '%25').replace(/=/g, '%')),
    )
type Change = Omit<Commit, 'path'> & { files: string[] }
/** Every commit after one up to another, the oldest first, with the files it touched. All of it is one answer,
 *  and unlike the API it does not run out after some questions an hour. Merges are not in it: what they bring
 *  has commits of its own. null: GitHub cannot say, or not all of it. */
async function between(fetcher: Fetch, from: string, to: string): Promise<Change[] | null> {
  const res = await get(fetcher, `https://github.com/${REPOSITORY}/compare/${from}...${to}.patch`)
  if (!res) return null
  // Written as mails, one for each commit.
  const mails = (await res.text()).split(/^(?=From [0-9a-f]{40} )/m).filter((m) => m.startsWith('From '))
  let left = 1
  const list = mails.map((mail) => {
    const head = mail.slice(0, mail.indexOf('\n\n')).replace(/\n[ \t]+/g, ' ')
    const field = (name: string) => plain(new RegExp(`^${name}: (.*)$`, 'm').exec(head)?.[1] ?? '')
    const author = field('From').replace(/ *<[^<>]*>$/, '')
    const [number, n = 1, of = 1] = /^\[PATCH(?: (\d+)\/(\d+))?\] /.exec(field('Subject')) ?? ['']
    left = +of - +n
    const touched = mail.matchAll(/^(?:diff --git a\/(.+) b\/\1|rename (?:from|to) (.+))$/gm)
    return {
      commit: mail.slice(5, 45),
      date: eastern(new Date(field('Date')).toISOString()),
      who: credit(field('Subject').slice(number.length), author.replace(/^"(.*)"$/, '$1')),
      files: [...new Set([...touched].map((m) => m[1] ?? m[2]))],
    }
  })
  return left ? null : list
}

/** The record of a file with what these commits did to it, or null when that is nothing. */
async function catchUp(
  b: Baseline,
  before: Official,
  commits: Change[],
  at: string,
  read: (commit: string, path: string) => Promise<string | null>,
) {
  const textAt = (commit: string) => gather(b.path, (p) => read(commit, p), isAlone(b))
  const known = new Set(before.history.v.map((v) => v[3]))
  let record = before
  for (const { files, ...c } of commits) {
    if (known.has(c.commit) || ![b.path, ...record.now.reads].some((f) => files.includes(f))) continue
    const text = await textAt(c.commit)
    if (text) record = advance(record, { ...c, path: b.path }, text)
  }
  const now = await textAt(at)
  if (!now) throw Error(`${b.path} is gone from the official repository`)
  // Whatever the list of commits says, what the site calls the official version is the file of today.
  if (record.now.text !== textKey(now)) {
    const today = eastern(new Date().toISOString())
    record = advance(record, { commit: at, path: b.path, date: today, who: '' }, now)
  }
  return record === before ? null : record
}

/* ---------- once an hour, when somebody opens the site ---------- */
export type State = { rev: number; checked: string | null; head: string | null; error: string | null }
/** Looks at GitHub if the last look is an hour old, or if it has to be `now`. Returns whether anything on the
 *  site changed. */
export async function checkOfficial(pool: Pool, fetcher: Fetch = fetch, now = false) {
  const turn = (
    await pool.query(
      `update atelier_next.state set tried=now() where $2 or
       (checked is null or checked<now()-$1*interval '1 ms') and (tried is null or tried<now()-interval '5 minutes')
       returning head`,
      [HOUR, now],
    )
  ).rows[0] as { head: string | null } | undefined
  if (!turn) return false
  try {
    const at = await head(fetcher)
    const changed: [string, Official][] = []
    let failed: unknown
    if (at !== turn.head) {
      const commits = turn.head ? await between(fetcher, turn.head, at) : null
      const touched = commits && new Set(commits.flatMap((c) => c.files))
      const texts = new Map<string, Promise<string | null>>()
      const read = (commit: string, path: string) => {
        // What none of these commits touched is the same in all of them.
        const key = `${touched?.has(path) === false ? at : commit}/${path}`
        const found = texts.get(key) ?? officialFile(fetcher, key.slice(0, 40), path)
        texts.set(key, found)
        return found
      }
      const all = await pool.query<{ id: string; reads: string[] }>(
        "select chapter as id,now->'reads' as reads from atelier_next.official",
      )
      const due = all.rows.filter(({ id, reads }) => {
        const b = baseline(id)
        return b && (!touched || [b.path, ...reads].some((f) => touched.has(f)))
      })
      const { rows } = await pool.query<Official & { chapter: string }>(
        'select chapter,now,steps,history from atelier_next.official where chapter=any($1)',
        [due.map((r) => r.id)],
      )
      await Promise.all(
        rows.map(async ({ chapter, ...before }) => {
          try {
            const after = await catchUp(baseline(chapter)!, before, commits ?? [], at, read)
            if (after) changed.push([chapter, after])
          } catch (e) {
            failed = e // One file that cannot be read does not hold up the others.
          }
        }),
      )
    }
    const db = await pool.connect()
    try {
      await db.query('begin')
      const { rows } = await db.query('select head from atelier_next.state for update')
      if (rows[0].head !== turn.head) {
        // Somebody else looked in the meantime, and may have seen more.
        await db.query('rollback')
        return true
      }
      for (const [chapter, o] of changed) await saveOfficial(db, chapter, o)
      await db.query('update atelier_next.state set rev=rev+$1', [changed.length ? 1 : 0])
      if (!failed) await db.query('update atelier_next.state set checked=now(),head=$1,error=null', [at])
      await db.query('commit')
    } catch (e) {
      await db.query('rollback')
      throw e
    } finally {
      db.release()
    }
    if (failed) throw failed
    return changed.length > 0
  } catch (e) {
    // The page keeps saying when the last good look was. The next visitor tries again.
    await pool.query('update atelier_next.state set error=$1', [
      String((e as Error).message ?? e).slice(0, 300),
    ])
    return false
  }
}
export async function saveOfficial(
  db: { query: (sql: string, values: unknown[]) => Promise<unknown> },
  chapter: string,
  o: Official,
) {
  check(baseline(chapter)?.id === chapter, 'UNKNOWN_CHAPTER')
  await db.query(
    `insert into atelier_next.official(chapter,now,steps,history) values ($1,$2,$3,$4)
     on conflict(chapter) do update set now=excluded.now,steps=excluded.steps,history=excluded.history`,
    [chapter, JSON.stringify(o.now), JSON.stringify(o.steps), JSON.stringify(o.history)],
  )
}
/** A chapter's official text at a commit the site knows. Any other address is refused. */
export async function officialText(fetcher: Fetch, o: Pick<Official, 'history'>, commit: string) {
  const version = o.history.v.find((v) => v[3] === commit)
  check(version, 'NOT_FOUND', 404)
  const text = await gather(version[4], (p) => officialFile(fetcher, commit, p)).catch(() => {
    throw new Problem('GITHUB_UNAVAILABLE', 502)
  })
  check(text, 'NOT_FOUND', 404)
  return { path: version[4], ...text }
}
