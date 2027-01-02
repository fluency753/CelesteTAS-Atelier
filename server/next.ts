// The public side of the site: everything here is the same for every visitor. It reads only the
// rows it needs, from tables of its own. What depends on who is asking is in next-desk.ts and next-account.ts.
import type { Context, Hono } from 'hono'
import { gunzipSync } from 'node:zlib'
import type {
  AlsoIn,
  Batch,
  ChapterPage,
  FileList,
  FilePage,
  HistoryPage,
  Index,
  Page,
  PersonPage,
  RoomList,
  TextPage,
  Updates,
} from '../next/api.js'
import { BASELINES, SENDABLE, baseline } from '../next/baselines.js'
import { split, type FileRooms, type Reads } from '../next/core.js'
import type { Mode } from '../next/desk.js'
import { check } from './core.js'
import { accountRoutes } from './next-account.js'
import { archiveRoutes } from './next-archive.js'
import { allRooms, collected, framesNow } from './next-check.js'
import type { Cloud, Later } from './next-cloud.js'
import { MOVED, SIMULATED, deskRoutes } from './next-desk.js'
import { DRAWN } from './next-drawn.js'
import { NOBODY, people, peopleIn, scores, type People, type Score } from './next-people.js'
import { NOTICES } from './next-notices.js'
import { dates, fileHead, filePage, files, ours, sharesOf, since, type Files } from './next-files.js'
import {
  CHAPTERS,
  checkOfficial,
  moment,
  fileRooms,
  officialText,
  readsOf,
  updatesSince,
  versionOf,
  type Fetch,
  type Now,
  type Official,
} from './next-official.js'
import { apart, sentAs } from './next-split.js'
import { visitor, type Brief, type Chapter, type Detail, type Log, type Other } from './next-data.js'
import {
  GITHUB,
  chapterView,
  credited,
  head,
  inOurs,
  ourSteps,
  page,
  standing,
  type Times,
  type Today,
  type Track,
} from './next-view.js'
import { englishOf, inEnglish, type English } from './next-words.js'
import { LAST, type DB } from './store.js'

const DAY = 86400e3
const ABOUT =
  '《蔚蓝》TAS 优化点：做成的改动和线索。每条的完整内容在它的 json 网址。' +
  'how 是怎么省的，说得最全；我们自己做成的，有的另有一两句的 short、short_en，带 short_by 的用了别人的原话，写着是谁、在哪说的。' +
  'status：verified 实机验过，unverified 做成但还没过实机，lead 线索，带 done_by 的已经做成，写的是做成它的那一条。' +
  'rooms 里空的那个名字，是第一个 #lvl_ 标签以前的那一段，页面上写“开头”。' +
  'official.state：unchanged 官方版这几间没变，base_changed 底稿变了，already_has_it 官方已有' +
  '（same_find：按键不同，但核过是同样的几帧），partly_has_it 官方只有其中几间，写在 rooms 里。' +
  'chapters 里 state：faster_than_official 收录版比官方版快，' +
  'changes_waiting 没有更快，但有做成的改动，在等实机或者等并进收录版，leads_only 只有线索，nothing_yet 都没有；' +
  'fastest 是目前最快的一份，from 是 official 时，date 和 by 是计时上一次变了的时间和人，' +
  '是 atelier 时，date 是传到这里的时间；' +
  'game_check 是实机验证结果：pass 从头跑到尾、计时对得上，fail 跑过没对上，unknown 还没跑或者判不了。' +
  '带 made_on 的是在收录版上接着改的：frames 只数比那一份快几帧，made_on 是那一份的计时和下载网址，base 是它底下的官方版。' +
  '线索的 json 里也可能有 changes 和 download：那是没做成、没核过的按键，不一定放得到底，made_on 是它改自的收录版；' +
  '带 plays_through 的放得到底，总计时不变（-0f）。' +
  'frames 是 0、带 by_room 的是已经并进收录版的 -0f：有的房间早了几帧，后面又等了回去，整份计时没变。by_room 写每间省几帧，小于 0 的是在那里等了几帧，say、say_en 是改了什么、等什么；short 是同样的话，一间一行。' +
  '线索带 zero_by 的，早出来的那几帧已经这样并进去了，写的是那一条，再凑几帧才真快。' +
  '每条 json 的 compare 里，每个版本的原文在 text/<章>/<text>.json，这间房的逐帧路线在 routes/<route>.json；' +
  'id 是 prev 的是这一间的上一版：以前的收录版里，和现在的收录版、现在的官方版都不一样的最近一份，date 是它传到这里的时间。' +
  '每一批传了什么在 updates.json，里面的 official 是官方版那边同一段时间的更新，' +
  'files 里的 was、now 是照列出来的先后，从现在的计时一批一批往回接的，不是并进去那一刻文件里的计时，省几帧不受影响，' +
  'notices 是手写的：游戏本身出了新版本，和它让哪几间的走法失效，kind 是 words 的只有一句话，说本站自己改了什么，' +
  '官方仓库里各种类的稿子（不用大漏洞、无冲、收集、金草莓、整局）在 official.json。它们自己的改动，单章里没有的，在 other_kinds，' +
  '写法和 entries 一样，chapter 是 official.json 里的 id，不算进 count。' +
  'by 里 with 前面的名字对应哪个账号，在 people 里，每个人省了几帧、做成几项在 people/<名字>.json。' +
  '旧版网站的归档在 archive/index.json。时间都是 UTC。'
