// The window that moves the site to a new database, for the person who has the password: he opens it with a
// double click. He copies the address of the database (it has the password in it) and downloads its certificate,
// and this does the rest. Nothing it shows has the password in it. At the end the address is in the clipboard,
// for the settings of the site.
//
// --from <backup>    another backup than the newest one that has those who are signed in
// --extra <folder>   where the address and the certificate are kept (.local/next by default)
// --downloads <folder>, --clipboard <file>   to try it out
import { spawnSync } from 'node:child_process'
import { X509Certificate, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs' // prettier-ignore
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { Refused } from './next-build.js'
import { asAccount, move } from './next-move.js'
import { byUrl } from './next-online.js'

const args = process.argv.slice(2)
const option = (name: string) =>
  args.includes('--' + name) ? args[args.indexOf('--' + name) + 1] : undefined
const folder = resolve(option('extra') ?? '.local/next')
const BACKUPS = '.local/backup'
const at = (name: string) => join(folder, name)

/* ---------- what it says ---------- */
let secret = ''
const plain = (s: string) => (secret ? s.replaceAll(secret, '***') : s)
function say(s = '') {
  console.log(plain(s))
  appendFileSync(at('move.log'), plain(s) + '\n')
}
const powershell = (command: string) =>
  spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8' }).stdout?.trim() ?? ''
const board = option('clipboard') // a file in its place, to try this out
const clipboard = () => (board ? readFileSync(board, 'utf8').trim() : powershell('Get-Clipboard -Raw'))
function copy(text: string) {
  if (board) writeFileSync(board, text)
  else spawnSync('clip', { input: text })
  return clipboard() === text.trim()
}
/** What is typed or pasted until Enter. None of it is shown. */
function answer(): Promise<string> {
  const { stdin } = process
  return new Promise((done) => {
    let text = ''
    const more = (chunk: string) => {
      for (const c of chunk) {
        if (c === '\u0003') process.exit(1) // Ctrl+C
        if (c === '\u0016')
          text += clipboard() // Ctrl+V, where the window leaves that to the program
        else if (c === '\r' || c === '\n') {
          stdin.off('data', more)
          if (stdin.isTTY) stdin.setRawMode(false)
          stdin.pause()
          return done(text.trim())
        } else if (c === '\b' || c === '\u007f') text = text.slice(0, -1)
        else text += c
      }
    }
    if (stdin.isTTY) stdin.setRawMode(true)
    stdin.setEncoding('utf8').on('data', more).resume()
  })
}

/* ---------- 1: the address ---------- */
function address(text: string) {
  const [found] = /postgres(?:ql)?:\/\/[^\s'"]+/.exec(text) ?? []
  if (!found || !URL.canParse(found)) return
  const url = new URL(found)
  // Copied while it was hidden, the password is a row of stars.
  if (!url.password || /^(\*|•|%E2%80%A2)+$/i.test(url.password) || url.pathname.length < 2) return
  // Without this word the password would travel in the open.
  url.searchParams.set('sslmode', 'require')
  return url.href
}
async function askAddress() {
  if (existsSync(at('db.json'))) {
    say('连接串上次已经存好了，接着用。')
    return (JSON.parse(readFileSync(at('db.json'), 'utf8')) as { url: string }).url
  }
  say('在 Aiven 那一页点 Service URI 旁边的复制，再回到这个窗口按回车。')
  say('（在这里贴上再按回车也行。里面有密码，所以这里不会显示。）')
  for (;;) {
    const text = (await answer()) || clipboard()
    const found = address(text)
    if (found) return found
    if (!text) say('剪贴板里是空的。复制好了再按回车。')
    else {
      say('这不是整段的连接串。它是 postgres:// 开头的，里面要有密码。')
      say('要是密码显示成星号，先点旁边的小眼睛让它显示出来，再复制。复制好了再按回车。')
    }
  }
}

/* ---------- 2: the certificate ---------- */
/** The one that was kept, then those in the folder for downloads, the newest first. */
function certificates() {
  const known = "(New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path"
  const dir = option('downloads') ?? (powershell(known) || join(homedir(), 'Downloads'))
  const all = existsSync(dir) ? readdirSync(dir).filter((f) => /^ca.*\.(pem|crt|cer)$/i.test(f)) : []
  const files = all.map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return [at('ca.pem'), ...files].filter(existsSync).flatMap((path) => {
    try {
      const text = readFileSync(path, 'utf8')
      return new X509Certificate(text).ca && !text.includes('PRIVATE') ? [{ path, text }] : []
    } catch {
      return [] // something else with that name
    }
  })
}
/** Whether the database shows a certificate that this one vouches for. Says in words why it does not get in
 *  for any other reason. */
async function fits(url: string, trust: string) {
  const { db } = byUrl(url, 1, trust)
  try {
    await db.query('select 1')
    return true
  } catch (e) {
    const { code = '', message } = e as Error & { code?: string }
    if (/CERT|SELF_SIGNED|ISSUER|LEAF/.test(code)) return false
    if (code === '28P01')
      throw new Refused('密码不对。多半是复制的时候密码还没显示出来。再双击一次，从复制连接串开始。')
    throw new Refused(
      `连不上（${code || message}）。看一眼 Aiven 那一页绿灯亮着没有，网是不是通的，再双击一次。`,
    )
  } finally {
    await db.end()
  }
}
async function askCertificate(url: string) {
  for (;;) {
    const all = certificates()
    for (const { path, text } of all)
      if (await fits(url, text)) {
        say(`连上了，证书对得上（${path.split(/[\\/]/).pop()}）。`)
        writeFileSync(at('ca.pem'), text)
        return text
      }
    say(
      all.length
        ? '下载文件夹里的证书不是这个库的。在同一页重新下载 CA certificate，下载好了按回车。'
        : '还没有证书。在同一页点 CA certificate 旁边的下载，下载好了按回车。',
    )
    await answer()
  }
}

/* ---------- all of it ---------- */
function backup() {
  const own = option('from')
  if (own) return resolve(own)
  const all = existsSync(BACKUPS) ? readdirSync(BACKUPS).filter((f) => /^\d{8}-\d{6}$/.test(f)) : []
  const found = all.sort().findLast((f) => existsSync(join(BACKUPS, f, 'tokens.jsonl.gz')))
  if (!found) throw new Refused('找不到搬家用的那份备份。')
  return join(BACKUPS, found)
}
async function all() {
  mkdirSync(folder, { recursive: true })
  appendFileSync(at('move.log'), `\n${new Date().toLocaleString('sv-SE')}\n`)
  say('把网站的数据搬进新的空库。旧库和备份都不动。')
  const from = backup()

  say('\n第 1 步，连接串')
  const url = await askAddress()
  secret = decodeURIComponent(new URL(url).password)
  say(`收到了：${new URL(url).hostname}`)

  say('\n第 2 步，证书')
  rmSync(at('db.json'), { force: true }) // one that does not work is asked for again
  const trust = await askCertificate(url)
  writeFileSync(at('db.json'), JSON.stringify({ url }), { mode: 0o600 })

  say(`\n第 3 步，建表，放数据。用的是 ${from.split(/[\\/]/).pop()} 那份备份，要一两分钟。`)
  // The account of this computer. Its password is made up once.
  const mine = at('online.json')
  const had = existsSync(mine) ? (JSON.parse(readFileSync(mine, 'utf8')) as { url?: string }) : {}
  const same = had.url && new URL(had.url).host === new URL(url).host
  const password = same ? new URL(had.url!).password : randomBytes(24).toString('hex')
  await move({ url, trust, password }, from, say)
  if (!same) {
    // Where it was before stays beside it, for the way back.
    if (existsSync(mine)) renameSync(mine, at('online-old.json'))
    writeFileSync(mine, JSON.stringify({ url: asAccount(url, password) }), { mode: 0o600 })
  }

  say('\n搬好了，每张表都核对过。')
  if (copy(url)) {
    say('要填进 Vercel 的那一段已经复制好了。在 Vercel 的环境变量里，名字是 DATABASE_URL，')
    say('把它粘贴到值那一格，保存。里面有密码，别贴到别的地方。')
  } else say('那一段没能放进剪贴板。再双击一次这个文件，会重新放。')
  say('\n填好以后回到这里按回车，剪贴板会清掉，这个窗口可以关了。')
  await answer()
  if (clipboard() === url) copy(' ')
}
try {
  await all()
} catch (e) {
  say(`\n没有搬完：${e instanceof Refused ? e.message : String((e as Error).message ?? e)}`)
  if (!(e instanceof Refused)) appendFileSync(at('move.log'), plain(String((e as Error).stack)) + '\n')
  say('什么都没弄坏。告诉统筹会话，或者再双击一次。按回车关掉。')
  await answer()
  process.exit(1)
}
process.exit(0) // whatever still listens to the keyboard
