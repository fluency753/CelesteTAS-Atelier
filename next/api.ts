// What /api/next answers, and how the pages ask for it. The server uses the same types.
import type { Category } from './baselines.js'
import type { Collected, FileRooms, Fingerprint, History, Kind, Reads, Timing } from './core.js'

export type Status = 'verified' | 'unverified' | 'lead'
/** In UTC, "2030-01-05T12:00:00Z". */
type Time = string
/** What the official file did to the rooms of an entry since the entry was made. */
export type Standing =
  | { state: 'unchanged' }
  | {
      /** `partly_has_it`: only some of its rooms, and ours plays the official ones since then. */
      state: 'already_has_it' | 'partly_has_it' | 'base_changed'
      /** For `partly_has_it`: which ones. */
      rooms?: string[]
      /** The official version now presses the same keys. */
      same_inputs: boolean
      /** Other keys, but looked into: it is the same find. */
      same_find: boolean
      commit?: string
      date?: Time
      by?: string
      /** What that update saved. */
      frames: number | null
    }
export type RoomFrames = { room: string; frames: number }
/** An entry as lists show it. */
export type Head = {
  id: string
  chapter: string
  rooms: string[]
  part?: string
  frames: number
  /** Of a -0f: "frames" is 0, because what it is earlier in one room is lost again in a later one. How many it saves in
   *  each of these rooms, less than 0 where it waits. What is new there, or what it waits for. */
  by_room?: (RoomFrames & { say: string; say_en: string })[]
  status: Status
  how: string
  /** English beside what is said in Chinese. Not there as long as nobody translated it. */
  how_en?: string
  /** The gist of that in a sentence or two. Of our own, once somebody wrote it: always in both languages. Of a -0f it
   *  has a line for each room, "-1f [b-04] what is new" and "+1f [c-01] what it waits for". */
  short?: string
  short_en?: string
  /** Whose words are in it, when they are not all ours, and the message they are from. */
  short_by?: { name: string; url: string }
  by: string[]
  /** The account that sent it in, when it came from a visitor and not from the list of our own. */
  sender?: string
  /** The public name of that account today, for people/<name>.json. Who stands behind `by` in the others is in
   *  `people` of index.json. */
  person?: string
  /** `sender` is an account that only sends in what others found. It counts for whoever stands in `by`, and `person` is
   *  their name, whether they have an account or not. */
  proxy?: true
  /** One of several changes that came in one file: the id of all of them together, which one this is, and of how many.
   *  What the sender said is with the whole. */
  sent_with?: { whole: string; nth: number; of: number }
  /** When it was put on this site. For a lead: when something else was last said about it. */
  uploaded: Time
  /** true: works without any other change. null: never tried on its own. Missing for a lead. */
  alone?: boolean | null
  with?: string[]
  gap?: string
  gap_en?: string
  gap_size?: number
  /** For a lead that came true: the entry that did it. */
  done_by?: string
  /** For a lead of which the frames it has so far are in our file already: the entry with these, a -0f. */
  zero_by?: string
  /** For a lead with a file: that goes from start to finish and takes as long as the one it was made from. */
  plays_through?: boolean
  official: Standing
  base: Timing & {
    file: string
    commit: string
    date: Time
    by: string
    timing: Kind
    /** Still the official version of the chapter today. */
    current: boolean
    url: string
  }
  /** For one that was made on our file of the chapter, and not on the official one: that file. `frames` counts from
   *  there, and `base` is the official version under it. */
  made_on?: Timing & { file: string }
  /** Whether the chapter has any route to draw. */
  route: boolean
  json: string
}
/** One way a room was played. */
export type Way = {
  id: string
  name: string
  source: 'official' | 'atelier'
  /** Address of its text: a commit of the official repository, or the start of a SHA-256 here. */
  text: string
  hash: string
  /** Where the room is in the file the page talks about, when that is not the file above. */
  lines?: [file: string, first: number, length: number]
  commit?: string
  /** When somebody first played the room this way in the official repository. For the last one of ours before
   *  this one, `prev`, when that came here: only the day where nobody knows more. */
  date?: Time
  by?: string
  /** Address of its route in this room, when there is one. */
  route?: string
  /** A lead has other keys here, and does not get this far. */
  unreached?: true
}
export type RoomWays = {
  room: string
  /** On which of our lines the change starts. */
  start: number
  /** Other changes in the same room. */
  others: string[]
  map?: string
  /** No version has a route in this room. */
  never: boolean
  versions: Way[]
  /** Which of them it was made on, when that is not an official one. */
  against?: string
}
export type AlsoIn = Record<'done' | 'stuck' | 'waiting', string[]>
export type Page = Head & {
  /** Nobody has counted yet what it saves in our file: rooms and frames are what the site makes of it. */
  pending?: boolean
  /** Whether our file of the chapter has it. `before`: it had it once, and plays another way there by now. `ours`: the
   *  frames of our file today. Of what a visitor sent in also those of the file that came of it, and `was`: the one
   *  before that. */
  merged?: { state: 'now' | 'before' | 'not_yet'; ours?: number; frames?: number; was?: number }
  /** What was sent in at once and turned out to be several changes: their ids. */
  pieces?: string[]
  /** It saved more before the official version did some of it too, by the update of `commit`, in `rooms`. */
  caught_up?: {
    was_frames: number
    rooms: string[]
    commit: string
    date?: Time
    by?: string
    /** What that update saved. */
    frames: number | null
  }
  detail?: string
  detail_en?: string
  /** The numbered flag it is near, in the rooms of the summit that have several. */
  flag?: string
  compare: RoomWays[]
  /** A recording, where the sender gave one. Always http or https. */
  video?: string
  /** For a lead. */
  tried?: string[]
  /** As long as `tried`, with null for those that nobody translated yet. */
  tried_en?: (string | null)[]
  sure?: string
  sure_en?: string
  official_lines?: { room: string; file: string; from: number; to: number }[]
  /** For a change, and `changes`, `download` and `apply` for a lead with a file as well: nobody checked that one, and
   *  it may stop on the way. */
  alone_note?: string
  alone_note_en?: string
  checked_with?: string[]
  /** Files of other kinds that it is of use in, by their ids: the same three as in `ours` of each, but not the file
   *  that it was found in. */
  also_in?: AlsoIn
  changes?: {
    room: string
    file: string
    from: number
    to: number
    old: string[]
    new: string[]
    fits_official_now: boolean
  }[]
  download?: Timing & {
    url: string
    name: string
    includes: string[]
    replayed: 'game' | 'simulator' | null
    needs: string[]
  }
  apply?: string
}

