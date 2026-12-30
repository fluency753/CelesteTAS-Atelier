// Whose work it is. Our own list is signed with a name and a model, "Ada with Model X", and says nothing
// about accounts: which account is Ada's is written down in atelier_desk.names. What a visitor sent in is
// theirs, whatever they wrote as the credit. What the account for that sent in for somebody is Ada's again, also
// as long as she has no account here.
import type { PersonPage } from '../next/api.js'
import { signer, type Sql } from './accounts.js'
import type { Brief, Chapter, OurVersion } from './next-data.js'
import { SENDERS } from './next-desk.js'
import { sentAs } from './next-split.js'
import type { Times, Today } from './next-view.js'

export type People = {
  /** By what is written before " with ": the public name of the account. */
  signs: Map<string, string>
  /** By the entry that was sent in, also when it is no longer in the list. */
  sent: Map<string, string>
  /** The entries that were sent in for somebody else. */
  proxied: Set<string>
  /** Those of whom something was sent in for, and who have no account here. */
  open: Set<string>
}
export const NOBODY: People = { signs: new Map(), sent: new Map(), proxied: new Set(), open: new Set() }
export async function people(sql: Sql): Promise<People> {
  const rows = async <T>(q: string) => (await sql.query(q)).rows as T[]
  try {
    const [signs, sent] = await Promise.all([
      rows<{ name: string; person: string }>(
        `select n.name,a.d->>'name' as person from atelier_desk.names n
           join atelier.accounts a on a.id=n.account where a.d->>'retired' is null`,
      ),
      rows<{ id: string; person: string | null; proxy: boolean | null; open: boolean | null }>(SENDERS),
    ])
    const open = new Set(sent.flatMap((r) => (r.open && r.person ? [r.person] : [])))
    return {
      // Our own list can be signed with the name of one of them too.
      signs: new Map([...[...open].map((name) => [name, name] as const), ...signs.map((r) => [r.name, r.person] as const)]), // prettier-ignore
      sent: new Map(sent.flatMap((r) => (r.person ? [[r.id, r.person]] : []))),
      proxied: new Set(sent.flatMap((r) => (r.proxy ? [r.id] : []))),
      open,
    }
  } catch (e) {
    // Older than these tables.
    if ((e as { code?: string }).code !== '42P01') throw e
    return NOBODY
  }
}
/** The accounts behind an entry. */
export const personsOf = (p: People, e: Pick<Brief, 'id' | 'by' | 'sender' | 'split'>) => {
  const all =
    e.sender || p.sent.has(e.id) ? [p.sent.get(sentAs(e))] : e.by.map((by) => p.signs.get(signer(by)))
  return [...new Set(all.filter((name) => name !== undefined))]
}
/** The public names of those who are written down for one of our files. */
export const peopleIn = (p: People, v: OurVersion, byId: Map<string, Brief>) =>
  Object.fromEntries(
    v.by.flatMap((by) => {
      // A visitor may write any name there. It stands for them only where nothing of our own is signed with it.
      const all = v.places.filter((e) => (e.by ?? byId.get(e.id)?.by ?? v.by).includes(by))
      const sent = all.length > 0 && all.every((e) => p.sent.has(e.id))
      // Somebody can have sent in one of them, and the account for that another one: then the name is that person's.
      const one = all.find((e) => p.proxied.has(e.id)) ?? all[0]
      const person = sent ? p.sent.get(one.id) : p.signs.get(signer(by))
      return person === undefined ? [] : [[by, person]]
    }),
  )

export type Score = Omit<PersonPage, 'name' | 'entries'> & { entries: Brief[] }
type All = {
  entries: Brief[]
  own: Brief[]
  chapters: Map<string, Chapter>
  today: Map<string, Today>
  people: People
  at: Times
  /** What the official version did to its rooms, see `standing`. */
  state: (e: Brief) => Promise<string>
}
/** What everybody brought here, by their public name. */
export async function scores(all: All): Promise<Map<string, Score>> {
  const { people: p, at } = all
  const out = new Map<string, Score>()
  const of = (name: string) => {
    if (!out.has(name))
      out.set(name, { saved: 0, adopted: 0, done: 0, waiting: 0, leads: 0, leads_done: 0, entries: [] })
    return out.get(name)!
  }
  /** Whether it is one of the changes that make our file faster than the official one today. */
  const counts = async (e: Brief) => {
    const [ours] = all.chapters.get(e.chapter)?.ours ?? []
    if (e.status !== 'verified' || !ours?.game || ours.frames >= all.today.get(e.chapter)!.frames!)
      return false
    if (e.sender ? !ours.sent?.includes(sentAs(e)) : e.taken) return false
    return !/^(already|partly)_has_it$/.test(await all.state(e))
  }
  const list = [...all.entries, ...all.own]
  for (const e of list)
    for (const name of personsOf(p, e)) {
      const s = of(name)
      s.entries.push(e)
      if (e.status === 'lead') {
        s.leads++
        if (e.done_by) s.leads_done++
      } else if (e.status === 'unverified') s.waiting++
      else s.done++
      if (await counts(e)) s.adopted += e.frames
    }
  // Every file of ours there was: what was new in it saved that many frames at the time, whatever came of it.
  const byId = new Map(list.map((e) => [e.id, e]))
  for (const { versions = [] } of all.chapters.values())
    for (const v of versions)
      for (const place of v.places) {
        const saved = place.frames - (place.was ?? 0)
        if (saved <= 0) continue
        const by = place.by ?? byId.get(place.id)?.by ?? (v.by.length === 1 ? v.by : [])
        for (const name of personsOf(p, { id: place.id, by })) of(name).saved += saved
      }
  const time = (e: Brief) => at.upload(e.id)
  for (const s of out.values())
    s.entries.sort((a, b) => time(b).localeCompare(time(a)) || (a.id < b.id ? -1 : 1))
  return out
}
