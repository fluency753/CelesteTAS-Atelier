// The history of every file in the official repository that the site has a page for, from a local clone.
// Needed once, to start a database with. After that the site follows the repository by itself.
import { execFileSync } from 'node:child_process'
import { BASELINES } from '../next/baselines.js'
import { split } from '../next/core.js'
import { check } from '../server/core.js'
import {
  advance,
  credit,
  gather,
  isAlone,
  readsOf,
  type Commit,
  type Official,
} from '../server/next-official.js'

export async function history(clone: string, until = 'origin/HEAD', say: (s: string) => void = () => {}) {
  const git = (args: string[], input?: string) =>
    execFileSync('git', ['-C', clone, ...args], {
      input,
      maxBuffer: 1 << 30,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
  const words = (args: string[], input?: string) => git(args, input).toString().trim().split('\n')
  const log = (args: string[]) => {
    // %x01 starts a commit, %x02 separates its fields, and the file names follow on their own lines.
    const format = '--format=%x01%H%x02%cI%x02%an%x02%s'
    const text = git(['log', '--name-status', format, until, ...args]).toString()
    return text
      .split('\x01')
      .slice(1)
      .map((chunk) => {
        const [head, ...names] = chunk.split('\n')
        const [commit, date, author, title] = head.split('\x02')
        const path = names.find(Boolean)?.split('\t').pop() ?? ''
        return { commit, date, who: credit(title, author), path }
      })
  }
  /** Files by "commit:path", all in one go. The same content at many commits is fetched once. */
  const texts = (names: string[]) => {
    const ids = words(['cat-file', '--batch-check=%(objectname)'], names.join('\n') + '\n')
    const want = [...new Set(ids.filter((id) => /^[0-9a-f]{40}$/.test(id)))]
    const out = want.length ? git(['cat-file', '--batch'], want.join('\n') + '\n') : Buffer.alloc(0)
    const found = new Map<string, string>()
    for (let at = 0; at < out.length;) {
      const end = out.indexOf(10, at)
      const [id, , size] = out.subarray(at, end).toString().split(' ')
      found.set(id, out.subarray(end + 1, end + 1 + +size).toString())
      at = end + 1 + +size + 1
    }
    return new Map(names.map((name, i) => [name, found.get(ids[i]) ?? null]))
  }
  const order = new Map(words(['rev-list', '--reverse', until]).map((c, i) => [c, i]))
  const chapters: Record<string, Official> = {}
  for (const b of BASELINES) {
    const known = new Map<string, string | null>()
    /** These files and all that they read, in as few questions as there are steps between them. */
    const read = (list: { commit: string; path: string }[]) => {
      for (let want = list; want.length;) {
        const name = (f: { commit: string; path: string }) => `${f.commit}:${f.path}`
        texts(want.map(name)).forEach((text, at) => known.set(at, text))
        if (isAlone(b)) break
        const more = want.flatMap(({ commit, path }) =>
          readsOf(split(known.get(`${commit}:${path}`) ?? ''), path).map((path) => ({ commit, path })),
        )
        want = [...new Map(more.map((f) => [name(f), f])).values()].filter((f) => !known.has(name(f)))
      }
    }
    const textAt = (c: Commit) =>
      gather(c.path, async (path) => known.get(`${c.commit}:${path}`) ?? null, isAlone(b))
    const main: Commit[] = log(['--follow', '--', b.path])
    check(main.length, 'CHAPTER_NOT_FOUND', 422, { chapter: b.id })
    read(main.slice(0, 1))
    // Commits to a file this one reads count too, from the day it began to read it.
    const reads = Object.keys((await textAt(main[0]))?.reads ?? {}).filter((path) => path !== b.path)
    const own = new Set(main.map((c) => c.commit))
    const others = reads.length ? log(['--', ...reads]).filter((c) => !own.has(c.commit)) : []
    // The file can have had another name.
    let path = ''
    const list = [...main, ...others]
      .sort((a, b) => order.get(a.commit)! - order.get(b.commit)!)
      .map((c) => ({ ...c, path: own.has(c.commit) ? (path = c.path) : path }))
      .filter((c) => c.path)
    read(list)
    let record: Official | null = null
    for (const c of list) {
      if (!own.has(c.commit) && !record?.now.reads.length) continue
      const text = await textAt(c)
      if (text) record = advance(record, c, text)
    }
    check(record, 'CHAPTER_NOT_FOUND', 422, { chapter: b.id })
    chapters[b.id] = record
    say(`  ${b.path}：${record.history.v.length} 版`)
  }
  return { head: words(['rev-parse', until])[0], chapters }
}
