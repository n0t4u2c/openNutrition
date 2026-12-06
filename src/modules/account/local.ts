// LOGIN_REQUIRED=false: a server without sign-in. There is exactly one user, the "local user":
// the admin that already exists (the oldest one), or a fresh account made on the first request.
// It has no password, so nobody can sign in to it from outside by guessing one.
import { asc, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { users } from '@/db/schema'
import type { User } from '@/server/session'
import { DEFAULT_SETTINGS } from './service'

/** Not a real address: `.invalid` never resolves (RFC 2606). */
export const LOCAL_EMAIL = 'local@opennutrition.invalid'

let cachedId: string | null = null

export async function localUser(db: Db): Promise<User> {
  if (cachedId) {
    const [u] = await db.select().from(users).where(eq(users.id, cachedId)).limit(1)
    if (u) return u
    cachedId = null
  }
  // an existing server that switches sign-in off keeps its data: the first admin is "you"
  const pick = () =>
    db
      .select()
      .from(users)
      .orderBy(sql`case when ${users.role} = 'admin' then 0 else 1 end`, asc(users.createdAt), asc(users.id))
      .limit(1)
  let [u] = await pick()
  if (!u) {
    await db
      .insert(users)
      .values({ email: LOCAL_EMAIL, passwordHash: null, displayName: 'You', role: 'admin', locale: 'en', unitSystem: 'imperial', settings: { ...DEFAULT_SETTINGS } })
      .onConflictDoNothing()
    ;[u] = await pick()
  }
  cachedId = u.id
  return u
}

/** Tests switch databases between cases. */
export function resetLocalUser() {
  cachedId = null
}
