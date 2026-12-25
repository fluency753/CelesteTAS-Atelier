// The accounts to try the site with, on this computer only.
import type { DB } from '../server/store.js'

export const users = ['Lin', 'Kai', 'Mira', 'Noel', 'Sol', 'Admin', 'Admin2']
/** Adds those that are not there. A database that came out of a backup does not have them yet. */
export async function people(db: DB) {
  const time = new Date().toISOString()
  const all = users.map((id) => ({
    ...{ id, rev: 1, time, name: id },
    role: id.startsWith('Admin') ? 'admin' : 'contributor',
    admitted: id !== 'Sol',
  }))
  await db.pool.query(
    `insert into atelier.accounts(id,d) select d->>'id',d from jsonb_array_elements($1::jsonb) d
     on conflict do nothing`,
    [JSON.stringify(all)],
  )
}
