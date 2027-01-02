// Turns stored rows into what the pages and the JSON show. Marks, line numbers and "the fastest
// version" are worked out here on every request, against the official version of the moment.
import {
  chapterState,
  clock,
  fastest,
  gameCheck,
  mark,
  roomOf,
  shared,
  type Fingerprint,
  type GameCheck,
  type History,
  type Timing,
  type Version,
} from '../next/core.js'
import type {
  Batch,
  ChapterView,
  Head,
  OurFile,
  OurStep,
  Page,
  RoomWays,
  Standing,
  Way,
} from '../next/api.js'
import {
  REPOSITORY,
  encode,
  moment,
  roomsNow,
  updatesSince,
  versionOf,
  type Now,
  type Official,
  type Step,
} from './next-official.js'
import { hash } from './core.js'
import type { Block } from './next-diff.js'
import type { Brief, Chapter, Detail, Older, OurVersion, Ours, TrackInfo } from './next-data.js'
import { sentAs } from './next-split.js'

export const GITHUB = 'https://github.com/' + REPOSITORY
/** Today's official version, with the last change of its timing. */
export type Today = Now & { last: Step }
export type Track = TrackInfo & { sha: string }
/** In UTC: when an official commit was made, and when an entry or a file came to this site. For what a visitor sent
 *  in that is when it was sent. */
export type Times = { commit: (sha: string) => string; upload: (what: string) => string }

const STATE: Record<ReturnType<typeof chapterState>, ChapterView['state']> = {
  fast: 'faster_than_official',
  wait: 'changes_waiting',
  lead: 'leads_only',
  none: 'nothing_yet',
}
const CHECK: Record<GameCheck, ChapterView['fastest']['game_check']> = {
  yes: 'pass',
  no: 'fail',
  not: 'unknown',
}
/** Where the official repository shows a file, and every change of it. */
export const there = (path: string) => ({
  url: `${GITHUB}/blob/HEAD/${encode(path)}`,
  history: `${GITHUB}/commits/HEAD/${encode(path)}`,
})
export const fileUrl = (origin: string, f: { sha: string; name: string }) =>
  `${origin}/api/next/files/${f.sha.slice(0, 12)}/${encodeURIComponent(f.name)}`

/** Every file of ours of one chapter, or of a file of another kind that has changes of its own. */
export function ourSteps(
  origin: string,
  id: string,
  versions: OurVersion[] = [],
  { v }: History,
  /** The public names of those among its finders who have an account. */
  people: (version: OurVersion) => Record<string, string>,
): OurStep[] {
  const version = (commit: string) => v.find((x) => x[3] === commit)
  return versions.map((own, i) => {
    const { sha, at, early, time, frames, base, by, places } = own
    const before = versions[i - 1]
    const official = version(base)
    const name = i === versions.length - 1 ? id + '.tas' : `${id}_${sha.slice(0, 12)}.tas`
    return {
      date: at,
      ...(early && { early }),
      by: by.join('、'),
      people: people(own),
      time,
      frames,
      change: frames - (before?.frames ?? official?.[2] ?? frames),
      places,
      ...(before &&
        before.base !== base &&
        official && {
          onto: { commit: base, date: moment(official[0]), by: official[1], url: `${GITHUB}/commit/${base}` },
        }),
      file: fileUrl(origin, { sha, name }),
    }
  })
}
export function chapterView(
  origin: string,
  chapter: Chapter,
  now: Today,
  /** Without those of visitors that are settled. */
  entries: Brief[],
  at: Times,
): ChapterView {
  type Candidate = Version & { own?: Ours }
  const versions: Candidate[] = [
    { ...now, src: 'official', real: true },
    ...chapter.ours.map((own): Candidate => ({
      ...own,
      src: 'atelier',
      kind: own.timing,
      real: own.game,
      base: { sig: own.base.sig },
      own,
    })),
  ]
  const f = fastest(versions)
  const official = {
    time: now.time,
    frames: now.frames,
    timing: now.kind,
    date: at.commit(now.last[4]),
    by: now.last[1],
    commit: now.commit,
    updated: at.commit(now.commit),
    ...there(now.path),
  }
  const file = ({ own }: Candidate): OurFile => ({
    time: own!.time,
    frames: own!.frames,
    timing: own!.timing,
    date: at.upload(own!.sha),
    by: own!.by,
    ...(own!.level && { level: true as const }),
    file: fileUrl(origin, own!),
    needs: own!.reads,
    made_on: { commit: own!.base.commit, date: own!.base.date },
  })
  const { own } = f.best
  const { tested } = chapter
  return {
    state: STATE[chapterState(versions, entries)],
    faster_by: f.official.frames - f.best.frames,
    fastest: {
      ...(own ? { from: 'atelier', ...file(f.best) } : { from: 'official', ...official }),
      game_check: CHECK[gameCheck(tested, f.best)],
      note: (!own && tested.sig === now.sig && tested.note) || null,
    },
    official,
    behind: f.behind,
    waiting: f.waiting.map(file),
    overtaken: f.beaten.map(file),
  }
}

