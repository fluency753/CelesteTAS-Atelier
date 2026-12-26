// Stands in for the simulator in the cloud: takes the same question at an address of this computer and gives the
// same kind of answer. The files are played on whatever simulator judge.json names, in the tests on the one made of
// paper. See server/next-cloud.ts.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SENDABLE } from '../next/baselines.js'
import { split, times } from '../next/core.js'
import { CAPS, play, type Config } from '../scripts/next-judge.js'
import { route } from './next-world.js'

export type Body = { chapter: string; tas: string; base?: string; reads?: Record<string, string> }
type Answer = { status?: number; body?: unknown }
/** What is asked of the program beside it, that makes routes. */
export type Drawing = { chapter: string; tas: string; rooms: string[]; lead?: true }
/** What it says about a file: a route as they are exported, with these rooms only. `dies`: in which room of a lead, and
 *  how many frames after she came in. Those behind it are not there then. */
export const drawnBy = ({ chapter, tas, rooms: want }: Drawing, dies?: [room: string, frames: number]) => {
  const [kind] = Object.keys(times(split(tas)))
  const track = route(chapter, tas, {}, kind)
  const name = (id: string) => id.replace(/ \(\d+\)$|#\d+$/, '')
  const last = dies ? track.房间.findIndex(([id]) => id === dies[0]) : Infinity
  const mine = track.房间.filter(([id], i) => i <= last && want.some((w) => name(w) === id))
  // It stops where the next room begins.
  const end = Math.min(track.n, (mine.at(-1)?.[2] ?? 0) + 2) - 1
  return {
    ...{ ok: true, server: { ms: 25, waited_ms: 5 }, version: { commit: 'paper' } },
    ...(dies && {
      lead: {
        finished: false,
        death: { room: dies[0], frame: dies[1], row: track.房间[last][1] + dies[1] },
        missed: want.filter((w) => !mine.some(([id]) => id === name(w))),
      },
    }),
    route: {
      ...{ ...track, 段: [{ 行: [0, end] }], 房间: mine },
      ...(dies && {
        事件: [
          ...track.事件.filter((e) => +e[0] <= track.房间[last][1]),
          [track.房间[last][1] + dies[1], 'death', dies[0]],
        ],
      }),
    },
  }
}
const NAME = /^[\w% +-]{1,40}\.tas$/
const text = (x: unknown): x is string =>
  typeof x === 'string' && !!x && x.length <= 400_000 && x.split('\n').length <= 30_000
const fine = (x: any): x is Body =>
  SENDABLE.includes(x?.chapter) &&
  text(x.tas) &&
  text(x.base) &&
  Object.entries(x.reads ?? {}).every(([name, t], i) => i < 5 && NAME.test(name) && text(t))

export async function cloud(c: Config, key: string, { port = 0, caps = CAPS } = {}) {
  const here = {
    url: '',
    key,
    /** Every question that was let in, the newest last. */
    asked: [] as Body[],
    /** Runs before a question is answered. What it returns is the answer instead. */
    first: undefined as undefined | ((q: Body) => Promise<Answer | void> | Answer | void),
    commit: 'paper',
    /** Every file that a route was asked for, and what makes it. */
    drawn: [] as Drawing[],
    draw: undefined as undefined | ((q: Drawing) => Promise<Answer> | Answer),
    async close() {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    },
  }
  async function answer({ chapter, tas, base, reads = {} }: Body) {
    const start = performance.now()
    const name = chapter + '.tas'
    const others = Object.fromEntries(Object.entries(reads).map(([k, t]) => [k, split(t)]))
    const run = (lines: string) => play(c, name, { ...others, [name]: split(lines) }, () => {}, caps)
    const [official, sent] = [await run(base!), await run(tas)]
    const bad = [official, sent].flatMap((r) => ('failed' in r ? [r.failed] : []))[0]
    return {
      ...(bad
        ? { ok: false, failed: bad === 'silent' ? 'play' : bad }
        : { ok: true, runs: { official, sent }, took_ms: {} }),
      chapter,
      server: {
        ms: Math.round(performance.now() - start) + 5,
        waited_ms: 5,
        nth: here.asked.length,
        up_s: 1.5,
      },
      version: { sim: '2030-01-01T00:00:00Z', commit: here.commit, official: 'paper' },
    }
  }
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const reply = ({ status = 200, body }: Answer) =>
      void res
        .writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
        .end(body === undefined ? '' : JSON.stringify(body))
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + here.key)
      return reply({ status: 401 })
    const q = JSON.parse(Buffer.concat(chunks).toString())
    if (req.url!.endsWith('/route')) {
      if (!here.draw) return reply({ status: 404 })
      here.drawn.push(q)
      return reply(await here.draw(q))
    }
    if (!fine(q)) return reply({ status: 400, body: { ok: false, failed: 'request' } })
    here.asked.push(q)
    reply((await here.first?.(q)) ?? { body: await answer(q) })
  })
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  here.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/judge`
  return here
}
