import type { Later } from './next-cloud.js'

/** The host puts a function to sleep as soon as it has answered, unless it is told what still goes on. Its own package
 *  finds the way to say so at the same place (waitUntil of @vercel/functions). */
export const later: Later = (work) => {
  type Host = { get?(): { waitUntil?(going: Promise<void>): void } | undefined }
  const all = globalThis as unknown as Record<symbol, Host | undefined>
  const host = all[Symbol.for('@vercel/request-context')]?.get?.()
  const going = work()
  if (!host?.waitUntil) return going
  host.waitUntil(going)
}