/** Every batch that came in, with each change under the name of whoever sent it in. When something of a visitor
 *  goes into our file of a chapter, it is the visitor who made that faster: that is told in the batch it came with,
 *  and the sync that put it there names only what it brought besides.
 *
 *  Of two that were sent in, the later one can be in our file first. So the times are not those that the file had
 *  on the day. What each batch saved is laid end to end in the order in which the batches are told, back from the
 *  time that the file has now. */
export function credited(syncs: Batch[], sent: Batch[]): Batch[] {
  const theirs = new Map(sent.map((b) => [b.add[0].id, { ...b }]))
  /** What each file has now, */
  const end = new Map<string, number>()
  /** and what the official version did between a sync and the next one that has the file. */
  const jumps = syncs.map((b): Batch => ({ ...b, add: [], change: [], gone: [], files: [] }))
  const next = new Map<string, Timing>()
  for (const [i, { files }] of syncs.entries())
    for (const { chapter, was, now } of files) {
      const beat = next.get(chapter)
      if (!beat) end.set(chapter, now.frames)
      else if (beat.frames !== now.frames) jumps[i].files.push({ chapter, was: now, now: beat })
      next.set(chapter, was)
    }
  const ours = syncs.map((b): Batch => {
    const files = b.files.flatMap(({ chapter, was, now }) => {
      let at = was
      for (const e of b.add) {
        const own = e.chapter === chapter && theirs.get(e.id)
        if (own) own.files = [{ chapter, was: at, now: (at = timing(at.frames - e.frames)) }]
      }
      const level = b.add.some((e) => e.chapter === chapter && e.by_room)
      return at.frames === now.frames && !level ? [] : [{ chapter, was: at, now }]
    })
    return { ...b, files, add: b.add.filter((e) => !theirs.has(e.id)) }
  })
  const line = [...ours.flatMap((b, i) => [jumps[i], b]), ...theirs.values()]
  return line
    .sort((a, b) => b.at.localeCompare(a.at))
    .flatMap((b) => {
      const files = b.files.map(({ chapter, was, now }) => {
        const to = end.get(chapter)!
        const from = to + was.frames - now.frames
        end.set(chapter, from)
        return { chapter, was: timing(from), now: timing(to) }
      })
      const told = !jumps.includes(b) && [b.add, b.change, b.gone, files].some((list) => list.length)
      return told ? [{ ...b, files }] : []
    })
}
const timing = (frames: number) => ({ time: clock(frames), frames })

