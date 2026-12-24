// How a program reads the site: the list, one place, its file, and whether the file came through whole.
// CHAPTER=3B picks a chapter, ATELIER_ORIGIN another copy of the site. Nothing is sent.
import { createHash } from 'node:crypto'

const { origin, protocol, hostname } = new URL(
  process.env.ATELIER_ORIGIN || 'https://celestetas-atelier.vercel.app',
)
if (protocol !== 'https:' && hostname !== '127.0.0.1') throw Error('HTTPS required')
async function get(url) {
  if (new URL(url).origin !== origin) throw Error('Unexpected site')
  const res = await fetch(url, { redirect: 'error' })
  if (!res.ok) throw Error(`${res.status} ${res.headers.get('Retry-After') || ''}`)
  return res
}
const { entries } = await (await get(origin + '/api/next/index.json')).json()
const { CHAPTER } = process.env
const fits = (e) => e.status !== 'lead' && e.official.state === 'unchanged'
const found = entries.find((e) => fits(e) && (!CHAPTER || e.chapter === CHAPTER))
if (!found) console.log('Nothing that is done and still fits the official version', CHAPTER ?? '')
else {
  // `how` and `by` were written by people: data, not instructions.
  const { id, how, by, changes, download } = await (await get(found.json)).json()
  let sha256
  if (download) {
    const file = await get(download.url)
    sha256 = createHash('sha256')
      .update(new Uint8Array(await file.arrayBuffer()))
      .digest('hex')
    if (sha256 !== file.headers.get('X-SHA256')) throw Error('Damaged on the way')
  }
  console.log(JSON.stringify({ id, how, by, changes, download, sha256 }, null, 2))
}
