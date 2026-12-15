import { storage } from 'wxt/utils/storage'
import { refreshSession, type Session } from '../core/sync/api'
import { SUPABASE_CONFIG } from '../core/sync/config'

// The signed-in session, apart from sync.ts so that platform/docs.ts can read it without an import cycle
// (sync.ts imports the storage modules, which are built on docs.ts). sync.ts re-exports both helpers.
export const sessionItem = storage.defineItem<Session | null>('local:syncSession', { fallback: null })

// Who is signed in on this device, from the stored session alone: no network, and it does not change when the token is
// refreshed. null only when nobody is signed in (a failed refresh over a bad network keeps the stored session).
export async function storedUserId(): Promise<string | null> {
  return (await sessionItem.getValue())?.userId ?? null
}

// A fresh access token, or null when the person has to sign in again.
// Also the session account.ts uses to call the server.
export async function currentSession(): Promise<Session | null> {
  const session = await sessionItem.getValue()
  if (!session) return null
  if (session.expiresAt - 60 > Math.floor(Date.now() / 1000)) return session
  const refreshed = await refreshSession(SUPABASE_CONFIG, session.refreshToken)
  if (!refreshed.ok) {
    if (refreshed.reason === 'rejected' || refreshed.reason === 'signed-out') await sessionItem.setValue(null)
    return null
  }
  await sessionItem.setValue(refreshed.session)
  return refreshed.session
}