/** What the official file did to the rooms of an entry since the entry was made. */
export async function standing(e: Brief, now: Now, history: () => Promise<Official>): Promise<Standing> {
  const rooms = roomsNow(now)
  if (!mark(e, rooms, [])) return { state: 'unchanged' }
  const o = await history()
  const m = mark(e, rooms, updatesSince(o, versionOf(o, e.base.text)))!
  return {
    state: ({ has: 'already_has_it', part: 'partly_has_it', moved: 'base_changed' } as const)[m.kind],
    ...(m.rooms && { rooms: m.rooms }),
    same_inputs: !!m.same,
    same_find: !!m.told && m.kind === 'has',
    commit: m.update?.commit,
    date: m.update?.date,
    by: m.update?.who,
    frames: m.update ? -m.update.d : null,
  }
}
export async function head(
  origin: string,
  e: Brief,
  now: Now,
  history: () => Promise<Official>,
  route: boolean,
  at: Times,
): Promise<Head> {
  const { file, commit, date, by, time, frames, timing, text } = e.base
  return {
    id: e.id,
    chapter: e.chapter,
    rooms: e.rooms,
    part: e.part,
    frames: e.frames,
    ...(e.by_room && { by_room: e.by_room }),
    status: e.status,
    how: e.how,
    ...(e.short && { short: e.short, short_en: e.short_en, short_by: e.short_by }),
    by: e.by,
    ...(e.sender && { sender: e.sender, ...(e.person && { person: e.person }) }),
    ...(e.proxy && { proxy: true as const }),
    ...(e.split && { sent_with: { whole: e.split.of, nth: e.split.nth, of: e.split.all } }),
    uploaded: at.upload(e.id),
    ...(e.status === 'lead'
      ? {
          ...{ gap: e.gap, gap_size: e.gap_size, done_by: e.done_by },
          ...(e.zero_by && { zero_by: e.zero_by }),
          plays_through: e.plays_through,
        }
      : { alone: e.alone ?? null, with: e.with ?? [] }),
    official: await standing(e, now, history),
    base: {
      file,
      commit,
      date,
      by,
      time,
      frames,
      timing,
      current: text === now.text,
      url: `${GITHUB}/blob/${commit}/${file}`,
    },
    ...(e.on && { made_on: { time: e.on.time, frames: e.on.frames, file: fileUrl(origin, e.on) } }),
    route,
    json: `${origin}/api/next/${e.id}.json`,
  }
}

/** Said of the keys of a lead, whoever sent it. */
const NOT_DONE = '这是线索的按键，没做成，也没核过。'
const APPLY =
  '在 file 里把 from 到 to 这几行换成 new。fits_official_now 为 true 时，行号按官方版现在的文件算；' +
  '为 false 时，按 base.commit 那一版算。几处一起套，从后往前换，行号才不会错位。'
const APPLY_ON =
  '这一条是在收录版上接着改的：先下载 made_on 里的 file，在那一份里把 from 到 to 这几行换成 new。' +
  '几处一起套，从后往前换，行号才不会错位。改好的整份在 download。'
/** The same where lines of a file it reads are among them. */
const APPLY_ON_READ =
  '这一条是在收录版上接着改的：先下载 made_on 里的 file。改的是哪个文件看每一处的 file，是它自己，' +
  '或者是它读的官方版文件，在那里把 from 到 to 这几行换成 new。' +
  '几处一起套，从后往前换，行号才不会错位。改好的整份在 download。'
const APPLY_SHARED = (files: string[]) =>
  `${files.join('、')} 不只这一份在用，在里面直接改会连别的一起变。只要这一份的话，用 download 的整份。`
