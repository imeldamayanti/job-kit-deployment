import { DOCS_SYNC } from '../core/build'
import { listDocs } from '../core/docs/api'
import { DOC_LABELS, type DocKind } from '../core/docs/types'
import { isConfigured } from '../core/sync/api'
import { SUPABASE_CONFIG } from '../core/sync/config'
// The storage modules define the six documents in the default store; imported here so every page (and the background)
// that signs in or out has all six to bind, fill or empty.
import './application-storage'
import './feed-storage'
import './storage'
import { adoptLocalDoc, localDocSize, pushNow, readDocMeta, refreshDocs, remoteDocSize, resetDoc, setDocMeta, type DocMeta } from './docs'
import { currentSession, storedUserId } from './session'

// Ties the cached documents to the account that is signed in (spec "Migrasi dari data lokal dan sync lama"):
// the first sign-in uploads, takes, or asks; another account never gets this one's cache; signing out empties it.

export type FirstSyncConflict = { kind: DocKind; label: string; localCount: number; serverCount: number }
export type FirstSyncChoices = Partial<Record<DocKind, 'local' | 'server'>>

const KINDS = Object.keys(DOC_LABELS) as DocKind[]
// Signing out tries once to send what is still waiting, but does not hold the page for a slow server.
const SIGN_OUT_PUSH_MS = 3000

const active = () => DOCS_SYNC && isConfigured(SUPABASE_CONFIG)

// The cache belongs to another account: one that is or was signed in here (`userId`), one that signed out and left data
// held for it (`heldFor`), or, for data from before this version that carries neither, the account of the session still
// stored when the new one signs in (the old encrypted sync's). Then all six kinds are emptied, never uploaded, and bound to
// `userId` so the next refresh fills them from its own copy. Local only: finishLogin runs it before storing the new session.
// Data that never belonged to any account (no owner, no held-for, no old session) stays this device's own.
export async function forgetOtherAccount(userId: string): Promise<boolean> {
  if (!active()) return false
  const [metas, previous] = await Promise.all([Promise.all(KINDS.map(readDocMeta)), storedUserId()])
  const ownerOf = (meta: DocMeta) => meta.userId ?? meta.heldFor ?? previous
  if (!metas.some((meta) => { const owner = ownerOf(meta); return owner !== null && owner !== undefined && owner !== userId })) return false
  for (const kind of KINDS) await resetDoc(kind, userId)
  return true
}

async function signIn(userId: string): Promise<{ conflicts: FirstSyncConflict[] }> {
  const none = { conflicts: [] }
  if (!active()) return none
  if (await forgetOtherAccount(userId)) {
    await refreshDocs()
    return none
  }
  const metas = await Promise.all(KINDS.map(readDocMeta))
  const open = KINDS.filter((_, index) => metas[index]?.userId !== userId)
  if (open.length > 0) {
    const session = await currentSession()
    // Without the server copies nothing is bound: the kinds stay on this device only, and the next start tries again.
    if (!session) return none
    const listed = await listDocs(SUPABASE_CONFIG, session)
    if (!listed.ok) return none
    const conflicts: FirstSyncConflict[] = []
    for (const kind of open) {
      const row = listed.rows.find((candidate) => candidate.kind === kind)
      const serverCount = row ? remoteDocSize(kind, row.data) : 0
      const localCount = await localDocSize(kind)
      if (serverCount === 0) await adoptLocalDoc(kind, userId, row ? { data: row.data, version: row.version } : null)
      else if (localCount === 0) await resetDoc(kind, userId)
      // Both hold something: nothing is written until the person chooses (resolveFirstSync).
      else conflicts.push({ kind, label: DOC_LABELS[kind], localCount, serverCount })
    }
    // Server copies are merged in and the uploads sent before the next save here.
    await refreshDocs()
    return { conflicts }
  }
  await refreshDocs()
  return none
}

// One run at a time per page: the sign-in and the page opening right after it share it.
let running: { userId: string; result: Promise<{ conflicts: FirstSyncConflict[] }> } | null = null

// After sign-in, and whenever a page or the background starts with someone signed in (users who were signed in before
// this version, a choice left open, a server that could not be reached). Already-bound kinds only refresh.
export function onSignedIn(userId: string): Promise<{ conflicts: FirstSyncConflict[] }> {
  if (running?.userId === userId) return running.result
  const result = signIn(userId).finally(() => {
    if (running?.result === result) running = null
  })
  running = { userId, result }
  return result
}

// The open first-sync choices of whoever is signed in; nothing when nobody is.
export async function checkFirstSync(): Promise<FirstSyncConflict[]> {
  const userId = await storedUserId()
  if (userId === null) return []
  return (await onSignedIn(userId)).conflicts
}

// 'local': this device's copy replaces the account's (written over the server version, so a newer write elsewhere is
// merged, not overwritten). 'server': the account's copy replaces this device's. Rejects, with nothing written, when the
// server cannot be read.
export async function resolveFirstSync(choices: FirstSyncChoices): Promise<void> {
  if (!active()) return
  const userId = await storedUserId()
  const session = await currentSession()
  if (userId === null || !session) throw new Error('signed-out')
  const listed = await listDocs(SUPABASE_CONFIG, session)
  if (!listed.ok) throw new Error(listed.reason)
  for (const kind of KINDS) {
    const choice = choices[kind]
    if (choice === undefined || (await readDocMeta(kind)).userId === userId) continue
    const row = listed.rows.find((candidate) => candidate.kind === kind)
    if (choice === 'local') await adoptLocalDoc(kind, userId, row ? { data: row.data, version: row.version } : null)
    else await resetDoc(kind, userId)
  }
  await refreshDocs()
}

// Called before the session is forgotten. What is still waiting is sent once (not waited on for long), then every kind
// this account owns is emptied, with its metadata, so the next person here starts clean and nothing is sent afterwards.
// Kept on this device instead: a kind the server did not get yet (offline; still marked as this account, so it goes out if
// the same person signs in again), and data never given to an account (a first-sync choice still open).
// All six kinds record the account as `heldFor`, so nothing left here, or written later (a feed run that was still going),
// reaches another account: that sign-in empties them (forgetOtherAccount). Builds without sync have no account data.
export async function onSignedOut(): Promise<void> {
  if (!active()) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([pushNow(), new Promise<void>((resolve) => (timer = setTimeout(resolve, SIGN_OUT_PUSH_MS)))])
  clearTimeout(timer)
  const metas = await Promise.all(KINDS.map(readDocMeta))
  const owner = (await storedUserId()) ?? metas.find((meta) => meta.userId !== null)?.userId ?? null
  for (const [index, kind] of KINDS.entries()) {
    const meta = metas[index]!
    if (meta.userId !== null && meta.dirty.length === 0) await resetDoc(kind, null, owner)
    else if (owner !== null) await setDocMeta(kind, { heldFor: owner })
  }
}

// The account is gone, and the data on this device stays (as the Akun page promises). It no longer belongs to an
// account: the next sign-in treats it like data from before any account (upload, or ask).
export async function onAccountDeleted(): Promise<void> {
  if (!active()) return
  for (const kind of KINDS) await setDocMeta(kind, { userId: null, heldFor: null, version: 0, dirty: [] })
}