/** `date` is when it was uploaded: to the official repository, or to this site. */
type Run = Timing & { timing: Kind; date: Time; by: string }
/** A chapter file of ours. */
export type OurFile = Run & {
  file: string
  needs: string[]
  made_on: { commit: string; date: Time }
  /** All that is new in it is -0f: it never was faster than the official version that it was made on. */
  level?: true
}
export type OfficialFile = Run & { commit: string; updated: Time; url: string; history: string }
export type ChapterView = {
  state: 'faster_than_official' | 'changes_waiting' | 'leads_only' | 'nothing_yet'
  faster_by: number
  fastest: (({ from: 'atelier' } & OurFile) | ({ from: 'official' } & OfficialFile)) & {
    /** Played from start to finish in the real game, with the time it claims. */
    game_check: 'pass' | 'fail' | 'unknown'
    note: string | null
    note_en?: string
  }
  official: OfficialFile
  /** The official file changed after ours was made. */
  behind: boolean
  /** Faster still, but nobody has played it in the real game. Not counted. */
  waiting: OurFile[]
  /** Ours, once the official version caught up with it. */
  overtaken: OurFile[]
}
export type Index = {
  about: string
  rev: number
  official_repo: string
  official_checked: Time
  official_commit: string
  maybe_outdated: boolean
  /** Visitors can send things in. `paused`: not just now. */
  desk?: 'open' | 'paused'
  /** A file that is sent in is played when its sender asks for it, in seconds, and not only some time later. */
  at_once?: true
  /** Entries that gave way to a better one of the same person: the old id, and the one that is there now. */
  moved?: Record<string, string>
  chapters: Record<string, ChapterView>
  count: number
  entries: Head[]
  /** The same for what was found in files of other kinds and is in no chapter: `chapter` is an id of official.json. */
  other_kinds: Head[]
  /** What was sent in at once and is among the entries in pieces: the ids of these. It counts nowhere itself. */
  wholes?: (Head & { pieces: string[] })[]
  /** Who stands behind the credits of the entries nobody sent in: what is written before " with ", and the public
   *  name of that person, for people/<name>.json. */
  people: Record<string, string>
}
/** One of our files of a chapter: every one there ever was has a line, also when the time stayed the same. */
export type OurStep = Timing & {
  /** When it came to the site. With `early` it is from before there was one, and this is when it was made. */
  date: Time
  early?: true
  by: string
  /** Which of these names are somebody with an account, and the public name of that one. */
  people?: Record<string, string>
  /** Against the one before. The first one: against the official version it was made on. */
  change: number
  /** What it plays another way than the one before. `was`: the frames this saved there. The same number: only its keys
   *  are others, and with `label` not even those. */
  places: {
    id: string
    rooms: string[]
    part?: string
    flag?: string
    frames: number
    by_room?: RoomFrames[]
    was?: number
    label?: true
    by?: string[]
  }[]
  /** The official update that it was moved onto. */
  onto?: { commit: string; date: Time; by: string; url: string }
  file: string
}
export type ChapterPage = ChapterView & {
  id: string
  /** Ours, the first one first. */
  versions: OurStep[]
  updates: { date: Time; who: string; commit: string; d: number; rooms: string[] }[]
  steps: FileStep[]
  /** null: the official version of today has no route yet. */
  rooms_without_route: string[] | null
}
/** One time the timing of an official file changed. `through`: for a whole run, the files that did it. */
export type FileStep = {
  date: Time
  by: string
  frames: number
  change: number
  commit: string
  through?: string[]
}
/** A file of the official repository, as lists show it. */
export type FileHead = {
  /** Its page is #c- and this in lower case. */
  id: string
  kind: Category
  /** What it is called there, and in Chinese. */
  name: string
  name_zh: string
  chapter?: string
  /** Where it takes several trips to have everything: which one this is, "1/3". Alone its time says little. */
  trip?: string
  /** null: the file does not say. */
  time: string | null
  frames: number | null
  timing: Kind | null
  /** When the time last changed, who did it, by how many frames (negative is faster), and for a whole run in
   *  which of its files. */
  date: Time | null
  by: string
  change: number | null
  through?: string[]
  /** The newest commit that changed anything in it. */
  updated: Time
  commit: string
  url: string
  history: string
  json: string
  /** What was found in the chapters and is of use here too, and what was found in this file itself. Not for the
   *  25 chapters: index.json has theirs. */
  ours?: {
    state: ChapterView['state']
    /** By how many frames it is faster than the official version with ours in it, */
    faster_by: number
    /** played from start to finish in the real game. */
    run: (Timing & { date: Time }) | null
    /** How long the official one takes, where the time in its file is out of date. `faster_by` counts from this. */
    official?: Timing
    /** Ids of what was in it then. */
    done: string[]
    /** In how many places those frames are saved, where somebody measured it: `shares` of its page. Some of `done` can
     *  save nothing here, and some places can be nothing of ours. */
    places?: number
    /** Played from start to finish in this file as well, but not together with those yet. */
    apart: string[]
    /** Done in the chapter, and the keys are the same here, but not played in this file yet. */
    waiting: string[]
    /** Done in the chapter, but the player dies when it is put in here as it is. */
    stuck: string[]
    /** Leads for rooms that have the same keys here. */
    leads: string[]
  }
}
/** Without an `id` it is nothing that was found here. Then `say` tells where it is from, or it has gone from the list
 *  since. `through`: for a whole run, the files that have it. */
