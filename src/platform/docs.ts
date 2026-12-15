import { storage } from 'wxt/utils/storage'
import { DOCS_SYNC } from '../core/build'
import { listDocs, putDoc } from '../core/docs/api'
import { mergeList, mergeProfile, mergeValue, pruneTombstones, stampList, stampProfile, stampValue } from '../core/docs/merge'
import type { DocNotice } from '../core/docs/notice'
import { DOC_LABELS, type DocKind, type ListDoc, type ProfileDoc, type ValueDoc } from '../core/docs/types'
import type { SectionId } from '../core/profile/sections'
import type { Profile } from '../core/profile/types'
import { isConfigured, type ApiFailure } from '../core/sync/api'
import { SUPABASE_CONFIG } from '../core/sync/config'
import { currentSession, storedUserId } from './session'

// The shape of the WXT storage items the storage modules used before, so they keep their public API.
export type DocItem<T> = {
  getValue(): Promise<T>
  setValue(value: T): Promise<void>
  removeValue(): Promise<void>
  watch(cb: (value: T) => void): () => void
}

// Per kind, in `local:docMeta.<kind>` (one key each, so writes to different kinds from different pages cannot overwrite each other).
// The cache key itself keeps the plain value under its old name; the stamps and tombstones that make it a document live here.
// Builds without sync (DOCS_SYNC false) never write it.
export type DocMeta = {
  // The account this cache belongs to. The kind talks to the server only while this equals the signed-in user (set by sign-in, Task 4).
  userId: string | null
  // The server version the cache was last merged with or written as; 0 when no row is known.
  version: number
  // Item ids (lists), section ids (profile) or 'value' changed since the last write the server accepted.
  dirty: string[]
  stamps: Record<string, string>
  tombstones: Record<string, string>
  // The server refused the current content as too large: it is not sent again until the content changes.
  refused?: boolean
  // The account that signed out last while this cache was its own (or held data for it). Another account signing in
  // empties it instead of uploading it; the same account signing in again carries on. Set by sign-out (Task 4).
  heldFor?: string | null
}

const emptyMeta = (): DocMeta => ({ userId: null, version: 0, dirty: [], stamps: {}, tombstones: {} })

// A notice waiting in `local:docNotices` for a page to show it. Only the most recent ones are kept.
type PendingNotice = { id: string; notice: DocNotice }
const MAX_NOTICES = 10

const PUSH_DELAY_MS = 1500
// Retries after a conflict, on top of the first write.
const MAX_RETRIES = 3
const VALUE_KEY = 'value'

type Parts<T> = { value: T; stamps: Record<string, string>; tombstones: Record<string, string> }

