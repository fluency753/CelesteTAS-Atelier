// Sending things in: what the server and the pages tell each other, and what a file may hold.
import type { Page, RoomWays, Way } from './api.js'
import { baseline } from './baselines.js'
import { INP, TIME, command, pathOf, readOf, split, type Reads, type Timing } from './core.js'

/** The main switch. `off`: the site is what it was without all this. `paused`: nothing new is taken. */
export type Mode = 'off' | 'paused' | 'open'
export type Kind = 'tas' | 'lead'
export type Stage = 'waiting' | 'returned' | 'listed' | 'withdrawn'
/** In UTC, "2030-01-05T12:00:00Z". */
type Time = string

/* ---------- what the server answers ---------- */
/** GET me.json. Only asked when somebody may be signed in, and on the page to sign in. */
export type Me =
  | {
      signed_in: false
      /** Whether there is a way in through Discord. */
      discord: boolean
      /** On the computer of a developer: accounts to try, with what they are. */
      try?: { id: string; is: 'user' | 'reviewer' }[]
    }
  | {
      signed_in: true
      /** The public name. */
      name: string
      /** false: still the one the site made up, "tas_…". */
      named: boolean
      reviewer: boolean
      /** Has a user name and a password, so it can change the password. */
      password: boolean
      /** Can be signed in to with Discord. */
      discord: boolean
      /** Did so in the last ten minutes: only then a password can be added, or another account joined to it. */
      fresh: boolean
      /** Blocked by an administrator: can look, but not send. */
      suspended: boolean
      /** How many of their own came back and wait to be put right. */
      returned: number
      /** For a reviewer: how many wait for them, and how many ask to become one. Their own are not counted. */
      waiting?: number
      asks?: number
      /** Looks after the other accounts as well. */
      keeper?: true
      /** For everybody else: the last time they asked to become one, and what came of it. */
      ask?: { stage: Ask['stage']; why: string; at: Time; answer?: string }
    }
/** Something that was sent in, as lists show it. */
export type Sent = {
  /** Also the address of its entry, once it is listed: #<id>. */
  id: string
  kind: Kind
  stage: Stage
  /** Went from start to finish in the real game. Only for a listed file. */
  played: boolean
  /** Goes up with every change. What is asked of the server names the one the person has seen. */
  rev: number
  chapter: string
  rooms: string[]
  /** What it saves. For a lead what it might save, 0 when nobody said. */
  frames: number
  how: string
  /** The same in English. Missing in what was sent in before both were asked for. */
  how_en?: string
  /** Who it is to be credited to, as the sender wrote it. */
  by: string
  /** Public name of the account that sent it, at that time, */
  sender: string
  /** and today, when it has a page: people/<name>.json. */
  person?: string
  /** The program that sent it with a token of that account. */
  agent?: string
  /** Whether it is the reader's own. */
  mine: boolean
  /** Nobody has counted yet what a file saves in ours: `rooms` and `frames` are what the site makes of it. */
  pending?: boolean
  sent: Time
  listed?: Time
  /** Why it came back, for a returned one. */
  reason?: string
  /** What the simulator made of the file as it is now. Not there as long as nobody played it. */
  simulated?: Simulated
  /** The better one of the same person that took its place in the list. It is `withdrawn` then, but nothing of
   *  it was deleted, and it comes back when that one goes. */
  replaced_by?: string
  /** What it was sent in as, when it counts for a chapter that plays the same rooms. `url` has that file. */
  moved_from?: { id: string; chapter: string; url: string }
  /** Only the time in its last line was wrong, and the site put the right one there: how many frames it said, and how
   *  many it says now. `url` has the file as it was sent. */
  retimed?: { was: number; is: number; url: string }
  /** It came back by mistake, and was put on the list again. There is nothing to do about it. Until it was played. */
  restored?: true
}
export type Simulated = {
  /** `unsure`: it could not be played, or nobody can compare it. That says nothing against the file. */
  is: 'passed' | 'failed' | 'unsure'
  reason?: string
  reason_en?: string
  /** The version of the simulator. */
  sim: string
}
/** GET submissions.json: the reader's own, newest first. */
export type Mine = { items: Sent[] }
/** GET review.json, for reviewers: what waits, oldest first, and what was let in, newest first. */
export type Review = { waiting: Sent[]; listed: Sent[] }
/** GET submissions/<id>.json, for its owner and for reviewers. */
export type SentPage = Sent & {
  /** What its public page shows, or would show if it were let in. The new keys of a file come with it,
   *  because nobody else can fetch them yet. null once it was withdrawn. */
  entry: (Omit<Page, 'compare'> & { compare: Compared[] }) | null
  /** Where a recording of it is. Always http or https. */
  video?: string
  /** For a file, also one that came with a lead. `url` answers only its owner and reviewers. */
  file?: Timing & { url: string; name: string; bytes: number; lines: number; sha256: string }
  /** The file itself, to start from when it is sent again. */
  text?: string
  /** What was filled in for a lead, to start from when it is sent again. */
  gap?: string
  gap_en?: string
  tried?: string[]
  tried_en?: string[]
  /** Comments in the file that the official one does not have. */
  comments: [line: number, text: string][]
  /** Entries on the site in the same rooms. */
  same_room: string[]
  /** For a reviewer: entries that have the same keys by now. */
  same?: string[]
  /** For a reviewer: which account it is, and since when there is one. Two names can look the same. */
  account?: { id: string; since?: Time }
  /** For a reviewer: others that wait in the same rooms. */
  also_waiting: string[]
  /** Oldest first. */
  log: Event[]
  can: { edit: boolean; withdraw: boolean; decide: boolean }
}
export type Event = {
  at: Time
  /** `tried`: the simulator did not let it through. `replaced`: a better one of the same person took its place,
   *  and `back`: that one is gone again. `passed`: the simulator let it through, and nobody but its sender and the
   *  reviewers sees it before it is `counted`: then its rooms and its frames are what they are in our file.
   *  `moved`: it counts for another file now. That is an entry of its own, and both have this event. `retimed`: the
   *  simulator took another time for it than it said, and the site wrote that one into the file. `restored`: it was
   *  `failed` by mistake, and is on the list again. */
  what:
    | 'sent'
    | 'returned'
    | 'listed'
    | 'withdrawn'
    | 'played'
    | 'failed'
    | 'tried'
    | 'replaced'
    | 'back'
    | 'passed'
    | 'counted'
    | 'moved'
    | 'retimed'
    | 'restored'
  reason?: string
  /** The version of the simulator, for `tried`, and for `listed` when that was enough to let it in. */
  sim?: string
  /** For `tried`: it could not tell. */
  unsure?: boolean
  /** For `replaced`: by which one. For `moved`, on the old one: its new number. */
  to?: string
  /** For `moved`, on the new one. */
  from?: { id: string; chapter: string; sha: string }
  /** For `retimed`: the frames in the last line, as it was sent and now. The rest of the file is what it was, so this
   *  is all that is needed to have the one that was sent again. `sha` is that of it. */
  time?: { was: number; is: number; sha: string }
}
/** How the versions of the simulator in the cloud begin. The other one is on the computer of whoever looks after
 *  the site. */