const ABOUT_FILES =
  `官方仓库里算成绩的 ${BASELINES.length} 份稿子，每一份现在的计时、上一次变是什么时候、谁做的。稿子本身在 url，这里不转存。` +
  'kind：side 单章，nmg 第 9 章不用大漏洞，dashless 无冲，collect 收集，golden 金草莓，full 整局，other 序章和尾声。' +
  'time 是 null 的，官方文件里没写计时。timing 不同的两份不能互相比。trip 是分几趟才拿得全的，这一份是第几趟。' +
  '整局的计时由程序重写，提交里没有人名：through 和 by 是照它用到的各章稿子推出来的，加起来对得上才写。' +
  '每一份的 json 里有计时的每一次变化，整局的 parts 是它依次用了哪几份、从哪一间到哪一间。' +
  'ours 是单章里找到、这一份也用得上的，还有这一份自己的，写的是 index.json 里的编号，单章自己没有这一栏：' +
  'run 是换上我们的以后，整份在真实游戏里从头放到尾的计时，faster_by 是它比官方版快几帧，有 official 的是官方文件里写的计时旧了，照官方版实放的计时算；done 是放的时候在里面的，places 是这几帧一共省在几处；' +
  'apart 是在这一份里也从头放过、还没和 done 那几处合在一起放的；' +
  'waiting 是单章里做成了、这一份里按键一样、还没整份放过的；stuck 是单章里做成了、直接换进这一份走不通的；leads 是线索。' +
  '各处自己的帧数加起来不等于整份快几帧，没有 run 的别自己加。' +
  '量过的，每一份的 json 里有 shares：每一处在这一份里省几帧，加起来就是 faster_by，0 是用上了、在这里不省帧，写了 within 的是省了，已经算在 within 那一条里。没有 id 的不是这里找到的改动，say 写着为什么省；through 是整局里哪几份用上了。' +
  '这一份自己有改动的，json 里的 file 是改好的整份。' +
  'json 里有 zip 的，是整份放过的那一套里和官方不一样的几份，盖到官方仓库 commit 那一次提交上就能放，里面的 说明.txt 写着怎么用，中英都有。'
const ABOUT_DESK =
  '有 sender 的条目是访客交的，在模拟器里从头放到尾、计时对得上，或者管理员看过，才放进来：' +
  'sender 是交的时候的账号名，person 是那个账号现在的名字，how、how_en 和 by 是他自己写的，不论写了谁都算 person 的。带 proxy 的是代交账号替别人交的，算归属里的人的：person 是 by 里 with 前面的名字，他有账号了就是他的账号名。moved 里是换成了更快的一条的旧编号。' +
  '还没过实机的是 unverified。没并进收录版的不算进 chapters 里的 fastest。' +
  'uploaded 是他交的时间，不是通过的时间：等久了才通过的会插到早一点的位置，要找新东西，比编号，别只看最新的几条。' +
  '一份里有几处分得开的，拆成几条放在 entries 或者 other_kinds 里，带 sent_with：whole 是交来的那一份的编号，' +
  '说明只在那一份的 json 里。那一份自己在 wholes 里，pieces 是拆成的几条，别再数一遍。'
const ABOUT_CLOUD = 'at_once 是真的时候，交来的文件当场就能放，怎么放写在 join.zh.txt。'
/** Parts of an entry that lists do not need. */
const DETAIL = '{detail,flag,alone_note,checked_with,blocks,places,starts,download,tried,sure}'

/** Every file that is not a chapter. A page names the whole runs first. */
const USES = [
  ...BASELINES.filter((b) => b.kind === 'full'),
  ...BASELINES.filter((b) => !['side', 'full'].includes(b.kind)),
].map((b) => b.id)

type State = { rev: number; checked: Date | null; head: string | null; mode: Mode }
type Rows = {
  entries: Brief[]
  /** Changes in files of other kinds, that no chapter has. */
  own: Brief[]
  /** What was sent in and is in pieces now. Those are among the entries, and the ids of them here. */
  wholes: (Brief & { pieces: string[] })[]
  chapters: Map<string, Chapter>
  others: Map<string, Other>
  today: Map<string, Today>
  people: People
  /** Explanations in English. */
  words: English
  /** Addresses that lead to another entry now. */
  moved: Map<string, string>
  at: Times
}
type Listed = {
  id: string
  sha: string
  entry: Brief & Detail
  sender: string
  played: boolean
  sent: Date
}