export type Share = {
  id?: string
  rooms: string[]
  frames: number
  say?: string
  say_en?: string
  through?: string[]
  /** It does save some, and they are among those of this other one on the same page. `frames` is 0 here, so that no
   *  frame counts twice. */
  within?: string
}
export type FileList = { about: string; rev: number; files: FileHead[] }
export type FilePage = FileHead & {
  steps: FileStep[]
  /** What each place saves in this file, adding up to `faster_by`. That can be another number than the entry has, and
   *  0 for one that is in there and saves nothing. */
  shares?: Share[]
  /** Ours, for a file with changes of its own. */
  versions?: OurStep[]
  /** For a whole run: what it plays, in its order. `from` and `to`: only this stretch of the file. */
  parts?: { id: string; from?: string; to?: string }[]
  /** Other files here that it takes rooms from. */
  reads: string[]
  /** The whole file with the changes of its own. `needs`: official files to be put beside it. */
  file?: { url: string; name: string; needs: string[] }
  /** What was played for `ours.run`: the .tas files that are not the official ones, to be put over the official
   *  repository as it was at `commit`. `files`: how many there are. */
  zip?: { url: string; name: string; bytes: number; files: number; sha256: string; commit: string }
}
/** Every file that something can be sent in for, to tell which one somebody has: the 25 chapters first. */
export type RoomList = { chapters: FileRooms[] }
export type HistoryPage = {
  id: string
  /** `played`: how many frames it takes, where what is written in it is out of date. */
  now: { commit: string; date: Time; kind: Kind; frames: number; time: string; played?: number }
  history: History
  /** Commands the official files use. */
  commands: string[]
  /** Rooms as our file plays them. */
  ours: Fingerprint[]
  /** Our file and those before it, for a file that was made on one of them. */
  collected: Collected[]
  entries: { id: string; before: Fingerprint[]; after: Fingerprint[] }[]
}
export type TextPage = { path: string; lines: string[]; reads: Reads }

