// What the sync command writes and the pages read.
import type { Batch, Status } from '../next/api.js'
import type { Fingerprint, Kind, Timing } from '../next/core.js'

/** The official version a change was made on. `text` says which one, whatever its commit is called. */
export type Base = Timing & {
  file: string
  commit: string
  /** When it was uploaded there, in UTC. */
  date: string
  by: string
  timing: Kind
  text: string
}
export type RoomFrames = { room: string; frames: number }
/** What lists show. */
export type Brief = {
  id: string
  chapter: string
  rooms: string[]
  /** Which of several changes in the same room. */
  part?: string
  /** How far into the chapter it is, to list places in the order they are played. */
  order: number
  frames: number
  /** Of a -0f, which has 0 `frames`: where it is earlier, and where it waits for that again, with less than 0. What is
   *  new in that room, or what it waits for, in both languages. */
  by_room?: (RoomFrames & { say: string; say_en: string })[]
  status: Status
  how: string
  /** The same in English, by whoever sent it in. For ours it is in a list of its own: see next-words.ts. */
  how_en?: string
  /** The gist of that in a sentence or two, in both languages. Only for our own, see scripts/next-short.ts. Of a -0f
   *  it is `by_room`, a line for each: "-1f [b-04] what is new" and "+1f [c-01] what it waits for". */
  short?: string
  short_en?: string
  /** Whose words are in it, when they are not all ours, and where they are from. */
  short_by?: { name: string; url: string }
  by: string[]
  /** The account that sent it in, for one that is not from our own list. */
  sender?: string
  /** Its public name today. Not stored, but worked out when it is read. */
  person?: string
  /** That account only sent it in for whoever stands in `by`, and `person` is them. */
  proxy?: boolean
  base: Base
  /** Our file of the chapter that it was made on, by whoever sent it in or has a lead. Then it is only what is new about it:
   *  the frames, and the lines to replace, are those against this file, and `base` is the official version
   *  under it. `keys`: the rooms it changes, as they are in this file. */
  on?: Timing & { sha: string; name: string; keys: Fingerprint[] }
  /** Of what a visitor sent in: our file before this was put into it. `rooms` and `frames` are how the two differ,
   *  as the simulator had it, and nobody works them out here. Without a checksum it is the official file. */
  into?: { sha?: string; frames: number }
  /** One of several changes that somebody sent in at once: what it was sent in as, which one it is, and of how many.
   *  `file`: that of the whole, which is not stored here, but looked up when it is read. See next-split.ts. */
  split?: { of: string; nth: number; all: number; file?: string }
  /** The rooms it changes: their keys on the official version, and ours. A lead has the rooms it is about here, and
   *  `after` only when there is a file with its keys. */
  before: Fingerprint[]
  after?: Fingerprint[]
  /** The commit of the official update that is the same find, or a part of it, where the list says so. */
  taken?: string
  /** Works without any other change. null: never tried on its own. */
  alone?: boolean | null
  with?: string[]
  gap?: string
  gap_en?: string
  gap_size?: number
  /** For a lead that came true: the change that did it. */
  done_by?: string
  /** For a lead of which the frames it has so far are in our file already, as a -0f: that one. */
  zero_by?: string
  /** For a lead with a file: that goes to the end and takes as long as the one it was made from. */
  plays_through?: boolean
}
export type Block = { room: string; file: string; from: number; to: number; old: string[]; new: string[] }
export type Detail = {
  detail?: string
  /** It saved this many frames before the official version did some of it too: in these rooms, last by this commit. */
  caught?: { frames: number; rooms: string[]; commit: string }
  /** The numbered flag it is near, in the rooms of the summit that have several. */
  flag?: string
  alone_note?: string
  /** Changes that were in the file when it passed, for one that never ran alone. */
  checked_with?: string[]
  blocks?: Block[]
  /** Where each room sits in the base: file, first line after the label, number of lines. */
  places: Record<string, [file: string, line: number, length: number]>
  /** Which line of our room the change starts on. */
  starts?: Record<string, number>
  /** `needs`: official files it reads, to be put beside it. */
  download?: Timing & { sha: string; name: string; needs: string[]; replayed: 'game' | 'simulator' | null }
  tried?: string[]
  /** Line by line. */
  tried_en?: string[]
  sure?: string
}
export type Entry = Brief & Detail
/** An entry that a visitor sent in, the way ours are stored. `simulated`: the simulator let it in. */
export function visitor<E extends Brief & Partial<Detail>>(r: {
  id: string
  sender: string
  played: boolean
  simulated?: boolean
  entry: E
}): E {
  const { download, status } = r.entry
  const replayed = r.played ? 'game' : r.simulated ? 'simulator' : undefined
  return {
    ...r.entry,
    id: r.id,
    sender: r.sender,
    status: r.played ? 'verified' : status,
    ...(download && replayed && { download: { ...download, replayed } }),
  }
}
export type Ours = Timing & {
  name: string
  sha: string
  timing: Kind
  by: string
  sig: string
  /** Rooms as this file plays them. */
  rooms: Fingerprint[]
  /** Official files it still reads. They are taken from the official version it was made on. */
  reads: string[]
  base: Pick<Base, 'commit' | 'date' | 'text'> & { sig: string }
  /** What visitors sent in and is part of this file. It stays an entry of theirs. */
  sent?: string[]
  /** All that is new in it is -0f: it takes as long as the official version that it was made on. */
  level?: true
  /** Played from start to finish in the real game. */
  game: boolean
  failed?: boolean
}
/** A file of ours that another one took the place of. */
export type Older = Timing &
  Pick<Ours, 'name' | 'sha' | 'timing' | 'reads'> & {
    base: Pick<Base, 'commit'>
    /** When it came to the site, in UTC. Only the day where nobody knows more, and nothing where it has no rooms. */
    at: string
    /** The rooms in which it is what ours was before it played them the way it does now. It can have none: then it
     *  is only here because somebody can have gone on with it. */
    rooms: Fingerprint[]
    /** All of its rooms. Missing in what was stored before December 25. */
    keys?: Fingerprint[]
  }
