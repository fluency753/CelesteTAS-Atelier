// What leaves the public database is counted by the month, so no row is taken from it twice. It says the hash
// of every row, and only the rows that are not here yet come over: into another database (`follow`), or into
// a file (`known`).
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import type { PoolClient } from 'pg'
import { Refused } from './next-build.js'

/** Counts what comes in over a connection. */
export function counter(sql: PoolClient) {
  let bytes = 0
  const { stream } = (sql as unknown as { connection: { stream: NodeJS.ReadableStream } }).connection
  const more = (b: Buffer) => void (bytes += b.length)
  stream.on('data', more)
  return { bytes: () => bytes, stop: () => void stream.off('data', more) }
}
export const inWords = (bytes: number) =>
  bytes < 1e6 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`

/** A table with its schema. `by`: what tells a row `t` apart, when that is not all of it. */
export type Of = { table: string; by?: string }
/** How many rows it has, and what their hashes add up to. */
export type Sum = { rows: number; sum: string }

const hash = (text: string) => `left(encode(sha256(convert_to(${text},'UTF8')),'hex'),32)`
const rowHash = ({ by = 'row_to_json(t)::text' }: Of) => hash(by)
const hashes = (of: Of) => `select ${rowHash(of)} as h from ${of.table} t`
const together = hash(`coalesce(string_agg(h,'' order by h collate "C"),'')`)

/** The same on both sides, whatever they are set to. */
export const plainly = (sql: PoolClient) =>
  sql.query("set local timezone='UTC'; set local bytea_output='hex'")

export async function sums(sql: PoolClient, all: Of[]): Promise<Map<string, Sum>> {
  const each = all.map(
    (of) => `select '${of.table}' as t,count(*)::int as rows,${together} as sum from (${hashes(of)}) x`,
  )
  const { rows } = await sql.query(each.join(' union all '))
  return new Map(rows.map((r) => [r.t, { rows: r.rows, sum: r.sum }]))
}

/** The hashes of the rows only one side has. A table can have thousands of rows of which one is new: first
 *  both say what each of 256 parts adds up to, and then name the rows of those that are not the same. */
async function differ(there: PoolClient, here: PoolClient, of: Of) {
  const both = async <T>(ask: (sql: PoolClient) => Promise<T>) => [await ask(there), await ask(here)] as const
  const [a, b] = await both(async (sql) => {
    const { rows } = await sql.query(
      `select left(h,2) as part,${together} as sum from (${hashes(of)}) x group by 1`,
    )
    return new Map<string, string>(rows.map((r) => [r.part, r.sum]))
  })
  const parts = [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p))
  const [theirs, ours] = await both(async (sql) => {
    const { rows } = await sql.query(`select h from (${hashes(of)}) x where left(h,2)=any($1)`, [parts])
    return new Set<string>(rows.map((r) => r.h))
  })
  return { more: [...theirs].filter((h) => !ours.has(h)), gone: [...ours].filter((h) => !theirs.has(h)) }
}

/** Makes these tables `here` what they are `there`, everything in one transaction on each side. Of two tables
 *  the one that the other points to is named first. Among many tables that is not enough when old rows change,
 *  so where the user is allowed to, what one table asks of another is switched off: `free`. Returns what the
 *  tables add up to. */
export async function follow(
  there: PoolClient,
  here: PoolClient,
  all: Of[],
  { free = true, tell = (_table: string) => {} } = {},
) {
  await plainly(there)
  await plainly(here)
  if (free) await here.query("set local session_replication_role='replica'")
  const [want, have] = [await sums(there, all), await sums(here, all)]
  const other = (a: Map<string, Sum>) => all.filter(({ table }) => a.get(table)!.sum !== want.get(table)!.sum)
  const work: (Of & { more: string[]; gone: string[] })[] = []
  for (const of of other(have)) work.push({ ...of, ...(await differ(there, here, of)) })
  for (const of of [...work].reverse())
    await here.query(`delete from ${of.table} t where ${rowHash(of)}=any($1)`, [of.gone])
  for (const { more, ...of } of work) {
    const { table } = of
    tell(table)
    // What the database works out by itself is left out.
    const { rows: columns } = await here.query<{ name: string; bytes: boolean }>(
      `select attname as name,atttypid='bytea'::regtype as bytes from pg_attribute
       where attrelid=$1::regclass and attnum>0 and not attisdropped and attgenerated='' order by attnum`,
      [table],
    )
    const bytes = columns.filter((c) => c.bytes).map((c) => c.name)
    // Bytes in JSON are twice as long as they are, in base64 a third longer.
    const packed = bytes.map((c) => `'${c}',translate(encode(t.${c},'base64'),E'\\n','')`)
    const plain = bytes.map((c) => `'${c}','\\x'||encode(decode(line->>'${c}','base64'),'hex')`)
    // Two megabytes at a time, whatever a row weighs.
    const [{ size }] = (
      await there.query(`select avg(octet_length(row_to_json(t)::text))::float8 as size from ${table} t`)
    ).rows
    const step = Math.max(1, Math.min(200, Math.floor(2e6 / size)))
    for (let i = 0; i < more.length; i += step) {
      const { rows } = await there.query(
        `select ((to_jsonb(t)-$2::text[])||jsonb_build_object(${packed}))::text as line
         from ${table} t where ${rowHash(of)}=any($1)`,
        [more.slice(i, i + step), bytes],
      )
      await here.query(
        `insert into ${table}(${columns.map((c) => c.name)}) overriding system value
         select ${columns.map((c) => 'r.' + c.name)} from unnest($1::jsonb[]) as x(line),
           jsonb_populate_record(null::${table},line||jsonb_build_object(${plain})) r`,
        [rows.map((r) => r.line)],
      )
    }
  }
  const wrong = other(await sums(here, all)).map((of) => of.table)
  if (wrong.length) throw new Refused(`放过来的和那边的对不上：${wrong.join('、')}`)
  return want
}

/** Every row of a table. `folder`: where they are kept for the next time. */
export async function known<T>(sql: PoolClient, table: string, folder?: string): Promise<T[]> {
  const file = folder && join(folder, table + '.jsonl.gz')
  const said = (line: string) => createHash('sha256').update(line).digest('hex').slice(0, 32)
  const lines = new Map<string, string>()
  if (file && existsSync(file))
    try {
      for (const line of gunzipSync(readFileSync(file)).toString().split('\n')) lines.set(said(line), line)
    } catch {
      // Cut off while it was written. It is made again.
    }
  await plainly(sql)
  const { rows } = await sql.query<{ h: string }>(hashes({ table }))
  const more = rows.map((r) => r.h).filter((h) => !lines.has(h))
  if (more.length) {
    const ask = `select row_to_json(t)::text as line from ${table} t where ${rowHash({ table })}=any($1)`
    for (const { line } of (await sql.query<{ line: string }>(ask, [more])).rows) lines.set(said(line), line)
  }
  const now = rows.map((r) => lines.get(r.h)!)
  if (file && more.length) {
    mkdirSync(folder, { recursive: true })
    writeFileSync(file + '.new', gzipSync(now.join('\n')), { mode: 0o600 })
    renameSync(file + '.new', file)
  }
  return now.map((line) => JSON.parse(line) as T)
}