export const CLOUD = 'cloud-'
/** How `reason` begins for a file that holds and that somebody has to look at all the same. */
export const HOLDS = '放得到底，'
const sinceSent = (log: Event[]) => log.slice(log.findLastIndex((e) => e.what === 'sent'))
/** What was put right in a file since it was last sent. */
export function retimedOf(log: Event[]) {
  const time = sinceSent(log).findLast((e) => e.time)?.time
  return time && time.was !== time.is ? time : undefined
}
/** Whether it was taken off the list by mistake since it was last sent, and put back. */
export const restoredIn = (log: Event[]) =>
  sinceSent(log).findLast((e) => e.what === 'failed' || e.what === 'restored')?.what === 'restored'
/** What the simulator said to a file since it was last sent. */
export function simulatedOf(log: Event[]): Simulated | undefined {
  const e = sinceSent(log).findLast((e) => e.sim && e.what !== 'retimed')
  if (!e) return undefined
  return {
    is: e.what === 'listed' || e.what === 'passed' ? 'passed' : e.unsure ? 'unsure' : 'failed',
    reason: e.reason,
    sim: e.sim!,
  }
}
/** What took its place, as long as that holds. */
export const replacedBy = (log: Event[]) => (log.at(-1)?.what === 'replaced' ? log.at(-1)!.to : undefined)
/** Where one went that counts for another file now. */
export const movedTo = (log: Event[]) => (log.at(-1)?.what === 'moved' ? log.at(-1)!.to : undefined)
export type Compared = Omit<RoomWays, 'versions'> & {
  versions: (Way & { raw?: string[]; first?: number })[]
}

/** GET tokens.json: the programs that may send things in for the reader, newest first. */
export type Token = {
  id: string
  /** What the program is called. It stands beside what it sends in. */
  name: string
  /** The first letters of the token, to tell them apart. */
  prefix: string
  made: Time
  expires: Time
}
export type Tokens = { items: Token[] }
/** The answer to POST tokens. The token itself is told this once. */
export type NewToken = { id: string; secret: string; expires: Time }