/** One file that was ours, for good: what it was, and what was new about it. */
export type OurVersion = Timing & {
  sha: string
  /** When it came to the site, in UTC. With `early` it is from before there was one, and this is when it was made. */
  at: string
  early?: true
  /** The official version it was made on. */
  base: string
  /** Who made it faster, or who put it here when the time stayed the same. */
  by: string[]
  /** What it plays another way than the one before. `was`: the frames this saved there. The same number: only its keys
   *  are others, and with `label` not even those. */
  places: (Pick<Brief, 'id' | 'rooms' | 'part' | 'frames'> & {
    by_room?: RoomFrames[]
    flag?: string
    was?: number
    label?: true
    /** Who found it, where several people did something for this one. */
    by?: string[]
  })[]
}
export type Chapter = {
  /** Of the 25, or of a file of another kind that has changes of its own: see `Other`. */
  id: string
  ours: Ours[]
  /** The latest first. No two of them have the same room. */
  older?: Older[]
  /** The official version we played in the real game, and how that went. */
  tested: { sig: string; failed?: boolean; note?: string }
  /** Commands its official files use. */
  commands: string[]
} & Partial<Omit<Other, 'id'>>
/** The files of ours that are played in a whole run, a collectibles or a golden one, to be put over the official
 *  repository as it was at `commit`. The .zip itself is among the .tas files. */
export type Pack = {
  sha: string
  name: string
  bytes: number
  /** How many .tas files are in it. */
  files: number
  commit: string
  /** What it was made of, all but the day it was played: with the same one it is not made again. */
  made: string
}
/** How a file of another kind went in the real game with ours in it. Kept beside the chapters, and where that
 *  file has changes of its own, both are one row. */
export type Other = {
  id: string
  /** Played from start to finish and faster than the official one: how long that took, and when, in UTC.
   *  `official`: how long the official one took when it was played the same way. Its file can say another time. */
  run?: { frames: number; at: string; official?: number }
  /** What was played then. */
  zip?: Pack
  /** The entries that were in it. */
  with: string[]
  /** Entries that were left out of it, because it did not work with them. */
  not: string[]
  /** Entries that are not in it and that nothing waits for: something newer took their place in every room of theirs
   *  that it plays, or it has a way of its own there, or it would be slower with them. */
  gone?: string[]
  /** Where the frames of `run` come from, adding up to what it saves. Not there where nobody measured that. */
  shares?: Share[]
  /** Every file that was ever ours, the first one first. The site keeps them all. */
  versions?: OurVersion[]
}
/** What one place saves in a whole file, room by room as the game played it. */
export type Share = {
  /** The entry. Without one it is nothing that was found here, and `say` has the reason. */
  id?: string
  rooms: string[]
  /** That can be another number than the entry has, which counts in its own file. 0: it is in there and saves
   *  nothing. Less than 0: slower there. */
  frames: number
  say?: string
  say_en?: string
  /** For a whole run: which of the files that it plays have it. */
  through?: string[]
}
/** What visitors are told about a sync. It is written down when it happens, because entries move on. */
export type Log = Omit<Batch, 'at'>
export type TrackInfo = {
  /** Fingerprint of the exported route and maps, and of the way they were cut. */
  made: string
  source: 'official' | 'atelier'
  commit?: string
  frames: number
  /** The piece for each room label of the file, */
  labels: Record<string, number>
  /** and the name the game has for the room of each piece. */
  rooms: string[]
  /** Rooms that are played but not in the route. */
  without: string[]
}
