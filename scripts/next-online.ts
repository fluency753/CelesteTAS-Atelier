// The database the public site uses. Its password stays with the site: this computer gets an account of
// its own, which can read the old tables and write only the new ones. What visitors sent in it can read
// and move along, no more. Before a write all of it is copied here and the copy is restored once, to know
// that it works.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import pg from 'pg'
import { CA } from '../server/ca.js'
import { hash, now } from '../server/core.js'
import { DB, Pool, pool, reach } from '../server/store.js'
import { Away, Refused } from './next-build.js'
import { counter, follow, inWords, plainly, sums, type Of, type Sum } from './next-copy.js'
import { local, migrate } from './local.js'

export const ACCOUNT = 'atelier_sync'
const beside = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** At Supabase, where `host` is filled in once one has answered, or anywhere else (see next-move.ts). */
type Online = { ref: string; region: string; password: string; host?: string }
type Elsewhere = { url: string }

/** What PostgreSQL keeps instead of a password. This is what gets pasted, never the password. */
export function verifier(password: string, salt = randomBytes(16), rounds = 4096) {
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256')
  const sign = (text: string) => createHmac('sha256', salted).update(text).digest()
  const stored = createHash('sha256').update(sign('Client Key')).digest('base64')
  const server = sign('Server Key').toString('base64')
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${stored}:${server}`
}

/** The account itself, for somebody who may make accounts. */
export const roleSql = (password: string, more = '', name = ACCOUNT, most = 10) => `do $$ begin
  if not exists (select 1 from pg_roles where rolname='${name}') then create role ${name}; end if;
end $$;
alter role ${name} with login ${more}connection limit ${most} password '${verifier(password)}';`
/** What it may do, for the owner of the tables. The migrations of what visitors send in say more. */
export const grantSql = `grant usage on schema atelier, atelier_next to ${ACCOUNT};
grant select on all tables in schema atelier to ${ACCOUNT};
grant select, insert, update, delete on all tables in schema atelier_next to ${ACCOUNT};`
/** Row security is on for the new tables. Where nobody can be let past all of it (bypassrls), a rule on
 *  every table lets this account past. It still may not do more than it was granted. */
export const policySql = `do $$ declare t record; begin
  for t in select schemaname as s,tablename as n from pg_tables where schemaname like 'atelier\\_%' loop
    execute format('drop policy if exists ${ACCOUNT} on %I.%I', t.s, t.n);
    execute format('create policy ${ACCOUNT} on %I.%I to ${ACCOUNT} using (true) with check (true)', t.s, t.n);
  end loop;
end $$;`
export const accountSql = (
  password: string,
) => `-- For Supabase: SQL Editor, paste, Run. Running it again does no harm.
-- 1. The new tables. Nothing in schema atelier is changed.
${beside('../migrations/002-next.sql').trim()}

-- 2. An account that reads the old tables and writes only the new ones. The old tables have row security
--    on and no policy, so without bypassrls it would see them empty.
${roleSql(password, 'bypassrls ')}
${grantSql}

-- 3. What visitors send in, and the archive of the old site. These come after the account, because they
--    also say what that may do there.
${beside('../migrations/003-desk.sql').trim()}

${beside('../migrations/004-archive.sql').trim()}

${SINCE.map((file) => beside('../migrations/' + file).trim()).join('\n\n')}

-- 4. What came of it. old_tables is 16 and can_write_old is 0.
select count(*) filter (where schemaname='atelier') as old_tables,
  count(*) filter (where schemaname='atelier' and
    has_table_privilege('${ACCOUNT}', schemaname||'.'||tablename, 'insert,update,delete,truncate')) as can_write_old,
  count(*) filter (where schemaname='atelier_next') as new_tables
from pg_tables where schemaname in ('atelier','atelier_next');
`

/** Makes up a password, keeps it on this computer, and writes the SQL that lets it in. Asked again it
 *  keeps the password, unless `renew` says that the old one is no longer secret. */
export function account(folder: string, ref: string, region: string, renew = false) {
  if (!/^[a-z]{20}$/.test(ref) || !/^[a-z]+-[a-z]+-\d$/.test(region))
    throw new Refused('要写明 Supabase 的项目编号和地区，比如 account abcdefghijklmnopqrst eu-west-1')
  mkdirSync(folder, { recursive: true })
  const secret = join(folder, 'online.json')
  const had = existsSync(secret) ? (JSON.parse(readFileSync(secret, 'utf8')) as Online) : undefined
  const same = had?.ref === ref ? had : undefined
  const password = same && !renew ? same.password : randomBytes(24).toString('hex')
  writeFileSync(secret, JSON.stringify({ ...same, ref, region, password }), { mode: 0o600 })
  const file = join(folder, 'account.sql')
  const sql = accountSql(password)
  writeFileSync(file, sql)
  return { sql, file, secret }
}

/** How much has come in over all connections of a pool. */
function counted(db: pg.Pool) {
  const each: ReturnType<typeof counter>[] = []
  db.on('connect', (sql) => void each.push(counter(sql)))
  return () => each.reduce((n, c) => n + c.bytes(), 0)
}
/** Connects as that account. The project's own host has no IPv4 address, its poolers do. */
export async function online(folder: string) {
  if (process.env.DATABASE_URL) {
    const db = pool(process.env.DATABASE_URL)
    return { db, where: `线上库（${new URL(process.env.DATABASE_URL).hostname}）`, took: counted(db) }
  }
  const at = join(folder, 'online.json')
  if (!existsSync(at)) throw new Refused('这台电脑还没有线上库的账号。先跑 npm run next -- account')
  const to = JSON.parse(readFileSync(at, 'utf8')) as Online | Elsewhere
  if ('url' in to) {
    const { db } = byUrl(to.url, 2, trusted(folder))
    const took = counted(db)
    try {
      await db.query('select 1')
    } catch (e) {
      await db.end()
      throw new Away(`连不上线上库：${(e as Error).message}`)
    }
    return { db, where: `线上库（${new URL(to.url).hostname}）`, took }
  }
  const hosts = to.host
    ? [to.host]
    : ['aws-1', 'aws-0'].map((cluster) => `${cluster}-${to.region}.pooler.supabase.com`)
  let last = ''
  for (const host of hosts) {
    const db = new pg.Pool({
      host,
      port: 5432,
      user: `${ACCOUNT}.${to.ref}`,
      password: to.password,
      database: 'postgres',
      ssl: { ca: beside('supabase-ca.crt') },
      max: 4,
      connectionTimeoutMillis: 10000,
      allowExitOnIdle: true,
    })
    db.on('error', () => {})
    const took = counted(db)
    try {
      await db.query('select 1')
      if (!to.host) writeFileSync(at, JSON.stringify({ ...to, host }), { mode: 0o600 })
      return { db, where: `线上库（${host}）`, took }
    } catch (e) {
      await db.end()
      last = e instanceof Error ? e.message : String(e)
      if (/password authentication/i.test(last)) break
    }
  }
  throw new Away(`连不上线上库：${last}。account.sql 贴进 Supabase 跑过了吗？`)
}

/** The way to the database as its administrator. The move left it here. */
export function ownerUrl(folder: string, none: string): string {
  const at = join(folder, 'db.json')
  if (!existsSync(at)) throw new Refused(none)
  return JSON.parse(readFileSync(at, 'utf8')).url
}
/** As the administrator, for the little that the account of this computer may not do. */
export const asOwner = (folder: string, none: string) => byUrl(ownerUrl(folder, none), 1, trusted(folder)).db
/** These came after the move. Each of them only adds what is not there yet. */
export const SINCE = ['005-people.sql', '006-drawn.sql', '007-words.sql', '008-sent.sql']
/** Makes the tables of a migration that came after the move, as the administrator, whose address the move left
 *  here. Whoever has no such file lets the migration run elsewhere. */
export async function addTables(folder: string, migration: string) {
  const db = asOwner(folder, `这个库里还没有这张表。先用管理账号跑一次 migrations/${migration}`)
  try {
    await db.query(beside('../migrations/' + migration))
    await db.query(policySql)
    await db.query(readerSql)
  } finally {
    await db.end()
  }
}

/** The certificate that came with a database lies beside the way to it. */
export const trusted = (folder: string) =>
  existsSync(join(folder, 'ca.pem')) ? readFileSync(join(folder, 'ca.pem'), 'utf8') : undefined
/** A database by its address. On the way to one that is not on this computer all of it is encrypted, and the
 *  certificate has to be the right one: a backup has real accounts in it. */
export function byUrl(url = '', max = 4, trust = [beside('supabase-ca.crt'), CA].join('\n')) {
  if (!URL.canParse(url)) throw new Refused('先把新库的连接串放进环境变量 DATABASE_URL')
  const { username, host, hostname, searchParams } = new URL(url)
  const near = ['127.0.0.1', 'localhost'].includes(hostname) && !searchParams.has('sslmode')
  const db = new Pool({
    ...reach(url, trust),
    ...(!near && { ssl: { ca: trust } }),
    max,
    connectionTimeoutMillis: 10000,
    allowExitOnIdle: true,
  })
  db.on('error', () => {})
  return { db, where: `${username}@${host}` }
}

/** The tables of the old site, each before the ones that point to it. Accounts, programs, who is signed in and
 *  what was done to an account are still there. The others are empty where the site runs today. */
export const OLD = {
  accounts: '账号',
  agents: '代理',
  tokens: '登录凭证',
  projects: '章节',
  blobs: '底稿原文',
  baselines: '底稿',
  opportunities: '机会',
  candidates: '改法',
  reviews: '评价',
  activities: '动态',
  events: '操作记录',
  imports: '导入记录',
}
const OLD_TABLES = Object.keys(OLD) as (keyof typeof OLD)[]
/** The tables of the new site, each before the ones that point to it, those with what visitors sent in, and
 *  the archive of the old site. Each part has a folder in the backup, and its schema is called after it. Not
 *  atelier_desk.drawn: that can be made again, and the next sync empties it. */
export const NEW = {
  next: {
    state: '状态',
    official: '官方历史',
    chapters: '各章',
    entries: '优化点',
    files: '.tas 文件',
    tracks: '路线',
    track_rooms: '路线，按房间',
    maps: '房间图',
    syncs: '同步记录',
    words: '说明的英文',
  } as Record<string, string>,
  desk: {
    state: '总开关',
    submissions: '交来的东西',
    names: '署名是谁的',
    keepers: '站长',
    asks: '当管理员的申请',
  } as Record<string, string>,
  archive: { files: '旧版归档' } as Record<string, string>,
}
type Part = keyof typeof NEW
const PARTS = Object.keys(NEW) as Part[]
type Tables = [part: Part, tables: string[]][]
/** An account that reads what goes into a backup and nothing else, for the one that is made far from here (see
 *  next-vault.ts). Where there is none this does nothing. */
export const READER = 'atelier_backup'
export const readerSql = `do $$ declare t record; begin
  if not exists(select from pg_roles where rolname='${READER}') then return; end if;
  alter role ${READER} set default_transaction_read_only=on;
  grant usage on schema atelier, atelier_next, atelier_desk, atelier_archive to ${READER};
  for t in select schemaname as s,tablename as n from pg_tables where schemaname||'.'||tablename=any('{${[
    ...OLD_TABLES.filter((t) => t !== 'tokens').map((t) => 'atelier.' + t),
    ...PARTS.flatMap((part) => Object.keys(NEW[part]).map((t) => `atelier_${part}.${t}`)),
  ]}}') loop
    execute format('grant select on %I.%I to ${READER}', t.s, t.n);
    execute format('drop policy if exists ${READER} on %I.%I', t.s, t.n);
    execute format('create policy ${READER} on %I.%I for select to ${READER} using (true)', t.s, t.n);
  end loop;
