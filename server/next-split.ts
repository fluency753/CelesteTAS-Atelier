// What a visitor sent in at once can be several changes that have nothing to do with each other. Whoever plays the
// files finds out which rooms belong together, and then the list has a row for each. The sync stores them as entries
// with nothing but their keys. Who sent them in, when, and what was said stays with the whole, and goes with it.
import type { Brief } from './next-data.js'

/** What was sent in, for an entry that is one of several in it. That is what our files and accounts know. */
export const sentAs = (e: Pick<Brief, 'id' | 'split'>) => e.split?.of ?? e.id

/** Puts them in the place of what they were sent in as. `wholes`: those that are in pieces now, and which these are.
 *  One that does not add up stays whole: what it saves can have been counted once more since it was taken apart. */
export function apart(stored: Brief[], sent: (Brief & { sha?: string })[]) {
  const pieces: Brief[] = []
  const wholes = new Map<string, string[]>()
  for (const whole of sent) {
    const own = stored.filter((e) => e.split?.of === whole.id).sort((a, b) => a.split!.nth - b.split!.nth)
    const all = own.length > 1 && own.every((e, i) => e.split!.nth === i + 1 && e.split!.all === own.length)
    const frames = own.reduce((n, e) => n + e.frames, 0)
    if (!all || frames !== whole.frames || whole.status !== 'verified') continue
    wholes.set(
      whole.id,
      own.map((e) => e.id),
    )
    const { sender, person, proxy, by, into } = whole
    const how = `和另外 ${own.length - 1} 条一起交的，说明在总的那一页`
    const split = (e: Brief) => ({ ...e.split!, file: whole.sha })
    pieces.push(...own.map((e) => ({ ...e, sender, person, proxy, by, into, how, split: split(e) })))
  }
  return { ours: stored.filter((e) => !e.split), pieces, wholes }
}