/** An entry as it was when a batch came in. It may be called something else by now, or be gone. */
export type Spot = Pick<Head, 'id' | 'chapter' | 'rooms' | 'part' | 'frames' | 'status' | 'by'> & {
  flag?: string
  by_room?: RoomFrames[]
  /** Not in our file of the chapter, because the official version had it by then. */
  apart?: boolean
}
/** What one sync brought. */
export type Batch = {
  at: Time
  /** Who uploaded it. Each entry says who found it. */
  by: string
  /** One entry that a visitor sent in, on the day it was let in. */
  sent?: true
  add: Spot[]
  /** Played with other keys, or a lead about which something else is said. `was`: the frames it saved before. */
  change: (Spot & { was: number })[]
  gone: Spot[]
  /** Our chapter files with another time, and for one that a visitor sent in what it did to ours, once it is in
   *  there. The difference is what it was on the day, against the fastest there was before: ours or the official
   *  one. The two times are laid end to end over all batches, back from the time of today. With a -0f in `add` a file
   *  is here as well, with the same time twice. */
  files: { chapter: string; was: Timing; now: Timing }[]
}
/** GET people/<name>.json: what somebody brought here. Only for those with something in the list. */
export type PersonPage = {
  name: string
  /** Nobody has signed up with this name: what is here was sent in for them. */
  no_account?: true
  /** What every find of theirs saved in ours when it was put in, all together. Nothing is taken off when somebody
   *  does better, or the official version does it too. */
  saved: number
  /** How many of the frames that ours is faster by today are theirs. */
  adopted: number
  /** Changes that passed in the real game, also those the official version has by now. */
  done: number
  /** Changes that still have to. */
  waiting: number
  /** All their leads, and how many of them came true. */
  leads: number
  leads_done: number
  /** Ids of index.json, the newest first. */
  entries: string[]
}
/** What one commit to the official repository did to its files. */
export type OfficialBatch = {
  at: Time
  /** Who made them faster. Empty where a program wrote down the new times of files that play other ones. */
  by: string
  commit: string
  url: string
  files: {
    /** Its page is #c- and this in lower case, and its answer is official/<id>.json. */
    id: string
    name: string
    /** The same twice: other keys for the same time. */
    was: Timing
    now: Timing
    /** The rooms that are played with other keys since. A whole run plays the rooms of other files. */
    rooms: string[]
  }[]
}
/** Something about the game itself, written by hand: a new version of it, or what that does to the TASes. `words` is
 *  only a line about this site, such as how many explanations were rewritten. */
