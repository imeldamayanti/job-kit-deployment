import { storage } from 'wxt/utils/storage'
import { DOCS_SYNC } from '../core/build'
import { deleteAccount, isConfigured, sendOtp, signOut, verifyOtp, type ApiFailure } from '../core/sync/api'
import { SUPABASE_CONFIG } from '../core/sync/config'
import { forgetOtherAccount, onAccountDeleted, onSignedIn, onSignedOut } from './docs-session'
import { requestOrigins } from './permissions'
import { currentSession, sessionItem } from './session'
import { noteEvent } from './telemetry'

export { currentSession, storedUserId } from './session'

// Signing in ties this device's documents (profile, applications, CVs, letters, feed) to the account: they are kept in
// user_docs and cached here (platform/docs.ts, platform/docs-session.ts). The session lives in local storage (platform/session.ts).
// The old encrypted sync (password unlock, user_data) is retired; only its own keys are removed, never the data it synced.
const LEGACY_SYNC_KEYS = ['session:syncKey', 'local:syncState', 'local:syncLastAt'] as const
export const forgetLegacySync = (): Promise<void> => storage.removeItems([...LEGACY_SYNC_KEYS])

const cfg = SUPABASE_CONFIG
export const syncConfigured = (): boolean => isConfigured(cfg)
export const supabaseOrigin = (): string[] => (syncConfigured() ? [`${new URL(cfg.url).origin}/*`] : [])

// `configured`: this build keeps data in an account (the server build with a Supabase project). The others stay local.
export type Account = { configured: boolean; email: string | null }

export async function loadAccount(): Promise<Account> {
  const session = await sessionItem.getValue()
  return { configured: syncConfigured() && DOCS_SYNC, email: session?.email ?? null }
}

// The credit status cached by platform/account.ts belongs to the person who signed in, so it goes with the session.
// Same key as accountStatusItem there (account.ts imports this file, so it cannot be imported from here).
const clearAccountStatus = (): Promise<void> => storage.removeItem('local:accountStatus')

// Must start inside a click, before any await (it asks Chrome for the Supabase host).
export const allowServer = (): Promise<boolean> => requestOrigins(supabaseOrigin())

export const startLogin = (email: string) => sendOtp(cfg, email.trim())

// Another account's cache is emptied before the new session is stored, so it is never shown to or sent for this one.
// The first sync (upload, take, or ask) then starts without holding the sign-in: a slow server does not block the page.
export async function finishLogin(email: string, code: string): Promise<{ ok: true } | { ok: false; reason: ApiFailure }> {
  const result = await verifyOtp(cfg, email.trim(), code.trim())
  if (!result.ok) return result
  await forgetOtherAccount(result.session.userId)
  await sessionItem.setValue(result.session)
  void onSignedIn(result.session.userId).catch(() => undefined)
  return { ok: true }
}

// Signs out of this device only: the server copy stays and the person can sign back in later. While the session still
// exists the documents send what is waiting and empty themselves; after that nothing is sent. A storage error there (a
// full quota) does not keep the person signed in: the session is forgotten anyway, and the error counted.
export async function signOutDevice(): Promise<void> {
  try {
    await onSignedOut()
  } catch {
    void noteEvent('error')
  }
  const session = await sessionItem.getValue()
  if (session) await signOut(cfg, session)
  await Promise.all([sessionItem.setValue(null), clearAccountStatus(), forgetLegacySync()])
}

// "Hapus akun": the account and every server row go; this device's own data stays. Only a confirmed server answer counts.
export async function deleteMyAccount(): Promise<{ ok: true } | { ok: false; reason: ApiFailure }> {
  const session = await currentSession()
  if (!session) return { ok: false, reason: 'signed-out' }
  const result = await deleteAccount(cfg, session)
  if (!result.ok) return result
  await onAccountDeleted()
  await Promise.all([sessionItem.setValue(null), clearAccountStatus(), forgetLegacySync()])
  return { ok: true }
}