end $$;`
/** Those a database has. The later ones may be missing. */
export async function tablesOf(sql: pg.PoolClient): Promise<Tables> {
  const { rows } = await sql.query<{ t: string }>(
    "select schemaname||'.'||tablename as t from pg_tables where schemaname like 'atelier\\_%'",
  )
  const has = new Set(rows.map((r) => r.t))
  return PARTS.map((part): Tables[number] => [
    part,
    Object.keys(NEW[part]).filter((t) => has.has(`atelier_${part}.${t}`)),
  ]).filter(([, tables]) => tables.length)
}
/** Where row security is on and has no rule for this account, a table looks empty, and the backup would be too. */
export async function seesAll(sql: pg.PoolClient, all: Of[]) {
  const { rows } = await sql.query<{ t: string }>(
    `select t from unnest($1::text[]) t where row_security_active(t) and not exists(
       select from pg_policy p where p.polrelid=t::regclass and p.polcmd in ('*','r') and p.polpermissive
         and pg_get_expr(p.polqual,p.polrelid)='true'
         and p.polroles && array[0,(select oid from pg_roles where rolname=current_user)]::oid[])`,
    [all.map(({ table }) => table)],
  )
  if (rows.length)
    throw new Refused(`这个账号看不全这几张表，不能拿它做备份：${rows.map((r) => r.t).join('、')}`)
}
const fileOf = (dir: string, part: Part, table: string) => join(dir, part, table + '.jsonl.gz')
/** Copies every row of a table to a file, the way the database writes it as JSON. */
async function copy(sql: pg.PoolClient, table: string, file: string) {
  await plainly(sql)
  const { rows } = await sql.query<{ line: string }>(`select row_to_json(t)::text as line from ${table} t`)
  const lines = rows.map((r) => r.line).sort()
  writeFileSync(file, gzipSync(lines.join('\n')), { mode: 0o600 })
}
const linesIn = (file: string) => gunzipSync(readFileSync(file)).toString().split('\n').filter(Boolean)

/** A backup is whole when it has this, and every file is what it says here. */
const MANIFEST = 'manifest.json'
const FORMATS = ['atelier.backup/1', 'atelier.backup/2'] as const
type Manifest = { format: (typeof FORMATS)[number]; files: { path: string; bytes: number; sha256: string }[] }
/** The last thing that is written. */
function seal(dir: string) {
  const all = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.gz')).sort()
  const files = all.map((f) => {
    const body = readFileSync(join(dir, f))
    return { path: f.replaceAll('\\', '/'), bytes: body.length, sha256: hash(body) }
  })
  const manifest = { format: FORMATS[1], time: now(), files }
  writeFileSync(join(dir, MANIFEST), JSON.stringify(manifest, null, 2), { mode: 0o600 })
}
/** Reads what is in it. The first format is from when the old code was still there: it lists only the files of
 *  the old tables, and those have only what is in `d`. */
export function checked(dir: string) {
  const { format, files } = JSON.parse(readFileSync(join(dir, MANIFEST), 'utf8')) as Manifest
  if (!FORMATS.includes(format)) throw new Refused(`不认识这种备份：${format}`)
  for (const { path, bytes, sha256 } of files) {
    const fine = /^[\w-]+(\/[\w-]+)?(\.\w+)+$/.test(path) && existsSync(join(dir, path))
    const body = fine ? readFileSync(join(dir, path)) : undefined
    if (body?.length !== bytes || hash(body) !== sha256)
      throw new Refused(`这份备份不完整，或者后来改过：${path}`)
  }
  return { first: format === FORMATS[0] }
}

/** Puts the old tables into a database that has nothing yet but what the migrations put there. */
async function putOld(sql: pg.PoolClient, dir: string, first: boolean) {
  for (const t of OLD_TABLES) {
    const file = join(dir, t + '.jsonl.gz')
    // Who is signed in is only in a backup that was made to move the site.
    if (t === 'tokens' && !existsSync(file)) continue
    let rows = linesIn(file)
    if (first && rows.length && (t === 'blobs' || t === 'candidates'))
      throw new Refused(
        '这份备份是搬家以前的，里面有旧版的内容。要用标签 old-site 那时候的代码恢复，见 NEXT.md',
      )
    if (first && t !== 'tokens') rows = rows.map((d) => `{"id":${JSON.stringify(JSON.parse(d).id)},"d":${d}}`)
    // What the database works out by itself is left out.
    const { columns } = (
      await sql.query<{ columns: string }>(
        `select string_agg(attname,',' order by attnum) as columns from pg_attribute
         where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated=''`,
        ['atelier.' + t],
      )
    ).rows[0]
    for (let i = 0; i < rows.length; i += 500)
      await sql.query(
        `insert into atelier.${t}(${columns})
         select ${columns} from json_populate_recordset(null::atelier.${t},$1::json)
         on conflict(id) do update set d=excluded.d`,
        [`[${rows.slice(i, i + 500).join(',')}]`],
      )
  }
}

/** The records of the syncs are numbered by a counter, and a new database starts again at 1. The public one
 *  gave out these numbers itself, so its counter is ahead, and the account may not move it. */
export const countOn = (sql: pg.PoolClient) =>
  sql.query(`select setval(c::regclass,(select coalesce(max(id),0)+1 from atelier_next.syncs),false)
    from pg_get_serial_sequence('atelier_next.syncs','id') c where has_sequence_privilege(c,'update')`)
/** Makes the tables of one part what they were in that backup. The other part is not touched. */
export async function putBack(db: pg.Pool, dir: string, part: Part = 'next', isNew = false) {
  const { first } = checked(dir)
  // A table that came later than the backup is not in there, and stays as it is. The first format does not say
  // what it has: those are the only ones that can be missing.
  const later = ['names', 'keepers', 'asks', 'words']
  const all = Object.keys(NEW[part])
    .filter((table) => existsSync(fileOf(dir, part, table)) || (first && !later.includes(table)))
    .map((table) => ({ table, rows: linesIn(fileOf(dir, part, table)) }))
  const sql = await db.connect()
  try {
    await sql.query('begin')
    const { rev } = (await sql.query('select rev from atelier_next.state for update')).rows[0]
    for (const { table } of [...all].reverse()) await sql.query(`delete from atelier_${part}.${table}`)
    for (const { table, rows } of all)
      for (let i = 0; i < rows.length; i += 500)
        await sql.query(
          `insert into atelier_${part}.${table} overriding system value
           select * from json_populate_recordset(null::atelier_${part}.${table},$1::json)`,
          [`[${rows.slice(i, i + 500).join(',')}]`],
        )
    if (part === 'next') await countOn(sql)
    // The number of a state is never used twice: pages are kept under it.
    if (!isNew && (rev || part === 'desk'))
      await sql.query('update atelier_next.state set rev=greatest(rev,$1::int)+1', [rev])
    await sql.query('commit')
  } catch (e) {
    await sql.query('rollback')
    throw e
  } finally {
    sql.release()
  }
  return all.map(({ table, rows }) => `  ${NEW[part][table]}：${rows.length}`)
}

/** Makes a new, empty database what the public one was: the old tables, the new ones, and what visitors
 *  sent in. Every backup is tried with this. */
export async function fill(db: pg.Pool, dir: string) {
  // The migrations fill these two by themselves.
  const { rows: there } = await db.query(`select schemaname||'.'||tablename as t from pg_tables
    where schemaname in ('atelier','atelier_next','atelier_desk','atelier_archive')
      and tablename not in ('state','projects')`)
  for (const { t } of there)
    if ((await db.query(`select from ${t} limit 1`)).rowCount)
      throw new Refused('这个库里已经有东西，没有动它。要换成一个全新的空库')
  const { first } = checked(dir)
  const all = new DB(db)
  await migrate(all)
  await all.work((sql) => putOld(sql, dir, first))
  const said: string[] = []
  // Older backups do not have all of them.
  for (const part of PARTS)
    if (existsSync(join(dir, part))) said.push(...(await putBack(db, dir, part, true)))
  return said
}

/** The rows a backup has. */
export const kept = (parts: Tables, tokens: boolean): Of[] => [
  ...OLD_TABLES.filter((t) => tokens || t !== 'tokens').map((t) => ({ table: 'atelier.' + t })),
  ...parts.flatMap(([part, tables]) => tables.map((t) => ({ table: `atelier_${part}.${t}` }))),
]
/** Fills the first of these databases that will take it with the newest backup that is whole. */
async function newest(folder: string, empty: () => Promise<pg.Pool>) {
  const all = readdirSync(folder).filter((f) => /^\d{8}-\d{6}$/.test(f))
  for (const name of all.sort().reverse().slice(0, 5)) {
    const db = await empty()
    try {
      await fill(db, join(folder, name))
      return { db, name }
    } catch {
      // One that was cut off, or that somebody changed. The one before it does as well.
    }
  }
  const db = await empty()
  await migrate(new DB(db))
  return { db, name: '' }
}

/** Copies the tables to a new folder here, restores the copy into an empty database and compares. The copy is
 *  whole, but only what the newest one here does not have comes from there. `tokens`: nobody has to sign in
 *  again where it is restored. */
export async function keep(
  db: pg.Pool,
  folder: string,
  say: (s: string) => void,
  port = 55683,
  tokens = false,
) {
  mkdirSync(folder, { recursive: true })
  const dir = join(folder, new Date().toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-'))
  const env = await local(port)
  const others: pg.Pool[] = []
  try {
    const was = await newest(folder, async () => {
      const name = 'copy' + others.length
      await env.pg.createDatabase(name)
      others.push(pool(env.url.replace(/[^/]*$/, name)))
      return others.at(-1)!
    })
    const [there, here] = [await db.connect(), await was.db.connect()]
    const took = counter(there)
    let parts: Tables = []
    let online: Map<string, Sum>
    try {
      await there.query('begin isolation level repeatable read read only')
      await here.query('begin')
      parts = await tablesOf(there)
      await seesAll(there, kept(parts, tokens))
      online = await follow(there, here, kept(parts, tokens))
      await here.query('commit')
    } finally {
      took.stop()
      await there.query('rollback').catch(() => {})
      there.release()
      here.release()
    }
    await new DB(was.db).work(async (sql) => {
      mkdirSync(dir, { mode: 0o700 })
      for (const t of OLD_TABLES)
        if (tokens || t !== 'tokens') await copy(sql, 'atelier.' + t, join(dir, t + '.jsonl.gz'))
      for (const [part, tables] of parts) {
        mkdirSync(join(dir, part))
        for (const t of tables) await copy(sql, `atelier_${part}.${t}`, fileOf(dir, part, t))
      }
    })
    seal(dir)
    say(`备份好了：${dir}`)
    say(
      `从线上取了 ${inWords(took.bytes())}${was.name ? `，别的和 ${was.name} 一样` : '，这里还没有能用的备份，整个取的'}`,
    )

    // Read it back from a database it was restored to, not from what restore had in memory.
    await fill(env.db.pool, dir)
    const sql = await env.db.pool.connect()
    let back: Map<string, Sum>
    try {
      await sql.query('begin read only')
      await plainly(sql)
      back = await sums(sql, kept(parts, tokens))
      await sql.query('rollback')
    } finally {
      sql.release()
    }
    const wrong: string[] = []
    const compare = (table: string, file: string, name: string) => {
      const [a, b] = [online.get(table)!, back.get(table)!]
      const n = linesIn(file).length
      const same = a.sum === b.sum && a.rows === n && a.rows === b.rows
      if (!same) wrong.push(table)
      say(`  ${same ? '✓' : '✗'} ${name}：线上 ${a.rows}，备份 ${n}，恢复后 ${b.rows}`)
    }
    for (const t of OLD_TABLES)
      if (tokens || t !== 'tokens') compare('atelier.' + t, join(dir, t + '.jsonl.gz'), OLD[t])
    say('新表：')
    for (const [part, tables] of parts)
      for (const t of tables) compare(`atelier_${part}.${t}`, fileOf(dir, part, t), NEW[part][t])
    const none = PARTS.flatMap((part) => {
      const has = parts.find(([p]) => p === part)?.[1] ?? []
      return Object.entries(NEW[part]).flatMap(([t, name]) => (has.includes(t) ? [] : [name]))
    })
    if (none.length) say(`  线上还没有放这些的表，跳过：${none.join('、')}。`)
    if (wrong.length) throw new Refused(`恢复出来的和线上的对不上：${wrong.join('、')}`)
  } finally {
    for (const other of others) await other.end()
    await env.stop()
  }
  say('在这台电脑的空库里恢复过一次，逐行都一样。')
  say(`${tokens ? '' : '登录凭证、'}限流计数、请求和报错记录不在里面，它们会自己过期。`)
  say('备份里有真实用户的编号和没公开的稿件，别发给别人，也别放进仓库。')
  return dir
}
