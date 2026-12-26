import EmbeddedPostgres from 'embedded-postgres'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { DB, pool } from '../server/store.js'

export async function migrate(db: DB) {
  for (const file of [
    '001.sql',
    '002-next.sql',
    '003-desk.sql',
    '004-archive.sql',
    '005-people.sql',
    '006-drawn.sql',
    '007-words.sql',
  ])
    await db.pool.query(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
}

// postgres.exe refuses to run with administrator rights, and CI runners and the built-in
// Administrator account run everything that way. pg_ctl drops those rights itself, so on
// Windows the server is started and stopped through it instead of being spawned directly.
async function viaPgCtl(databaseDir: string, port: number, persistent: boolean) {
  const { pg_ctl } = (await import('@embedded-postgres/' + 'windows-x64')) as { pg_ctl: string }
  const ctl = (...args: string[]) =>
    spawnSync(pg_ctl, [...args, '-D', databaseDir], { stdio: 'ignore', windowsHide: true }).status
  // A dev server that was killed leaves its cluster running: reuse it.
  if (ctl('status') !== 0) {
    const log = join(databaseDir, 'server.log')
    if (ctl('start', '-w', '-t', '60', '-l', log, '-o', `-p ${port} -h 127.0.0.1`) !== 0)
      throw Error(`PostgreSQL did not start; see ${log}`)
  }
  const stop = () => {
    ctl('stop', '-m', 'fast', '-w')
    if (!persistent) rmSync(databaseDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  process.once('exit', stop)
  return () => {
    process.off('exit', stop)
    stop()
  }
}

/** Another working copy beside this one needs a port of its own. */
export const PORT = Number(process.env.DB_PORT || 55671)
export async function local(port = PORT, persistent = false) {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production')
    throw Error('Local fixtures are disabled in production')
  mkdirSync('.local', { recursive: true })
  const secret = '.local/postgres.local'
  const generated = randomBytes(24).toString('hex')
  if (persistent && !existsSync(secret)) writeFileSync(secret, generated, { mode: 0o600, flag: 'wx' })
  const password = persistent ? readFileSync(secret, 'utf8') : generated
  const databaseDir = resolve('.local', persistent ? 'dev' : `test-${port}-${Date.now()}`)
  const pg = new EmbeddedPostgres({
    port,
    databaseDir,
    persistent,
    user: 'postgres',
    password,
    authMethod: 'scram-sha-256',
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  if (!existsSync(resolve(databaseDir, 'PG_VERSION'))) await pg.initialise()
  const stopWindows = process.platform === 'win32' ? await viaPgCtl(databaseDir, port, persistent) : null
  if (!stopWindows) await pg.start()
  const url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
  const db = new DB(pool(url))
  await migrate(db)
  return {
    db,
    // On Windows `pg` did not start the cluster itself, so it would refuse to create databases.
    pg: stopWindows
      ? {
          async createDatabase(name: string) {
            await db.pool.query(`create database "${name.replaceAll('"', '""')}"`)
          },
        }
      : pg,
    url,
    async stop() {
      await db.pool.end()
      if (stopWindows) stopWindows()
      else await pg.stop()
    },
  }
}
