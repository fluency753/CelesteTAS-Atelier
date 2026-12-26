// A second place for the backups: the releases of a private repository, where a job at GitHub makes one every day,
// also when this computer is off (NEXT.md says how). There it goes: `take`, `backup`, `put`.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Pool } from 'pg'
import { hash } from '../server/core.js'
import { Refused } from './next-build.js'
import { inWords, plainly, sums } from './next-copy.js'
import { READER, byUrl, checked, kept, readerSql, roleSql, seesAll, tablesOf } from './next-online.js'

/** Makes the account for it, or gives it a new password, and returns the address with it. As that account it looks
 *  whether everything is there: a table it may not see would be missing in every backup. */
export async function reader(owner: Pool, url: string, trust?: string) {
  const password = randomBytes(24).toString('base64url')
  await owner.query(roleSql(password, '', READER, 3))
  await owner.query(readerSql)
  const own = new URL(url)
  own.username = READER
  own.password = password
  const { db } = byUrl(own.href, 1, trust)
  const all = async (from: Pool) => {
    const sql = await from.connect()
    try {
      await sql.query('begin isolation level repeatable read read only')
      const tables = kept(await tablesOf(sql), false)
      await seesAll(sql, tables)
      await plainly(sql)
      return await sums(sql, tables)
    } finally {
      await sql.query('rollback').catch(() => {})
      sql.release()
    }
  }
  try {
    // Somebody can send something in between the two, so it may take a second look.
    for (let n = 0; ; n++) {
      const [want, have] = [await all(owner), await all(db)]
      const wrong = [...want].filter(([t, { sum }]) => have.get(t)?.sum !== sum).map(([t]) => t)
      if (!wrong.length) return own.href
      if (n === 2) throw new Refused(`新账号读到的和管理账号读到的不一样：${wrong.join('、')}`)
    }
  } finally {
    await db.end()
  }
}

/** The program of GitHub. It knows the repository from GH_REPO, and who it is from GH_TOKEN. */
export type Gh = (...args: string[]) => string
const gh: Gh = (...args) => {
  const { status, stdout, stderr, error } = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 1e8 })
  if (status !== 0)
    throw new Refused(`gh ${args.slice(0, 2).join(' ')}：${(error?.message ?? stderr).trim()}`)
  return stdout
}
function tar(...args: string[]) {
  const { status, stderr, error } = spawnSync('tar', args, { encoding: 'utf8' })
  if (status !== 0) throw new Refused(`tar：${(error?.message ?? stderr).trim()}`)
}
const NAME = /^\d{8}-\d{6}$/
const BOT = 'github-actions[bot]'
type Release = {
  tag_name: string
  draft: boolean
  author: { login: string }
  assets: { name: string; size: number; digest: string | null }[]
}
/** Those that the job put there itself, the oldest first. Nothing else in that repository is ever touched. */
function there(run: Gh) {
  const all = (JSON.parse(run('api', '--paginate', '--slurp', 'repos/{owner}/{repo}/releases?per_page=100')) as Release[][]).flat() // prettier-ignore
  return all
    .filter((r) => !r.draft && NAME.test(r.tag_name) && r.author.login === BOT)
    .sort((a, b) => (a.tag_name < b.tag_name ? -1 : 1))
}

/** Gets the newest one, so that the next backup takes only what is new from the database. */
export function take(folder: string, run = gh) {
  const last = there(run).at(-1)?.tag_name
  if (!last) return '那边还没有备份，这次整个取。'
  if (existsSync(join(folder, last))) return `${last} 已经在这里了。`
  mkdirSync(folder, { recursive: true })
  const at = mkdtempSync(join(tmpdir(), 'atelier-'))
  try {
    run('release', 'download', last, '--pattern', last + '.tar', '--dir', at)
    tar('-xf', join(at, last + '.tar'), '-C', folder)
  } finally {
    rmSync(at, { recursive: true, force: true })
  }
  checked(join(folder, last))
  return `取回来了：${last}`
}

/** Those that may go: thirty days older than the newest, and not the first of their month. */
export function past(names: string[]) {
  const day = (t: string) => Date.UTC(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8)) / 864e5
  const all = [...names].sort()
  return all.filter((t, i) => day(all.at(-1)!) - day(t) >= 30 && all[i - 1]?.slice(0, 6) === t.slice(0, 6))
}

/** Puts the newest one there, looks whether it arrived whole, and only then takes the old ones away. */
export function put(folder: string, run = gh) {
  const name = readdirSync(folder).filter((f) => NAME.test(f)).sort().at(-1) // prettier-ignore
  if (!name) throw new Refused('这里没有备份')
  checked(join(folder, name))
  if (there(run).some((r) => r.tag_name === name)) throw new Refused(`${name} 已经放过了，这次没有新的`)
  const at = mkdtempSync(join(tmpdir(), 'atelier-'))
  try {
    const file = join(at, name + '.tar')
    tar('-cf', file, '-C', resolve(folder), name)
    const body = readFileSync(file)
    run(
      'release',
      'create',
      name,
      file,
      '--title',
      name,
      '--notes',
      '每天一份的备份。里面有真实用户的编号和没公开的稿件。',
    )
    const all = there(run)
    const got = all.find((r) => r.tag_name === name)?.assets.find((a) => a.name === name + '.tar')
    if (got?.size !== body.length || got.digest !== 'sha256:' + hash(body))
      throw new Refused(`${name} 放上去以后和这里的不一样，以前的都没动`)
    const gone = past(all.map((r) => r.tag_name))
    for (const t of gone) run('release', 'delete', t, '--cleanup-tag', '--yes')
    return [
      `放好了：${name}，${inWords(body.length)}，那边一共 ${all.length - gone.length} 份`,
      ...(gone.length ? [`满 30 天的去掉了：${gone.join('、')}`] : []),
    ]
  } finally {
    rmSync(at, { recursive: true, force: true })
  }
}