export type Notice = {
  at: Time
  kind: 'game' | 'breaks' | 'words'
  /** The version of the game that it is about. None for `words`. */
  version?: string
  url?: string
  /** A line each, and the same ones in English. */
  say: string[]
  say_en: string[]
  /** For `breaks`: where, why, and the files that play it that way. `ours`: only the Atelier version of them does. */
  rooms?: { chapter: string; room: string; files: string[]; ours?: true; say: string; say_en: string }[]
}
/** `official`: since the first batch, the newest first like the batches, and like `notices`. */
export type Updates = { rev: number; batches: Batch[]; official: OfficialBatch[]; notices: Notice[] }

/** A room as the comparer draws it. Shapes are [width, height, x, y] or ['圆', radius, radius, x, y]. */
export type Shape = (string | number)[]
export type Entity = {
  t: string
  id: string
  x: number
  y: number
  k: string
  d?: string
  b: Shape[]
  /** More boxes of its own: what each is for, then its shape. 弹 throws up whoever comes from above, 伤 kills (and
   *  then `b` does not), 抓 is as far as a hand reaches, 炸 sets it off. */
  b2?: [use: string, ...Shape][]
}
export type RoomMap = {
  name: string
  x: number
  y: number
  w: number
  h: number
  /** Eight pixels a character, # is a wall. */
  solids: string[]
  ents: Entity[]
}
type Runs = [row: number, value: unknown][]
/** One visit to a room, frame by frame. */
export type Piece = {
  timer: number
  t: string
  px: number[]
  py: number[]
  sx: number[]
  sy: number[]
  vx: number[]
  vy: number[]
  x0: [number, number]
  st: [frames: number, state: string][]
  d: string
  g: string
  f: string
  bx: string
  boxes: number[][]
  pn: Record<string, string | Runs> & { jk: [row: number, kind: string][] }
  mv: Record<string, [row: number, x: number, y: number][]>
  on: Record<string, [row: number, awake: number][]>
  /** The last row on which something is there. -1: it never was on this visit. */
  gone: Record<string, number>
  runs: [frames: number, line: number][]
  /** Rows on which the keys move somebody else, the first and the last one, and who that is. Place and speed are
   *  theirs then. She waits somewhere else. */
  who?: [from: number, to: number, type: string][]
  /** Of a lead that does not get out of this room: it ends where she dies, or where nobody knows how to go on. */
  over?: 'died' | 'stuck'
  /** Things the map does not have: they came later, or came along from another room. `mv` says from when on. */
  own?: Entity[]
  /** The row it was taken on. From there it follows the player, until it is `gone`. */
  got?: Record<string, number>
  /** Boxes that change on the way. */
  bs?: Record<string, [row: number, boxes: Shape[]][]>
  /** A laser starts 12 pixels from here, in this direction, and is 4 wide. Phases: 0 it aims, 1 it stands still,
   *  2 it kills, 3 it fades. */
  beam?: Record<string, [row: number, x: number, y: number, angle: number, phase: number][]>
  /** A ball of fire that is one of ice, and a bumper that burns: from this row on, or no more. */
  ice?: Record<string, [row: number, is: number][]>
  fire?: Record<string, [row: number, is: number][]>
}