// How one kind is built from the cache value and its metadata, stamped after an edit, and merged with the server copy.
// Method syntax on purpose: the registry keeps formats of different types side by side.
type Format<T, D> = {
  fallback(): T
  toDoc(value: T, meta: DocMeta): D
  parts(doc: D): Parts<T>
  stamp(prev: D, next: T, now: string): D
  merge(local: D, remote: D, dirty: string[], now: string): { doc: D; lost: string[] }
  // The server copy, or null when it cannot be read (then this device's copy stands).
  parse(data: unknown): D | null
  // How much is in a value, for the first-sign-in choice: items for a list, filled sections for the profile, 0 or 1 for a value.
  size(value: T): number
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const stringsOf = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {}

function listFormat<T extends { id: string }>(): Format<T[], ListDoc<T>> {
  return {
    fallback: () => [],
    toDoc: (items, meta) => ({ items, stamps: meta.stamps, tombstones: meta.tombstones }),
    parts: (doc) => ({ value: doc.items, stamps: doc.stamps, tombstones: doc.tombstones }),
    stamp: stampList,
    merge: (local, remote, dirty, now) => mergeList(local, remote, new Set(dirty), now),
    parse: (data) =>
      isRecord(data) && Array.isArray(data.items) ? { items: data.items as T[], stamps: stringsOf(data.stamps), tombstones: stringsOf(data.tombstones) } : null,
    size: (items) => items.length,
  }
}

function profileFormat(fallback: () => Profile): Format<Profile, ProfileDoc> {
  return {
    fallback,
    toDoc: (value, meta) => ({ value, stamps: meta.stamps as ProfileDoc['stamps'] }),
    parts: (doc) => ({ value: doc.value, stamps: stringsOf(doc.stamps), tombstones: {} }),
    stamp: stampProfile,
    merge: (local, remote, dirty, now) => mergeProfile(local, remote, new Set(dirty as SectionId[]), now),
    parse: (data) => (isRecord(data) && isRecord(data.value) ? { value: data.value as Profile, stamps: stringsOf(data.stamps) } : null),
    // Stamping over an empty profile marks exactly the sections that are filled. The optional fields left empty
    // (a cleared summary, a project list emptied again) are dropped first, as the empty profile does not have them.
    size: ({ summary, projects, ...rest }) => {
      const value: Profile = { ...rest, ...(summary ? { summary } : {}), ...(projects?.length ? { projects } : {}) }
      return Object.keys(stampProfile({ value: fallback(), stamps: {} }, value, 'filled').stamps).length
    },
  }
}

const stampsOf = (stamp: string): Record<string, string> => (stamp === '' ? {} : { [VALUE_KEY]: stamp })

function valueFormat<T>(fallback: T): Format<T, ValueDoc<T>> {
  return {
    fallback: () => fallback,
    toDoc: (value, meta) => ({ value, stamp: meta.stamps[VALUE_KEY] ?? '' }),
    parts: (doc) => ({ value: doc.value, stamps: stampsOf(doc.stamp), tombstones: {} }),
    stamp: stampValue,
    merge: (local, remote, dirty) => {
      const { doc, lost } = mergeValue(local, remote, dirty.length > 0)
      return { doc, lost: lost ? [VALUE_KEY] : [] }
    },
    parse: (data) => (isRecord(data) && 'value' in data && typeof data.stamp === 'string' ? { value: data.value as T, stamp: data.stamp } : null),
    size: (value) => (same(value, fallback) ? 0 : 1),
  }
}

const keysStampedAt = (parts: Parts<unknown>, stamp: string): string[] =>
  [...Object.entries(parts.stamps), ...Object.entries(parts.tombstones)].filter(([, at]) => at === stamp).map(([key]) => key)

// The ids or sections whose content differs between a document and a value: stamping the value over the document
// marks exactly those.
const MARK = 'changed'
function changedKeys<T, D>(format: Format<T, D>, doc: D, value: T): Set<string> {
  return new Set(keysStampedAt(format.parts(format.stamp(doc, value, MARK)) as Parts<unknown>, MARK))
}

// `key` is the cache key (the storage modules' old key, with the store's prefix).
type Entry = { kind: DocKind; key: `local:${string}`; cache: DocItem<unknown>; format: Format<unknown, unknown> }

// One set of documents over one storage namespace. The app uses the default store below; tests make two with different
// key prefixes to play two devices sharing one account.
export function createDocStore({ keyPrefix = '' }: { keyPrefix?: string } = {}) {
  const entries = new Map<DocKind, Entry>()
  const locks = new Map<DocKind, Promise<unknown>>()
  const pushes = new Map<DocKind, Promise<unknown>>()
  const timers = new Map<DocKind, ReturnType<typeof setTimeout>>()

  const prefixed = (key: string) => {
    const colon = key.indexOf(':')
    return `${key.slice(0, colon + 1)}${keyPrefix}${key.slice(colon + 1)}` as `local:${string}`
  }
  const metaKey = (kind: DocKind) => `local:${keyPrefix}docMeta.${kind}` as const
  const noticesKey = `local:${keyPrefix}docNotices` as const
  const entryOf = (kind: DocKind): Entry => {
    const entry = entries.get(kind)
    if (!entry) throw new Error(`doc kind ${kind} is not defined in this context`)
    return entry
  }

  // Runs one task at a time per kind in `chain`, whatever happened to the previous one.
  function serial<R>(chain: Map<DocKind, Promise<unknown>>, kind: DocKind, task: () => Promise<R>): Promise<R> {
    const run = (chain.get(kind) ?? Promise.resolve()).then(task, task)
    chain.set(kind, run.catch(() => undefined))
    return run
  }
  // Short read-modify-write steps on the cache and metadata. Never held across a request, so local writes are not delayed.
  const locked = <R>(kind: DocKind, task: () => Promise<R>) => serial(locks, kind, task)

  const readMeta = async (kind: DocKind): Promise<DocMeta> => ({ ...emptyMeta(), ...(await storage.getItem<DocMeta>(metaKey(kind))) })
  const writeMeta = (kind: DocKind, meta: DocMeta) => storage.setItem<DocMeta>(metaKey(kind), meta)
  // The value and its metadata in one storage write, so neither can land without the other.
  const writeBoth = (entry: Entry, value: unknown, meta: DocMeta) =>
    storage.setItems([
      { key: entry.key, value },
      { key: metaKey(entry.kind), value: meta },
    ])

  // Notices wait in `local:docNotices` (this device only, never one of the synced kinds) until a page shows them: a push or
  // a refresh in the background or the side panel has nobody listening in its own context. One change at a time here;
  // a failure to store one never reaches the push or refresh that raised it.
  let noticeChain: Promise<unknown> = Promise.resolve()
  const readNotices = async (): Promise<PendingNotice[]> => {
    const stored = await storage.getItem<PendingNotice[]>(noticesKey)
    return Array.isArray(stored) ? stored : []
  }
  function changeNotices(change: (pending: PendingNotice[]) => PendingNotice[] | null): Promise<void> {
    const run = noticeChain.then(async () => {
      const next = change(await readNotices())
      if (next !== null) await storage.setItem<PendingNotice[]>(noticesKey, next)
    })
    noticeChain = run.catch(() => undefined)
    return run.catch(() => undefined)
  }
  // The same notice still waiting is not added twice (a background refresh that keeps failing while offline).
  const emit = (notice: DocNotice): Promise<void> =>
    changeNotices((pending) =>
      pending.some((entry) => same(entry.notice, notice)) ? null : [...pending, { id: crypto.randomUUID(), notice }].slice(-MAX_NOTICES),
    )
  async function emitLost(labels: string[]): Promise<void> {
    const unique = [...new Set(labels)]
    if (unique.length > 0) await emit({ type: 'conflict', labels: unique })
  }

  // The kind talks to the server only for the account its cache belongs to.
  async function bound(meta: DocMeta): Promise<boolean> {
    if (!DOCS_SYNC || !isConfigured(SUPABASE_CONFIG) || meta.userId === null) return false
    return meta.userId === (await storedUserId())
  }

  // Merges a server copy into the cache. Returns the label to show when an edit made here lost to a different one.
  // `owner` is the account the copy was read for: if the cache changed hands since (sign-out, another account), it is dropped.
  function absorb(entry: Entry, data: unknown, version: number, owner: string | null): Promise<string[]> {
    const { kind, cache, format } = entry
    return locked(kind, async () => {
      const [value, meta] = await Promise.all([cache.getValue(), readMeta(kind)])
      if (meta.userId !== owner) return []
      const remote = format.parse(data)
      if (remote === null) {
        await writeMeta(kind, { ...meta, version })
        return []
      }
      const local = format.toDoc(value, meta)
      const { doc, lost } = format.merge(local, remote, meta.dirty, new Date().toISOString())
      const merged = format.parts(doc)
      // Whatever the merge kept that the server does not have yet still has to be sent.
      const dirty = [...changedKeys(format, remote, merged.value)]
      const changed = !same(merged.value, value)
      const after: DocMeta = { ...meta, version, stamps: merged.stamps, tombstones: merged.tombstones, dirty, refused: meta.refused === true && !changed }
      if (changed) await writeBoth(entry, merged.value, after)
      else await writeMeta(kind, after)
      const differs = changedKeys(format, local, merged.value)
      return lost.some((key) => differs.has(key)) ? [DOC_LABELS[kind]] : []
    })
  }

  // Sends the kind if it is dirty. Failures leave it dirty for the next refresh; nothing here throws at a caller.
  async function push(entry: Entry): Promise<void> {
    const { kind, cache, format } = entry
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const { value, meta } = await locked(kind, async () => ({ value: await cache.getValue(), meta: await readMeta(kind) }))
      if (meta.dirty.length === 0 || meta.refused === true) return
      if (!(await bound(meta))) return
      const session = await currentSession()
      // A session of another account than the cache's (switched between the two reads) sends nothing; the kind stays dirty.
      if (!session || session.userId !== meta.userId) return
      const answer = await putDoc(SUPABASE_CONFIG, session, kind, format.toDoc(value, meta), meta.version)
      // Answers for an account the cache no longer belongs to (signed out or switched meanwhile) are dropped.
      if (answer.ok) {
        await locked(kind, async () => {
          const [now, current] = await Promise.all([cache.getValue(), readMeta(kind)])
          if (current.userId !== meta.userId) return
          // An edit made while the request was out is still to be sent.
          const unchanged = same(now, value) && same(current.stamps, meta.stamps) && same(current.tombstones, meta.tombstones)
          await writeMeta(kind, { ...current, version: answer.version, dirty: unchanged ? [] : current.dirty })
        })
        return
      }
      if (answer.reason === 'too-large') {
        // Kept here and not sent again until the content changes (write() clears the flag). Content edited while the
        // request was out was not the one refused, so it stays eligible.
        await locked(kind, async () => {
          const [now, current] = await Promise.all([cache.getValue(), readMeta(kind)])
          if (current.userId === meta.userId && same(now, value)) await writeMeta(kind, { ...current, refused: true })
        })
        await emit({ type: 'too-large', label: DOC_LABELS[kind] })
        return
      }
      // A conflict without the server copy (a bare HTTP 409) cannot be merged: it is sent again on the next refresh.
      if (!('version' in answer) || typeof answer.version !== 'number') return
      await emitLost(await absorb(entry, answer.data, answer.version, meta.userId))
    }
  }

  // Sends what is dirty now. Pushes of one kind run one after another; a document transfer gives up after 60 s, so none waits for long.
  function flush(kind: DocKind): Promise<void> {
    const timer = timers.get(kind)
    if (timer !== undefined) clearTimeout(timer)
    timers.delete(kind)
    const entry = entries.get(kind)
    if (!entry) return Promise.resolve()
    // A storage error inside a push is not a caller's error: the kind stays dirty and the next refresh tries again.
    return serial(pushes, kind, () => push(entry)).catch(() => undefined)
  }

  function schedule(kind: DocKind) {
    const timer = timers.get(kind)
    if (timer !== undefined) clearTimeout(timer)
    timers.set(kind, setTimeout(() => void flush(kind), PUSH_DELAY_MS))
  }

  // Writes the cache (and its metadata) and returns: watchers see the value at once, and the server gets it after the
  // debounce, in the background. Only a local storage error (quota) reaches the caller.
  // `remove` deletes the cache key instead of storing the (fallback) value, as removeValue did before.
  async function write(entry: Entry, value: unknown, remove = false): Promise<void> {
    const { kind, cache, format } = entry
    // Without sync there is nothing to stamp for: the cache alone, as before Task 3.
    if (!DOCS_SYNC) return remove ? cache.removeValue() : cache.setValue(value)
    const meta = await locked(kind, async () => {
      const before = await readMeta(kind)
      const now = new Date().toISOString()
      const next = format.parts(format.stamp(format.toDoc(await cache.getValue(), before), value, now))
      const stamped = keysStampedAt(next, now)
      const tombstones = pruneTombstones(next.tombstones, now)
      // A pruned tombstone takes its dirty mark with it: there is nothing left to send for that id.
      const dirty = [...new Set([...before.dirty, ...stamped])].filter((key) => key in next.stamps || key in tombstones)
      const after: DocMeta = { ...before, stamps: next.stamps, tombstones, dirty, refused: before.refused === true && stamped.length === 0 }
      if (remove) {
        await cache.removeValue()
        await writeMeta(kind, after)
      } else {
        await writeBoth(entry, value, after)
      }
      return after
    })
    if (meta.dirty.length > 0 && (await bound(meta))) schedule(kind)
  }

  function define<T, D>(kind: DocKind, localKey: string, format: Format<T, D>): DocItem<T> {
    const key = prefixed(localKey)
    const item = storage.defineItem<T>(key, { fallback: format.fallback() })
    const cache: DocItem<T> = {
      getValue: () => item.getValue(),
      setValue: (value) => item.setValue(value),
      removeValue: () => item.removeValue(),
      watch: (cb) => item.watch((value) => cb(value ?? format.fallback())),
    }
    const entry: Entry = { kind, key, cache: cache as DocItem<unknown>, format: format as Format<unknown, unknown> }
    entries.set(kind, entry)
    return {
      getValue: cache.getValue,
      setValue: (value) => write(entry, value),
      // Emptying is an edit like any other: every item gets a tombstone, so the server and other devices drop them too.
      removeValue: () => write(entry, format.fallback(), true),
      watch: cache.watch,
    }
  }

  return {
    defineListDoc: <T extends { id: string }>(kind: DocKind, localKey: string): DocItem<T[]> => define(kind, localKey, listFormat<T>()),
    defineProfileDoc: (localKey: string, fallback: () => Profile): DocItem<Profile> => define('profile', localKey, profileFormat(fallback)),
    defineValueDoc: <T>(kind: DocKind, localKey: string, fallback: T): DocItem<T> => define(kind, localKey, valueFormat(fallback)),

    // Reads the server rows newer than the cache (only those carry their data), merges them in, then sends what is still
    // dirty. Answers why the server could not be read, so a sign-in can say so; null otherwise (also when there was nothing to do).
    async refreshDocs(): Promise<ApiFailure | null> {
      if (!DOCS_SYNC || !isConfigured(SUPABASE_CONFIG)) return null
      const userId = await storedUserId()
      if (userId === null) return null
      const since: Partial<Record<DocKind, number>> = {}
      for (const kind of entries.keys()) {
        const meta = await readMeta(kind)
        if (meta.userId === userId) since[kind] = meta.version
      }
      const kinds = Object.keys(since) as DocKind[]
      if (kinds.length === 0) return null
      const session = await currentSession()
      // A session of another account than the cache's (switched meanwhile) reads nothing into it.
      if (!session || session.userId !== userId) return null
      const listed = await listDocs(SUPABASE_CONFIG, session, since)
      if (!listed.ok) return listed.reason
      const labels: string[] = []
      for (const kind of kinds) {
        const entry = entries.get(kind)
        const row = listed.rows.find((candidate) => candidate.kind === kind)
        // An older row than the one already merged is a list read before our own last write landed.
        if (entry && row && row.version > (await readMeta(kind)).version) labels.push(...(await absorb(entry, row.data, row.version, userId)))
      }
      await emitLost(labels)
      await Promise.all(kinds.map(flush))
      return null
    },

    // Edits that lost to a newer one from another device, kinds the server refused as too large, and a sign-in that could not
    // read the account, raised in any context of this device. The ones still waiting come at once, then each new one; every
    // notice reaches a callback once. `id` is for clearDocNotices once the notice was shown.
    watchDocNotices(cb: (notice: DocNotice, id: string) => void): () => void {
      const seen = new Set<string>()
      let stopped = false
      const deliver = (pending: unknown) => {
        if (stopped || !Array.isArray(pending)) return
        for (const { id, notice } of pending as PendingNotice[]) {
          if (seen.has(id)) continue
          seen.add(id)
          cb(notice, id)
        }
      }
      void readNotices().then(deliver, () => undefined)
      const unwatch = storage.watch<PendingNotice[]>(noticesKey, deliver)
      return () => {
        stopped = true
        unwatch()
      }
    },

    // The page showed these: they are not shown again, here or in another page.
    clearDocNotices: (ids: string[]): Promise<void> =>
      changeNotices((pending) => (pending.some((entry) => ids.includes(entry.id)) ? pending.filter((entry) => !ids.includes(entry.id)) : null)),

    // For a sign-in that could not read the account (platform/docs-session.ts), and for tests.
    raiseDocNotice: (notice: DocNotice): Promise<void> => emit(notice),

    // Settles once every push started so far has ended (for tests, and for a last send before signing out).
    async whenPushed(): Promise<void> {
      await Promise.all([...pushes.values()])
    },

    // Sends every dirty kind now, without waiting for the debounce, and settles once those pushes have ended
    // (signing out, and the end of a background feed run, before the worker may stop).
    async pushNow(): Promise<void> {
      await Promise.all([...entries.keys()].map(flush))
    },

    readDocMeta: readMeta,
    // For sign-in (Task 4): binds a kind to an account, or resets its version and dirty list.
    setDocMeta: (kind: DocKind, patch: Partial<DocMeta>): Promise<void> => locked(kind, async () => writeMeta(kind, { ...(await readMeta(kind)), ...patch })),

    // The first-sign-in counts: what this device holds, and what a server copy holds.
    async localSize(kind: DocKind): Promise<number> {
      const { cache, format } = entryOf(kind)
      return format.size(await cache.getValue())
    },
    remoteSize(kind: DocKind, data: unknown): number {
      const { format } = entryOf(kind)
      const remote = format.parse(data)
      return remote === null ? 0 : format.size(format.parts(remote).value)
    },

    // This device's copy becomes the account's: it is stamped as an edit over the server copy (or over nothing when there
    // is no row), every difference marked dirty, and the kind bound to `userId`. Server items this device does not have get
    // tombstones, so other devices drop them too. The cache value itself is not touched; the next refreshDocs sends it.
    // A kind already bound to `userId` (done in another page meanwhile) is left alone.
    adoptLocal(kind: DocKind, userId: string, remote: { data: unknown; version: number } | null): Promise<void> {
      const entry = entryOf(kind)
      const { cache, format } = entry
      return locked(kind, async () => {
        const [value, meta] = await Promise.all([cache.getValue(), readMeta(kind)])
        if (meta.userId === userId) return
        const now = new Date().toISOString()
        const base = (remote === null ? null : format.parse(remote.data)) ?? format.toDoc(format.fallback(), emptyMeta())
        const next = format.parts(format.stamp(base, value, now))
        await writeMeta(kind, {
          userId,
          version: remote?.version ?? 0,
          dirty: keysStampedAt(next, now),
          stamps: next.stamps,
          tombstones: pruneTombstones(next.tombstones, now),
        })
      })
    },

    // Empties the cache and its metadata in one write, with no tombstones, so nothing of it is ever sent. With a `userId`
    // the empty kind is bound to that account and the next refreshDocs fills it from the server copy. `heldFor` records
    // the account that just signed out, so whatever is written here later is not taken for another account's.
    resetDoc(kind: DocKind, userId: string | null, heldFor: string | null = null): Promise<void> {
      const entry = entryOf(kind)
      const timer = timers.get(kind)
      if (timer !== undefined) clearTimeout(timer)
      timers.delete(kind)
      return locked(kind, () => writeBoth(entry, entry.format.fallback(), { ...emptyMeta(), userId, ...(heldFor === null ? {} : { heldFor }) }))
    },
  }
}