/** Everything about one entry. */
export function page(
  origin: string,
  top: Head,
  e: Brief & Detail,
  o: Official,
  /** What is ours of the chapter, and what was. */
  c: Mine | undefined,
  tracks: Track[],
  /** Address of the map of each room, by the name the game has for it. */
  maps: Map<string, string>,
  /** Other changes of the chapter. */
  others: Brief[],
): Page {
  const { now } = o
  const { ours: [ours] = [], older = [] } = c ?? {}
  const place = new Map(now.rooms.map(([room, hash, ...at]) => [room, { hash, at }]))
  const before = new Map(e.before)
  /** How far a line of the base has moved in today's file. null when the room is not the same there. Of a room that
   *  begins in another file nobody knows, unless nothing has changed at all. Nor of one that is only written in
   *  another way, with the same keys: that is not among the changed ones, so its place is not known. */
  const moved = ({ room, file }: Block) => {
    const was: Detail['places'][string] | undefined = e.places[room]
    if (file !== was?.[0]) return now.text === e.base.text ? 0 : null
    const is = place.get(room)
    const same = is?.hash === before.get(room) && is?.at[0] === was[0] && is.at[2] === was[2]
    return same ? is.at[1] - was[1] : null
  }
  const official = tracks.find((t) => t.sha === now.text.split('-')[0])
  const compare = e.before.map(([room]): RoomWays => {
    // Ours plays the room the way of somebody else by now.
    const left = fate(e, room, ours, others) !== undefined
    const versions = ways(room, e, o, ours, tracks, older, left)
    const [sha, , n] = versions.find((v) => v.route)?.route?.split(/[-/]/) ?? []
    const name = sha && tracks.find((t) => t.sha === sha)!.rooms[+n]
    return {
      room,
      // Where it begins in our file. Told alone it is the only change there.
      start: left ? 0 : (e.starts?.[room] ?? 0),
      others: others.filter((x) => x.before.some(([r]) => r === room)).map((x) => x.id),
      map: name ? maps.get(name) : undefined,
      // What stands before the first label is never drawn.
      never: !room || (!sha && !!official && !(room in official.labels)),
      versions,
      against: e.on && versions.find((v) => v.id !== 'new' && e.on!.sha.startsWith(v.text))?.id,
    }
  })
  /** The new keys, line by line and as a whole file. */
  const keys = (file: NonNullable<Detail['download']>, blocks: Block[], read = shared(blocks, now.path)) => ({
    changes: blocks.map((b) => {
      // Those of a change that was made on our file are lines of that one.
      const by = e.on ? null : moved(b)
      return { ...b, from: b.from + (by ?? 0), to: b.to + (by ?? 0), fits_official_now: by !== null }
    }),
    apply:
      (e.status === 'lead' ? NOT_DONE : '') +
      (!e.on ? APPLY : read.length ? APPLY_ON_READ : APPLY_ON) +
      (read.length ? APPLY_SHARED(read) : ''),
    download: {
      url: fileUrl(origin, file),
      name: file.name,
      time: file.time,
      frames: file.frames,
      includes: e.with ?? [],
      replayed: file.replayed,
      needs: file.needs,
    },
  })
  if (e.status === 'lead')
    return {
      ...top,
      tried: e.tried ?? [],
      sure: e.sure,
      official_lines: e.before.flatMap(([room]) => {
        const at = place.get(room)?.at
        return at ? [{ room, file: at[0], from: at[1], to: at[1] + at[2] - 1 }] : []
      }),
      ...(e.download && keys(e.download, e.blocks!)),
      compare,
    }
  return {
    ...top,
    detail: e.detail,
    merged: merged(e, c, others),
    caught_up: caughtUp(e, o),
    flag: e.flag,
    alone_note: e.alone_note,
    checked_with: e.checked_with ?? [],
    ...keys(e.download!, e.blocks!),
    compare,
  }
}

function caughtUp({ caught, base }: Brief & Detail, o: Official): Page['caught_up'] {
  if (!caught) return undefined
  const { commit, rooms, frames } = caught
  // The version it was made on has the update in it, so it is not one of those since.
  const all = updatesSince(o, 0).slice(0, Math.max(versionOf(o, base.text), 0))
  const u = all.findLast((u) => u.commit === commit)
  return { was_frames: frames, rooms, commit, date: u?.date, by: u?.who, frames: u ? -u.d : null }
}
const keyIn = (keys: Fingerprint[] | undefined, room: string) => keys?.find(([r]) => r === room)?.[1]
/** What became in our file of the way that an entry plays a room. `on`: somebody went on from it, and ours has what
 *  came of that. `gone`: ours has a file that somebody made without ours, or what came of that one. Nothing when it is
 *  there as it is, or put together with something else of ours. */