/** An account, for administrators. */
export type Account = {
  id: string
  name: string
  since: Time
  /** Goes up with every change. A change names the one it was made on. */
  rev: number
  reviewer: boolean
  suspended: boolean
  /** May send thirty a day instead of five. */
  admitted: boolean
  /** Was joined to another one and is empty since. */
  retired: boolean
  /** Its owner gave it up. */
  closed: boolean
  /** Looks after the others, and nobody can change it here. */
  keeper: boolean
  /** Sends in what others found, with a token. Nobody signs in to it, and nothing counts for it: `sent` is how much of
   *  that is in the list. */
  proxy?: boolean
  discord: boolean
  password: boolean
  /** How many are on the page about them, and how many of these they sent in. */
  listed: number
  sent: number
  /** The reader's own: somebody else has to change it. */
  mine: boolean
}
/** Somebody who asks to become an administrator. */
export type Ask = {
  id: string
  stage: 'waiting' | 'granted' | 'refused'
  name: string
  /** When the account was made, and what it has in the list. */
  since: Time
  done: number
  /** Whether there is a page about them: people/<name>.json. */
  known: boolean
  why: string
  at: Time
  /** Who decided, when, and the reason of a refusal. */
  by?: string
  decided?: Time
  answer?: string
  mine: boolean
}
/** GET admin.json, for administrators at a browser. */
export type Admin = {
  /** Those that wait first, then the last ones that were answered. */
  asks: Ask[]
  /** Only for the keepers. */
  all?: {
    accounts: Account[]
    /** What went wrong on the server in the last seven days, by kind, the latest first. */
    failures: { code: string; times: number; last: Time; request_id: string }[]
    /** The last changes to accounts: who did what to whom. */
    changes: { at: Time; action: string; by: string; account: string; reason: string }[]
    database: { bytes: number; budget: number }
  }
}

/* ---------- what the pages send ---------- */
/** POST submissions, and PUT submissions/<id> with the `rev` that was changed. What is said is said in Chinese and in
 *  English: neither is taken without the other. */
export type Form = {
  /** How it saves the frames, in a sentence. */
  how: string
  how_en: string
  by: string
  rev?: number
} & (
  | {
      kind: 'tas'
      text: string
      /** What the file was called. Only a hint. */
      name?: string
      /** Which file of the official repository it is, by its id: 3A, 3SH, 7AG. Without it the site finds out. */
      chapter?: string
      video?: string
    }
  | {
      kind: 'lead'
      chapter: string
      rooms: string[]
      gap?: string
      gap_en?: string
      frames?: number
      tried?: string[]
      /** As many lines as in Chinese. */
      tried_en?: string[]
      /** A whole .tas with its keys. It is not played: only its size, its lines and its chapter are looked at. */
      text?: string
    }
)
/** POST submissions/<id>/decision. A reason is needed to send it back. */
export type Decision = { rev: number; accept: boolean; reason?: string }
/** POST tokens. */
export type TokenForm = { name: string; days: number }
/** POST admin/<account>. Making somebody a reviewer, or no longer one, has to be confirmed. */
export type Change = {
  action: 'suspend' | 'resume' | 'admit' | 'admin' | 'contributor'
  reason: string
  rev: number
  confirm?: boolean
}
/** POST asks/<id>, by an administrator. A refusal needs a reason, and whoever asked can read it. */
export type Answer = { accept: boolean; reason?: string }
/** Every refusal: `say` is a sentence for the person, `field` the part of the form it is about. */
export type Refusal = {
  error: { code: string; details: { say?: string; field?: string; ids?: string[]; retry_after?: number } }
}

/* ---------- limits ---------- */
export const LIMITS = {
  /** Bytes of a file. The longest official one has 36,000. */
  file: 120_000,
  lines: 8000,
  /** The same with every Repeat written out. */
  unrolled: 40_000,
  /** Lines that read a part of another file. Official files have at most 23. */
  reads: 40,
  /** Characters. */
  line: 200,
  how: [6, 400],
  /** English takes more letters: up to five for one. */
  how_en: [6, 2000],
  by: [1, 60],
  video: 300,
  gap: 80,
  gap_en: 400,
  frames: 999,
  tried: [10, 200],
  tried_en: [10, 1000],
  reason: [4, 500],
  why: [4, 500],
  name: [2, 32],
  token: [1, 40],
  days: [1, 365],
} as const

/** How much of a file one change can be: the rooms it reaches into, and the lines that are replaced. Whoever collects
 *  something on the way changes many rooms at once, and one by one these would not connect. */