export function nextRoutes(
  app: Hono,
  db: DB,
  origin: string,
  github: Fetch = fetch,
  tryOut?: string[],
  cloud?: Cloud,
  later?: Later,
) {
  const { pool } = db
  const rows = async <T>(sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows as T[]

  /* ---------- the switch ---------- */
  /** Whether the tables for what visitors send in are there. */
  let desk = false
  async function state(): Promise<State> {
    if (desk)
      try {
        const sql =
          "select s.rev,s.checked,s.head,coalesce(d.mode,'off') as mode from atelier_next.state s left join atelier_desk.state d on true"
        return (await rows<State>(sql))[0]
      } catch (e) {
        if (!/^(42P01|3F000)$/.test((e as { code?: string }).code ?? '')) throw e
        desk = false
      }
    const sql = `select rev,checked,head,to_regclass('atelier_desk.listed') is not null as desk
      from atelier_next.state`
    const [now] = await rows<Omit<State, 'mode'> & { desk: boolean }>(sql)
    if (!now.desk) return { ...now, mode: 'off' }
    desk = true
    return state()
  }

  /* ---------- what every answer needs, kept in memory until something changes ---------- */
  type Kept = { key: string; rows: Promise<Rows>; history: Map<string, Promise<Official>>; files?: Promise<Files>; rooms?: Promise<FileRooms[]>; uses?: Promise<Map<string, AlsoIn>>; scores?: Promise<Map<string, Score>> } // prettier-ignore
  let kept: Kept | undefined
  /** A database that was not told about English has no table for it, and everything stays in Chinese. */
  const words = () =>
    rows<{ zh: string; en: string }>('select zh,en from atelier_next.words').catch((e) => {
      if ((e as { code?: string }).code !== '42P01') throw e
      return []
    })
  async function load(mode: Mode): Promise<Rows> {
    const [entries, chapters, official, commit, uploads, sent, went, who, english] = await Promise.all([
      rows<{ brief: Brief }>('select brief from atelier_next.entries'),
      rows<{ d: Chapter | Other }>('select d from atelier_next.chapters'),
      rows<{ chapter: string; now: Omit<Today, 'last'>; last: Today['last'] }>(
        `select chapter,now,steps->-1 as last from atelier_next.official
         where chapter=any($1) or chapter in (select brief->>'chapter' from atelier_next.entries)
           ${mode === 'off' ? '' : 'or chapter in (select chapter from atelier_desk.listed)'}`,
        [CHAPTERS],
      ),
      dates(pool, CHAPTERS),
      // A change keeps the time it first came. A lead gets a new one when something else is said about it.
      rows<{ what: string; time: Date }>(
        `select what,max(time) as time from atelier_next.syncs, lateral (
           select jsonb_array_elements_text((d->'entries'->'add')||(d->'files')) union all
           select x->>'id' from jsonb_array_elements(d->'log'->'change') x where x->>'status'='lead') of(what)
         group by what`,
      ),
      mode === 'off'
        ? []
        : rows<Listed>(
            `select id,sha,entry-'${DETAIL}'::text[] as entry,sender,played,sent from atelier_desk.listed`,
          ),
      mode === 'off' ? [] : rows<{ id: string; to: string | null }>(MOVED),
      mode === 'off' ? NOBODY : people(pool),
      words(),
    ])
    const order = (e: Brief) => BASELINES.findIndex((b) => b.id === e.chapter) * 1e6 + e.order
    // Two at the same spot stay in the same order, however the database holds them.
    const inOrder = (a: Brief, b: Brief) => order(a) - order(b) || (a.id < b.id ? -1 : 1)
    // What a visitor sent in has the time it was sent in, however long it waited: that says who was first.
    const came = new Map([
      ...uploads.map((r) => [r.what, r.time] as const),
      ...sent.map((r) => [r.id, r.sent] as const),
    ])
    // What took the place of one can have given way itself.
    const next = new Map(went.flatMap(({ id, to }) => (to ? [[id, to]] : [])))
    const end = (id: string, n = 0): string =>
      next.has(id) && n < next.size ? end(next.get(id)!, n + 1) : id
    const here = new Set(sent.map((r) => r.id))
    const moved = [...next.keys()].map((id) => [id, end(id)] as const).filter(([, to]) => here.has(to))
    const whose = (id: string) => ({ person: who.sent.get(id), ...(who.proxied.has(id) && { proxy: true }) })
    const theirs = sent.map((r) => ({ ...visitor(r), sha: r.sha, ...whose(r.id) }))
    const stored = entries.map((r) => r.brief)
    const { ours, pieces, wholes } = apart(stored, theirs)
    for (const e of pieces) came.set(e.id, came.get(sentAs(e))!)
    const list = [...ours, ...pieces, ...theirs.filter((e) => !wholes.has(e.id))].sort(inOrder)
    return {
      wholes: theirs
        .sort(inOrder)
        .flatMap((e) => (wholes.has(e.id) ? { ...e, pieces: wholes.get(e.id)! } : [])),
      entries: list.filter((e) => CHAPTERS.includes(e.chapter)),
      own: list.filter((e) => !CHAPTERS.includes(e.chapter)),
      moved: new Map(moved),
      people: who,
      words: new Map(english.map((w) => [w.zh, w.en])),
      chapters: new Map(chapters.flatMap(({ d }) => ('ours' in d ? [[d.id, d]] : []))),
      others: new Map(chapters.flatMap(({ d }) => ('with' in d ? [[d.id, d as Other]] : []))),
      today: new Map(official.map((r) => [r.chapter, { ...r.now, last: r.last }])),
      at: {
        commit,
        upload: (what) => moment(came.get(what)!.toISOString()),
      },
    }
  }
  async function site() {
    const { rev, checked, head, mode } = await state()
    const key = rev + ' ' + mode
    if (kept?.key !== key) kept = { key, rows: load(mode), history: new Map() }
    const mine = kept!
    const all = await mine.rows.catch((e) => {
      if (kept === mine) kept = undefined
      throw e
    })
    check(checked && all.chapters.size, 'NOT_READY', 503)
    /** Everything the way it was sent in: that is what our files are made of, and what the next one is held against. */
    const asSent = [...all.entries, ...all.own].filter((e) => !e.split).concat(all.wholes)
    const history = (chapter: string) => {
      let found = mine.history.get(chapter)
      if (!found) {
        const sql = 'select now,steps,history from atelier_next.official where chapter=$1'
        found = rows<Official>(sql, [chapter]).then((r) => r[0])
        found.catch(() => mine.history.delete(chapter))
        mine.history.set(chapter, found)
      }
      return found
    }
    /** What a visitor sent in is settled once it is in our file, or the official version has it too: then it
     *  no longer says that something waits, also when ours is not faster any more. */
    const settled = async (e: Brief, c: Chapter) =>
      !!e.sender &&
      e.status !== 'lead' &&
      (c.ours.some((o) => o.sent?.includes(sentAs(e))) ||
        (await standing(e, all.today.get(c.id)!, () => history(c.id))).state === 'already_has_it')
    const view = async (id: string) => {
      const chapter = all.chapters.get(id)!
      const entries = all.entries.filter((e) => e.chapter === id)
      const done = await Promise.all(entries.map((e) => settled(e, chapter)))
      const open = entries.filter((_, i) => !done[i])
      const seen = chapterView(origin, chapter, all.today.get(id)!, open, all.at)
      const note_en = seen.fastest.note && englishOf(seen.fastest.note, all.words)
      return note_en ? { ...seen, fastest: { ...seen.fastest, note_en } } : seen
    }
    /** What one is told apart from: the others there. Our file has all of ours, and of what visitors sent in only what
     *  was put into it. */
    const near = (e: Brief) => {
      if (e.status === 'lead') return []
      const sent = all.chapters.get(e.chapter)?.ours[0]?.sent
      const inside = (x: Brief) => !x.sender || !!sent?.includes(sentAs(x))
      return [...all.entries, ...all.own].filter(
        (x) =>
          ![x.id, sentAs(x)].includes(e.id) &&
          x.chapter === e.chapter &&
          x.status !== 'lead' &&
          (e.sender || inside(x)),
      )
    }
    /** Few look at these, so they are read when somebody does. */
    const official = () => {
      mine.files ??= files(pool)
      mine.files.catch(() => (mine.files = undefined))
      return mine.files
    }
    /** The rooms of every file that something can be sent in for. */
    const rooms = () => {
      const sql = `select chapter as id,now from atelier_next.official
        where chapter=any($1) order by array_position($1,chapter)`
      mine.rooms ??= rows<{ id: string; now: Now }>(sql, [SENDABLE]).then((list) =>
        allRooms(
          list.map(({ id, now }) => fileRooms(id, now)),
          all.chapters,
        ),
      )
      mine.rooms.catch(() => (mine.rooms = undefined))
      return mine.rooms
    }
    /** What is said about one of them, and what was found here that is in it too. */
    const found = async (id: string) => {
      const files = await official()
      const f = files.get(id)!
      if (f.b.kind === 'side') return undefined
      let went = all.others.get(id)
      // Its own file passed in the real game as well, before it came here. The newer one counts.
      const c = all.chapters.get(id)
      const own = c?.ours[0]
      let earlier: string[] = []
      if (own && !(went?.run && went.run.frames <= own.frames)) {
        // Only what is in that file. Others can have come later, or gave way to something in it.
        const mine = all.own.filter((e) => e.chapter === id && e.status !== 'lead')
        const states = mine.map((e) => [e.id, inOurs(e, c, near(e))])
        const those = (state: 'now' | 'before') => states.flatMap(([id, is]) => (is === state ? [id] : []))
        const run = { frames: own.frames, at: all.at.upload(own.sha), official: went?.run?.official }
        earlier = went?.run ? went.with : []
        const gone = [...(went?.gone ?? []), ...those('before')]
        went = { id, run, with: those('now'), not: went?.not ?? [], gone }
      }
      return ours(f, files, [...all.entries, ...all.own], went, earlier)
    }
    /** The same with how many places its frames come from, and which. */
    const counted = async (id: string) => {
      const its = await found(id)
      const shares = sharesOf([...all.entries, ...all.own], all.others.get(id), its)
      return {
        its: its && { ...its, ...(shares && { places: shares.filter((x) => x.frames).length }) },
        shares,
      }
    }
    /** What can be downloaded of one: what was played when it took the time that its page tells. */
    const zip = async (id: string) => {
      const { zip, run } = all.others.get(id) ?? {}
      return zip && (await found(id))?.run?.frames === run?.frames ? zip : undefined
    }
    /** The other way round: the files that a change is of use in, in the order of `USES`. */
    const uses = () => {
      const turn = async () => {
        const home = new Map([...all.entries, ...all.own].map((e) => [e.id, e.chapter]))
        const files = await official()
        const out = new Map<string, AlsoIn>()
        for (const file of USES.filter((id) => files.has(id))) {
          const its = await found(file)
          for (const how of ['done', 'apart', 'stuck', 'waiting'] as const)
            for (const id of its?.[how] ?? []) {
              if (home.get(id) === file) continue
              if (!out.has(id)) out.set(id, { done: [], stuck: [], waiting: [] })
              // It was played there, whatever else is in that file by now.
              out.get(id)![how === 'apart' ? 'done' : how].push(file)
            }
        }
        return out
      }
      mine.uses ??= turn()
      mine.uses.catch(() => (mine.uses = undefined))
      return mine.uses
    }
    const score = () => {
      const state = async (e: Brief) =>
        (await standing(e, all.today.get(e.chapter)!, () => history(e.chapter))).state
      mine.scores ??= scores({ ...all, state })
      mine.scores.catch(() => (mine.scores = undefined))
      return mine.scores
    }
    /** Every file of ours there was of a chapter, or of a file with changes of its own. */
    const steps = async (id: string) => {
      const byId = new Map(asSent.map((e) => [e.id, e]))
      const { versions } = all.chapters.get(id)!
      const official = (await history(id)).history
      return ourSteps(origin, id, versions, official, (v) => peopleIn(all.people, v, byId))
    }
    const known = { ...all, rev, checked, head, mode, history, asSent }
    return { ...known, view, near, official, rooms, counted, zip, uses, score, steps }
  }
  const tracksOf = async (chapter: string): Promise<Track[]> =>
    (
      await rows<{ sha: string; d: Omit<Track, 'sha'> }>(
        'select sha,d from atelier_next.tracks where chapter=$1',
        [chapter],
      )
    ).map((r) => ({ sha: r.sha, ...r.d }))
  /** Also those that were drawn for files in the list, until the sync brings them. */
  const allTracks = async (chapter: string): Promise<Track[]> => {
    const [synced, drawn] = await Promise.all([
      tracksOf(chapter),
      rows<{ sha: string; d: Omit<Track, 'sha'> }>(`select w.sha,w.d from ${DRAWN} where l.chapter=$1`, [
        chapter,
      ]),
    ])
    const has = new Set(synced.map((t) => t.sha))
    return [...synced, ...drawn.filter((t) => !has.has(t.sha)).map((t) => ({ sha: t.sha, ...t.d }))]
  }

  /** With `rev` in the address the page knows what it asks for, so the answer may be kept. Not for long
   *  once visitors can send things in: what one of them takes back should be gone everywhere. */
  function keep(c: Context, { rev, mode }: { rev: number; mode: Mode }) {
    const asked = c.req.query('rev')
    const fresh = asked ? 'no-store' : `public, max-age=0, s-maxage=30, ${LAST}`
    const known = `public, max-age=300, s-maxage=${mode === 'off' ? 86400 : 600}, ${LAST}`
    c.header('Cache-Control', asked === String(rev) ? known : fresh)
  }
  /** For addresses that hold a hash or a commit: what they lead to never changes. */
  const forever = (c: Context) =>
    c.header('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable')
  const shortly = (c: Context) => c.header('Cache-Control', `public, max-age=0, s-maxage=60, ${LAST}`)
  const chapterId = (s: string, all = CHAPTERS) => {
    const id = s.replace(/\.json$/, '').toUpperCase()
    check(all.includes(id), 'NOT_FOUND', 404)
    return id
  }

  app.use('/api/next/*', async (c, next) => {
    c.header('X-Robots-Tag', 'noindex')
    await next()
  })
  archiveRoutes(app, db, origin)
  app.get('/api/next/index.json', async (c) => {
    // The page takes what is here and looks at GitHub afterwards. Anyone else gets a fresh answer.
    if (!c.req.query('quick')) await checkOfficial(pool, github)
    const s = await site()
    const routed = new Set(
      (await rows<{ chapter: string }>('select distinct chapter from atelier_next.tracks')).map(
        (r) => r.chapter,
      ),
    )
    const top = async (e: Brief) => ({
      ...(await head(
        origin,
        e,
        s.today.get(e.chapter)!,
        () => s.history(e.chapter),
        routed.has(e.chapter),
        s.at,
      )),
      ...inEnglish(e, s.words),
    })
    keep(c, s)
    return c.json({
      about: s.mode === 'off' ? ABOUT : ABOUT + ABOUT_DESK + (cloud ? ABOUT_CLOUD : ''),
      rev: s.rev,
      official_repo: GITHUB,
      official_checked: s.checked.toISOString(),
      official_commit: s.head ?? '',
      maybe_outdated: Date.now() - s.checked.getTime() > DAY,
      ...(s.mode !== 'off' && { desk: s.mode, ...(cloud && { at_once: true as const }) }),
      ...(s.moved.size > 0 && { moved: Object.fromEntries(s.moved) }),
      chapters: Object.fromEntries(await Promise.all(CHAPTERS.map(async (id) => [id, await s.view(id)]))),
      count: s.entries.length,
      entries: await Promise.all(s.entries.map(top)),
      other_kinds: await Promise.all(s.own.map(top)),
      ...(s.wholes.length > 0 && {
        wholes: await Promise.all(s.wholes.map(async (e) => ({ ...(await top(e)), pieces: e.pieces }))),
      }),
      people: Object.fromEntries(s.people.signs),
    } satisfies Index)
  })
  app.post('/api/next/check', async (c) => {
    const changed = await checkOfficial(pool, github)
    const { rev, checked } = await site()
    return c.json({ changed, rev, checked: checked.toISOString() })
  })
  app.get('/api/next/chapters/:chapter', async (c) => {
    const id = chapterId(c.req.param('chapter'))
    const s = await site()
    const [o, tracks] = await Promise.all([s.history(id), tracksOf(id)])
    const view = await s.view(id)
    const base = view.behind ? versionOf(o, s.chapters.get(id)!.ours[0].base.text) : -1
    const drawn = tracks.find((t) => t.sha === o.now.text.split('-')[0])
    keep(c, s)
    return c.json({
      id,
      ...view,
      updates: base < 0 ? [] : updatesSince(o, base).filter((u) => u.d || u.rooms.length),
      steps: o.steps.map(([, by, frames, change, commit]) => ({
        date: s.at.commit(commit),
        by,
        frames,
        change,
        commit,
      })),
      rooms_without_route: drawn?.without ?? null,
      versions: await s.steps(id),
    } satisfies ChapterPage)
  })
  /** The files of the official repository, of every kind. */
  app.get('/api/next/official.json', async (c) => {
    const s = await site()
    const files = [...(await s.official()).values()]
    const all = await Promise.all(files.map(async (f) => fileHead(origin, f, (await s.counted(f.b.id)).its)))
    keep(c, s)
    return c.json({ about: ABOUT_FILES, rev: s.rev, files: all } satisfies FileList)
  })
  app.get('/api/next/official/:file{[a-z0-9-]+\\.json}', async (c) => {
    const s = await site()
    const id = baseline(c.req.param('file').slice(0, -5))?.id
    const found = id && (await s.official()).get(id)
    check(found, 'NOT_FOUND', 404)
    keep(c, s)
    const { ours, versions } = (found.b.kind !== 'side' && s.chapters.get(id)) || {}
    const { its, shares } = await s.counted(id)
    const page = filePage(origin, found, its, ours?.[0], await s.zip(id), shares)
    const all = versions && (await s.steps(id))
    return c.json({ ...page, ...(all && { versions: all }) } satisfies FilePage)
  })
  /** The files that were played, to be put over the official ones. Only the ones of now are kept, so an address
   *  with an older checksum leads to those as well. */
  app.get('/api/next/official/:file{[a-z0-9-]+\\.zip}', async (c) => {
    const s = await site()
    const id = baseline(c.req.param('file').slice(0, -4))?.id
    const zip = id && (await s.official()).has(id) && (await s.zip(id))
    check(zip, 'NOT_FOUND', 404)
    const [file] = await rows<{ body: Buffer }>('select body from atelier_next.files where sha=$1', [zip.sha])
    check(file, 'NOT_FOUND', 404)
    if (c.req.query('sha') === zip.sha.slice(0, 12)) forever(c)
    else shortly(c)
    c.header('Content-Type', 'application/zip')
    c.header('Content-Disposition', `attachment; filename="${zip.name}"`)
    c.header('X-SHA256', zip.sha)
    return c.body(new Uint8Array(file.body))
  })
  /** For comparing a file: every version it could have been made from, and what is already here. */
  app.get('/api/next/history/:chapter', async (c) => {
    const id = chapterId(c.req.param('chapter'), SENDABLE)
    const s = await site()
    const { now, history } = await s.history(id)
    const real = framesNow(id, now, s)
    keep(c, s)
    return c.json({
      id,
      now: {
        commit: now.commit,
        date: moment(history.v.findLast((v) => v[3] === now.commit)![0]),
        kind: now.kind,
        frames: now.frames,
        time: now.time,
        ...(real < now.frames && { played: real }),
      },
      history: { h: history.h, v: history.v.map(([date, ...rest]) => [moment(date), ...rest]) },
      commands: [...new Set([...s.chapters.values()].flatMap((x) => x.commands))].sort(),
      ours: s.chapters.get(id)?.ours[0]?.rooms ?? [],
      collected: collected(s.chapters.get(id)),
      entries: s.asSent
        .filter((e) => e.chapter === id && e.after && e.status !== 'lead')
        .map((e) => ({ id: e.id, before: e.before, after: e.after! })),
    } satisfies HistoryPage)
  })
  /** By the public name, which is in the address of their page. The number of an account is never told. */
  app.get('/api/next/people/:name{.+\\.json}', async (c) => {
    const s = await site()
    const asked = c.req.param('name').slice(0, -5).normalize('NFKC').toLowerCase()
    const [name, found] = [...(await s.score())].find(([name]) => name.toLowerCase() === asked) ?? []
    check(name && found, 'NOT_FOUND', 404)
    keep(c, s)
    return c.json({
      name,
      ...found,
      entries: found.entries.map((e) => e.id),
      ...(s.people.open.has(name) && { no_account: true as const }),
    } satisfies PersonPage)
  })
  /** What was uploaded, batch by batch, the newest first, and what the official version did since the first. */
  app.get('/api/next/updates.json', async (c) => {
    const s = await site()
    const told = await rows<{ time: Date; log: Log }>(
      "select time,d->'log' as log from atelier_next.syncs where d ? 'log' order by id desc",
    )
    // One a visitor sent in is a batch of its own, for as long as it is on the site.
    const sent = s.asSent.flatMap(({ id, chapter, rooms, frames, status, by, sender }): Batch[] => {
      if (!sender) return []
      const add = [{ id, chapter, rooms, frames, status, by }]
      return [{ at: s.at.upload(id), by: sender, sent: true, add, change: [], gone: [], files: [] }]
    })
    const ours = told.map(({ time, log }) => ({ at: moment(time.toISOString()), ...log }))
    const first = ours.at(-1)
    const official = first ? await since(pool, await s.official(), first.at) : []
    keep(c, s)
    const batches = credited(ours, sent)
    return c.json({ rev: s.rev, batches, official, notices: NOTICES } satisfies Updates)
  })
  app.get('/api/next/rooms.json', async (c) => {
    const s = await site()
    keep(c, s)
    return c.json({ chapters: await s.rooms() } satisfies RoomList)
  })
  /** A chapter file as lines: the official one by commit, from GitHub, or ours by its SHA-256. */
  app.get('/api/next/text/:chapter/:version{[0-9a-f]+\\.json}', async (c) => {
    const id = baseline(c.req.param('chapter'))?.id
    check(id, 'NOT_FOUND', 404)
    const version = c.req.param('version').slice(0, -5)
    const { chapters, history, mode } = await site()
    if (version.length === 40) {
      const text = await officialText(github, await history(id), version)
      forever(c)
      return c.json(text satisfies TextPage)
    }
    const [ours] = await rows<{ name: string; body: Buffer }>(
      "select name,body from atelier_next.files where left(sha,12)=$1 and chapter=$2 and name not like '%.zip'",
      [version, id],
    )
    const theirs = ours || mode === 'off' ? undefined : await sentFile(version, id)
    const file = ours ?? theirs
    check(file, 'NOT_FOUND', 404)
    const lines = split(file.body.toString())
    let reads: Reads = {}
    if (readsOf(lines).length) {
      // What it still reads is the official file, as it was in the version this one was made on.
      const [entry] = await rows<{ commit: string }>(
        `select brief->'base'->>'commit' as commit from atelier_next.entries
         where chapter=$1 and left(d->'download'->>'sha',12)=$2 limit 1`,
        [id, version],
      )
      const { ours: files = [], older = [] } = chapters.get(id) ?? {}
      const whole = [...files, ...older].find((v) => v.sha.startsWith(version))
      const commit = whole?.base.commit ?? entry?.commit ?? theirs?.commit
      check(commit, 'NOT_FOUND', 404)
      reads = (await officialText(github, await history(id), commit)).reads
    }
    if (ours) forever(c)
    else shortly(c)
    return c.json({ path: file.name, lines, reads } satisfies TextPage)
  })
  const textOf = async (sha: string) =>
    (
      await rows<{ body: Buffer }>('select body from atelier_next.files where sha=$1', [sha])
    )[0]?.body.toString()
  /** A file that a visitor sent in and that is in the list. */
  async function sentFile(sha: string, chapter?: string) {
    const [file] = await rows<{ sha: string; name: string; commit: string; body: Buffer }>(
      `select sha,body,entry->'download'->>'name' as name,entry->'base'->>'commit' as commit
       from atelier_desk.listed where left(sha,12)=$1 and ($2::text is null or chapter=$2) limit 1`,
      [sha, chapter],
    )
    return file && { ...file, body: gunzipSync(file.body) }
  }
  app.get('/api/next/files/:sha{[0-9a-f]{12}}/:name', async (c) => {
    const sha = c.req.param('sha')
    const [ours] = await rows<{ sha: string; name: string; body: Buffer }>(
      "select sha,name,body from atelier_next.files where left(sha,12)=$1 and name not like '%.zip'",
      [sha],
    )
    const file = ours ?? ((await state()).mode === 'off' ? undefined : await sentFile(sha))
    check(file, 'NOT_FOUND', 404)
    if (ours) forever(c)
    else shortly(c)
    c.header('Content-Type', 'text/plain; charset=utf-8')
    // One file can be the whole one and that of its last change. It is called what the address calls it.
    const asked = c.req.param('name')
    const name = /^.{1,80}\.tas$/i.test(asked) ? asked : file.name
    c.header('Content-Disposition', `attachment; filename="${name.replace(/[^\w .-]/g, '_')}"`)
    c.header('X-SHA256', file.sha)
    return c.body(new Uint8Array(file.body))
  })
  const piece = async (c: Context, sql: string, values: unknown[], keep = forever) => {
    const [found] = await rows<{ body: Buffer | null }>(sql, values)
    check(found?.body, 'NOT_FOUND', 404)
    keep(c)
    c.header('Content-Type', 'application/json; charset=utf-8')
    return c.body(gunzipSync(found.body).toString())
  }
  app.get('/api/next/routes/:sha{[0-9a-f]{12}(?:-[0-9a-f]{6})?}/:n{[0-9]{1,4}\\.json}', async (c) => {
    const at = [c.req.param('sha').slice(0, 12), parseInt(c.req.param('n'))]
    const [synced] = await rows('select from atelier_next.tracks where sha=$1', at.slice(0, 1))
    if (synced || (await state()).mode === 'off')
      return piece(c, 'select body from atelier_next.track_rooms where sha=$1 and n=$2', at)
    // Whoever sent the file can take it back, and this goes with it.
    return piece(c, `select pieces[$2::int+1] as body from ${DRAWN} where w.sha=$1`, at, shortly)
  })
  app.get('/api/next/maps/:sha{[0-9a-f]{12}\\.json}', (c) =>
    piece(c, 'select body from atelier_next.maps where sha=$1 limit 1', [c.req.param('sha').slice(0, 12)]),
  )
  /** `uploaded`: for one that is not on the site yet. */
  async function pageOf(e: Brief & Detail, uploaded?: string) {
    const s = await site()
    const [o, tracks, maps] = await Promise.all([
      s.history(e.chapter),
      s.mode === 'off' ? tracksOf(e.chapter) : allTracks(e.chapter),
      rows<{ room: string; sha: string }>('select room,sha from atelier_next.maps where chapter=$1', [
        baseline(e.chapter)!.of ?? e.chapter,
      ]),
    ])
    const at = uploaded ? { ...s.at, upload: () => uploaded } : s.at
    const top = await head(origin, e, o.now, async () => o, tracks.length > 0, at)
    const { pieces } = s.wholes.find((w) => w.id === e.id) ?? {}
    const drawn = new Map(maps.map((m) => [m.room, m.sha]))
    return {
      ...page(origin, top, e, o, s.chapters.get(e.chapter), tracks, drawn, s.near(e)),
      ...inEnglish(e, s.words),
      ...(pieces && { pieces }),
    }
  }
  // The number of a chapter comes first, or the name of a file that has none. Other names are other addresses.
  const named = BASELINES.flatMap(({ id }) => (/^\d/.test(id) ? [] : [id])).join('|')
  app.get(`/api/next/:id{(?:[0-9]|(?:${named})-)[a-z0-9-]*\\.json}`, async (c) => {
    const id = c.req.param('id').slice(0, -5)
    const s = await site()
    const [ours] = await rows<{ brief: Brief; d: Detail }>(
      'select brief,d from atelier_next.entries where id=$1',
      [id],
    )
    const [theirs] =
      ours || s.mode === 'off'
        ? []
        : await rows<Listed & { video: string | null }>(
            'select id,sha,entry,sender,played,sent,video from atelier_desk.listed where id=$1',
            [id],
          )
    if (!ours && !theirs && s.moved.has(id)) {
      keep(c, s)
      return c.redirect(`/api/next/${s.moved.get(id)}.json`)
    }
    // One of several is only here together with what it was sent in as.
    const piece = ours?.brief.split && [...s.entries, ...s.own].find((e) => e.id === id)
    check(theirs ?? (ours?.brief.split ? piece : ours), 'NOT_FOUND', 404)
    const simulated = theirs && (await rows<{ yes: boolean }>(SIMULATED, [id]))[0]?.yes
    const whose = { person: s.people.sent.get(id), ...(s.people.proxied.has(id) && { proxy: true }) }
    const [answer, uses] = await Promise.all([
      pageOf(
        ours ? { ...ours.brief, ...piece, ...ours.d } : { ...visitor({ ...theirs, simulated }), ...whose },
      ),
      s.uses(),
    ])
    keep(c, s)
    const [also_in, video] = [uses.get(id), theirs?.video]
    return c.json({ ...answer, ...(also_in && { also_in }), ...(video && { video }) } satisfies Page)
  })

  const shared = deskRoutes(
    app,
    db,
    origin,
    github,
    {
      mode: async () => (await state()).mode,
      known: async () => {
        const s = await site()
        const { chapters, others, history } = s
        return {
          chapters,
          others,
          entries: s.asSent,
          history,
          rooms: await s.rooms(),
          file: textOf,
        }
      },
      page: pageOf,
      people: async () => (await site()).score(),
    },
    tryOut,
    cloud,
    later,
  )
  accountRoutes(app, db, shared)
  return { on: shared.on }
}