function fate(e: Brief, room: string, ours: Ours | undefined, others: Brief[]): 'on' | 'gone' | undefined {
  const [mine, now] = [keyIn(e.after, room), keyIn(ours?.rooms, room)]
  if (!mine || !now || now === mine) return undefined
  const all = others.filter((x) => x.after && x.status !== 'lead')
  /** Theirs is in ours, and was made from the official file. A room that they left alone, or put back, is the official
   *  one there. */
  const whole = all.filter((x) => x.sender && !x.on && ours!.sent?.includes(sentAs(x)))
  const [label, was] = [room.split('#')[0], keyIn(e.before, room)]
  const plays = (x: Brief) => keyIn(x.after, room) ?? (x.rooms.includes(label) ? was : undefined)
  // From the way it is today to all of those before it, as often as somebody went on from another one. Whoever puts
  // a room back leads to a way that was here already.
  const seen = new Set([now])
  for (const key of seen)
    for (const x of all) {
      const from = keyIn(x.after, room) === key && keyIn(x.on?.keys, room)
      if (from) seen.add(from)
    }
  if (seen.has(mine)) return 'on'
  return whole.some((x) => seen.has(plays(x)!)) ? 'gone' : undefined
}

/** What a change saved into, where it was made on something of ours. Those from before it was written down have no
 *  `into`. */
const madeInto = (e: Brief) => e.into?.frames ?? e.on?.frames
type Mine = Pick<Chapter, 'ours' | 'older' | 'versions'>
/** Whether our file has a change, or had it once. All of ours are in it but those that gave way to the official
 *  version, or to a file that somebody made without them. */