export const mostOf = (id: string) =>
  ['side', 'dashless'].includes(baseline(id)!.kind) ? { rooms: 12, lines: 600 } : { rooms: 40, lines: 2000 }

/** What is not taken, and where to go with it. */
export const WHOLE_RUN =
  '整局、序章、尾声不收。整局的路线都读自别的稿子，把改动交到它读的那一份上，整局自己会跟着快。'

/* ---------- what a file may hold ---------- */
/** Characters nobody can see. Some programs take a few of them for the end of a line, and then what looks
 *  like a comment here is a command there. */
export const HIDDEN = new RegExp(
  '[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u180e\\u200b-\\u200f\\u2028-\\u202e' +
    '\\u2060-\\u206f\\ufeff\\ufff9-\\ufffd]|[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]',
)
/** Letters official files press, the two ways to give only a dash or only a walk its direction, and the
 *  angle of the stick. */
const KEY = /^(?:[RLUDJKXCZVGHSONQ]|[AM][LRUD]{1,2})$/i
const NUMBER = /^\d{1,3}(?:\.\d{1,12})?$/
const TIMING = /^#?\s*(?:midway)?(?:chaptertime|filetime)\s*:\s*[\d:.]+\s*\(\d+\)$/i
const keys = (line: string) => {
  const [, n, rest = ''] = INP.exec(line)!
  const list = rest.split(',').map((k) => k.trim())
  const at = list.findIndex((k) => /^F$/i.test(k))
  const angle = at < 0 ? [] : list.slice(at + 1)
  return (
    n.length <= 4 &&
    (at < 0 ? list : list.slice(0, at)).every((k) => !k || KEY.test(k)) &&
    angle.length <= 2 &&
    angle.every((k) => !k || NUMBER.test(k))
  )
}
/** Commands that only change how the input is read. Everything else can do more than play the game: it
 *  has to be, word for word, in the official file this one was made from. Only a Read may name another
 *  part of a file that one reads as well. */
const HARMLESS = [
  /^(?:end)?stunpause(?: input)?$/,
  /^repeat[ ,] ?\d{1,3}$/,
  /^endrepeat$/,
  /^skipinput(?:[ ,] ?\d{1,3}){0,2}$/,
  /^skipautoinput$/,
  /^add[ ,] ?\d{1,4}$/,
  /^analogmode[ ,] ?(?:ignore|circle|square|precise)$/,
  /^unsafe$/,
]
const plain = (line: string) => line.trim().toLowerCase().replace(/\s+/g, ' ')
/** Lines a file must not have. Without the official file, commands only it can settle are let through. `path`: where
 *  that one is in the repository. */
export function forbidden(lines: string[], official?: { lines: string[]; reads: Reads }, path = '') {
  const known = official && new Set([official.lines, ...Object.values(official.reads)].flat().map(plain))
  const part = (line: string) => {
    const [name] = readOf(line) ?? []
    return !!name && pathOf(name, path) in official!.reads
  }
  const out: [line: number, text: string][] = []
  lines.forEach((line, i) => {
    const t = line.trim()
    const ok =
      line.length <= LIMITS.line &&
      !HIDDEN.test(line) &&
      (!t ||
        t[0] === '#' ||
        (/^[\t -~]*$/.test(line) &&
          (INP.test(t)
            ? keys(t)
            : TIMING.test(t) ||
              HARMLESS.some((r) => r.test(plain(t))) ||
              (known
                ? known.has(plain(t)) || part(t)
                : /^\\?(?:console|set|read|saveandquitreenter)$/.test(command(t))))))
    if (!ok) out.push([i + 1, t])
  })
  return out
}
/** How many lines are played once every Repeat is written out. */
export function unrolled(lines: string[]) {
  let total = 0
  const loops = [1]
  for (const line of lines) {
    const t = plain(line)
    const n = /^repeat[ ,] ?(\d+)$/.exec(t)?.[1]
    if (n) loops.push(loops[loops.length - 1] * Math.max(1, +n))
    else if (/^endrepeat/.test(t) && loops.length > 1) loops.pop()
    total += loops[loops.length - 1]
  }
  return total
}
/** Comments the official file does not have. Labels and timings are not comments. */
export function comments(text: string, official: { lines: string[]; reads: Reads }) {
  const known = new Set([official.lines, ...Object.values(official.reads)].flat().map(plain))
  return split(text).flatMap((line, i): [number, string][] =>
    line.trim()[0] === '#' && !known.has(plain(line)) && !TIME.test(line) && !/^\s*#\s*lvl_/i.test(line)
      ? [[i + 1, line.trim()]]
      : [],
  )
}