export type DocStore = ReturnType<typeof createDocStore>

const docs = createDocStore()

export const defineListDoc = docs.defineListDoc
export const defineProfileDoc = docs.defineProfileDoc
export const defineValueDoc = docs.defineValueDoc
export const refreshDocs = docs.refreshDocs
export const watchDocNotices = docs.watchDocNotices
export const clearDocNotices = docs.clearDocNotices
// The account's copy could not be read at sign-in: the page says why instead of showing an empty workspace without a word.
export const reportDocFailure = (reason: ApiFailure): Promise<void> => docs.raiseDocNotice({ type: 'failed', reason })
export const whenPushed = docs.whenPushed
export const pushNow = docs.pushNow
export const readDocMeta = docs.readDocMeta
export const setDocMeta = docs.setDocMeta
export const localDocSize = docs.localSize
export const remoteDocSize = docs.remoteSize
export const adoptLocalDoc = docs.adoptLocal
export const resetDoc = docs.resetDoc

// Options and the side panel read the server again whenever they come back into view (and once on mount). When the page
// goes away (hidden, closed) or the network comes back, what is still waiting is sent at once instead of after the 1.5 s
// debounce, so an edit made just before closing the tab reaches the account.
export function refreshDocsOnVisible(store: Pick<DocStore, 'refreshDocs' | 'pushNow'> = docs): () => void {
  const push = () => void store.pushNow().catch(() => undefined)
  const onChange = () => {
    if (document.visibilityState === 'visible') void store.refreshDocs().catch(() => undefined)
    else push()
  }
  if (document.visibilityState === 'visible') onChange()
  document.addEventListener('visibilitychange', onChange)
  window.addEventListener('pagehide', push)
  window.addEventListener('online', push)
  return () => {
    document.removeEventListener('visibilitychange', onChange)
    window.removeEventListener('pagehide', push)
    window.removeEventListener('online', push)
  }
}