export function inOurs(e: Brief, c: Mine | undefined, others: Brief[]): NonNullable<Page['merged']>['state'] {
  const { ours: [ours] = [], older = [], versions = [] } = c ?? {}
  const gone = !!e.after?.length && e.after.every(([room]) => fate(e, room, ours, others) === 'gone')
  if (!e.sender) return ours && !e.taken && !gone ? 'now' : 'before'
  const was = madeInto(e)
  const has = (rooms?: Fingerprint[]) => {
    const keys = new Map(rooms)
    return e.after!.every(([room, h]) => keys.get(room) === h)
  }
  const sent = !!ours?.sent?.includes(sentAs(e))
  if (ours && !gone && (sent || has(ours.rooms))) return 'now'
  // Ours can have something else in that room before this one came. That alone does not say that it ever was in there.
  const written = () => sent || versions.some((v) => v.places.some((x) => x.id === sentAs(e)))
  const once =
    (gone && written()) || older.some((f) => (was === undefined || f.frames < was) && has(f.keys ?? f.rooms))
  return once ? 'before' : 'not_yet'
}
function merged(e: Brief, c: Mine | undefined, others: Brief[]): Page['merged'] {
  const was = madeInto(e)
  return {
    state: inOurs(e, c, others),
    ours: c?.ours[0]?.frames,
    // One of several went in together with the others, and no file of ours has it alone.
    ...(e.sender && was !== undefined && !e.split && { frames: was - e.frames, was }),
  }
}
/** Every way one room was ever played: the official version today, ours, and older official ones. */
export function ways(
  room: string,
  e: Brief & Detail,
  o: Official,
  ours: Ours | undefined,
  tracks: Track[],
  older: Older[] = [],
  /** Our file has something better there that began with this one. */
  left = false,
): Way[] {
  const { h, v } = o.history
  const routeOf = (text: string) => {
    const track = tracks.find((t) => t.sha === text.split('-')[0])
    const n = track?.labels[room]
    // Browsers keep a route for good. The same file can be drawn anew, and then it has another address.
    return n === undefined ? undefined : `${track!.sha}-${hash(track!.made).slice(0, 6)}/${n}`
  }
  /** The same keys can be in many versions: the first one tells who did it, the shown one is drawn. */
  type Seen = { hash: string; first: number; shown: number }
  const seen = new Map<string, Seen>()
  v.forEach(([, , , , , list, text], i) => {
    const hash = list.map((k) => roomOf(h[k])).find(([id]) => id === room)?.[1]
    if (hash === undefined) return
    const way = seen.get(hash)
    if (!way) seen.set(hash, { hash, first: i, shown: i })
    else if (routeOf(text) || !routeOf(v[way.shown][6])) way.shown = i
  })
  const out: Way[] = []
  const official = (id: string, name: string, way: Seen, lines?: Way['lines']) => {
    const [date, by, , commit] = v[way.first]
    const [, , , shown, , , text] = v[way.shown]
    out.push({
      id,
      name,
      source: 'official',
      text: shown,
      hash: way.hash,
      lines,
      commit,
      date: moment(date),
      by,
      route: routeOf(text),
    })
  }
  const today = o.now.rooms.find(([id]) => id === room)
  const before = new Map(e.before).get(room)
  const now = today && seen.get(today[1])
  if (now) official('official', '官方版（现在的）', now, [today[2], today[3], today[4]])
  if (before !== undefined && before !== today?.[1] && seen.has(before))
    official('base', '官方版（底稿）', seen.get(before)!, e.on ? undefined : e.places[room])
  const lead = e.status === 'lead'
  if (!lead || e.after) {
    const own = e.download?.sha.slice(0, 12)
    // Where a lead has the keys that were there before it still comes in another way: worth a look once that is drawn.
    const same = lead && own && routeOf(own) ? new Map(e.on?.keys ?? e.before).get(room) : undefined
    const after = new Map(e.after).get(room) ?? same
    const mine = new Map(ours?.rooms).get(room)
    // Our file no longer has the change once it was built on an official version with one of its own.
    const kept = mine !== undefined && !(mine === today?.[1] && after !== mine)
    const add = (id: string, name: string, text: string, hash: string) =>
      out.push({ id, name, source: 'atelier', text, hash, route: routeOf(text) })
    const never = lead && tracks.some((t) => t.sha === own && t.without.includes(room))
    const its = () => {
      if (!own || after === undefined) return
      // When nobody drew its own file, one of ours that had the very same keys there may have been drawn, or the one
      // that it was sent in with.
      const drawn = [
        ...older.filter((f) => new Map(f.keys ?? f.rooms).get(room) === after).map((f) => f.sha),
        ...(e.split?.file ? [e.split.file] : []),
      ].find((sha) => routeOf(sha.slice(0, 12)))
      add('new', lead ? '这条线索' : '这处的改法', routeOf(own) || !drawn ? own : drawn.slice(0, 12), after)
      if (never) out.at(-1)!.unreached = true
    }
    if (lead || ((e.sender || left) && !(kept && mine === after))) {
      // Our file does not have it, or has it in another form, and may play the room in a third way.
      its()
      if (kept && mine !== today?.[1]) add('ours', '收录版', ours!.sha.slice(0, 12), mine)
    } else if (kept) add('new', '收录版', ours!.sha.slice(0, 12), mine)
    else its()
  }
  const own = out.length
  const earlier = [...seen.values()]
    .filter((way) => way.hash !== today?.[1] && way.hash !== before)
    .sort((a, b) => b.first - a.first)
  const days = new Map<string, number>()
  let plain = 0
  for (const way of earlier) {
    // All that can be drawn, and the last few of the rest.
    if (!routeOf(v[way.shown][6]) && ++plain > 6) continue
    // Addresses hold this, so it is the day as it is written in the history, whoever looks at it.
    const day = v[way.first][0].slice(2, 10).replaceAll('-', '')
    const nth = (days.get(day) ?? 0) + 1
    days.set(day, nth)
    official(`y${day}${nth > 1 ? `n${nth}` : ''}`, '旧版', way)
  }
  // Ours as it was in this room before, behind ours, unless that way is on the list under another name.
  const was = older.find((f) => f.rooms.some(([id]) => id === room))
  const last = new Map(was?.rooms).get(room)
  if (was && last && e.status !== 'lead' && !out.some((way) => way.hash === last)) {
    const text = was.sha.slice(0, 12)
    const way: Way = { id: 'prev', name: '上一版', source: 'atelier', text, hash: last, date: was.at }
    out.splice(own, 0, { ...way, route: routeOf(text) })
  }
  // The file of ours that it was made on, when that is not among them: the room can be the official one there.
  const { on } = e
  const file = on && [ours, ...older].find((f) => f?.sha === on.sha)
  if (on && file && !out.some((way) => way.id !== 'new' && on.sha.startsWith(way.text))) {
    const text = on.sha.slice(0, 12)
    const name = file === ours ? '收录版' : '改自的收录版'
    const hash = new Map(on.keys).get(room)!
    out.splice(own, 0, { id: 'on', name, source: 'atelier', text, hash, route: routeOf(text) })
  }
  return out
}