/* ---------- what the old site held ---------- */
/** One changed stretch. `start` counts frames from 1; the lines above and below are the same in both. */
export type OldEdit = {
  room: string
  start: number
  before: string[]
  after: string[]
  above: string[]
  below: string[]
}
/** A change, as it was written down there. Its address was /c/<id>. */
export type OldChange = {
  id: string
  /** Where it is in the .zip of its chapter. */
  file: string
  sha256: string
  by: string
  time: Time
  advantage: string
  blocker: string
  next_step?: string
  tested_until?: string
  /** Where it was seen: in a simulator, in the real game, or nowhere yet. */
  source: 'sim' | 'native' | 'claim'
  /** Which of `bases` it was made on, when that is not the first. */
  base?: number
  /** How many frames longer the file is. That does not say how much faster or slower it is. */
  input_delta: number
  edits: OldEdit[]
  [more: string]: unknown
}
export type OldReview = {
  id: string
  /** The change it is about, when it is not about the place. */
  change?: string
  grade: 'S' | 'A' | 'B' | 'C' | 'D'
  reason: string
  by: string
  time: Time
  [more: string]: unknown
}
/** Changes that try the same thing. Its address was /o/<id>. */
export type OldPlace = {
  id: string
  room: string
  title: string
  by: string
  time: Time
  reviews: OldReview[]
  changes: OldChange[]
  [more: string]: unknown
}
export type OldBase = {
  id: string
  sha256: string
  time: string
  frames: number
  /** What the old site noted down about where it is from. */
  source: string
  /** The official file of that chapter, as this commit has it. `patched`: with some changes put in. */
  commit?: string
  patched?: true
}
/** A chapter, or one room of a chapter that has thousands of them. */
export type ArchivePart = { chapter: string; room?: string; bases: OldBase[]; places: OldPlace[] }
type Counts = { changes: number; places: number; reviews: number }
export type Archive = Counts & {
  about: string
  /** When the newest thing in it was written. */
  until: Time
  /** Says which part every old id is in. */
  ids: string
  chapters: (Counts & {
    id: string
    bases: OldBase[]
    /** Every changed file, in one .zip. */
    tas: { url: string; bytes: number }
    /** `id` is the end of its page address: #archive-<id>. */
    parts: (Counts & { id: string; room?: string; url: string })[]
  })[]
}

/** The machine of the database stands still now and then, for some seconds or for a minute. Whoever waits a little and
 *  asks again mostly gets an answer. */
async function patiently(url: string, how?: RequestInit) {
  let r = await fetch(url, how)
  for (const wait of [1000, 3000]) {
    if (r.status !== 503) break
    await new Promise((done) => setTimeout(done, wait))
    r = await fetch(url, how)
  }
  return r
}
const seen = new Map<string, Promise<unknown>>()
/** Each address is asked for once. A failed answer is forgotten, so a retry asks again. So is what is told of updates:
 *  a line written by hand comes with the code, and the number of the site stays as it is. */
export function get<T>(path: string): Promise<T> {
  let answer = seen.get(path) as Promise<T> | undefined
  if (!answer) {
    const updates = path.split('?', 1)[0] === 'updates.json'
    answer = patiently('/api/next/' + path, updates ? { cache: 'no-cache' } : undefined).then((r) => {
      if (!r.ok) throw Error(String(r.status))
      return r.json() as Promise<T>
    })
    const forget = () => {
      seen.delete(path)
    }
    answer.then(updates ? forget : undefined, forget)
    seen.set(path, answer)
  }
  return answer
}
/** Asks the site to look at the official repository, if the last look is an hour old. */
export async function look() {
  const r = await fetch('/api/next/check', { method: 'POST' })
  if (!r.ok) throw Error(String(r.status))
  return (await r.json()) as { changed: boolean; rev: number; checked: Time }
}
