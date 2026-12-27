import type { Later } from './next-cloud.js'

/** The host puts a function to sleep as soon as it has answered, unless it is told what still goes on. Its own package
 *  finds the way to say so at the same place (waitUntil of @vercel/functions). */
function stay(going: Promise<unknown>) {
  type Host = { get?(): { waitUntil?(going: Promise<unknown>): void } | undefined }
  const all = globalThis as unknown as Record<symbol, Host | undefined>
  const host = all[Symbol.for('@vercel/request-context')]?.get?.()
  host?.waitUntil?.(going)
  return !!host?.waitUntil
}
/** What the site does when its host would like it to sleep. `rest`: what always has to happen before that. */
export const awake = (rest: () => Promise<void>) => ({
  later: ((work) => {
    const going = work()
    if (!stay(going.finally(rest))) return going
  }) satisfies Later,
  /** After every answer. */
  answered: () => void stay(rest()),
})
