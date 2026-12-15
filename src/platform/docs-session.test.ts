import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { Application } from '../core/applications/types'
import { DOC_LABELS, type DocKind, type ListDoc } from '../core/docs/types'
import { createDefaultSettings, normalizeSettings } from '../core/feed/settings'
import { createEmptyProfile, setPersonalField } from '../core/profile/profile'
import type { Session } from '../core/sync/api'

const flags = vi.hoisted(() => ({ docsSync: true }))
vi.mock('../core/build', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/build')>()),
  get DOCS_SYNC() {
    return flags.docsSync
  },
}))
vi.mock('../core/sync/config', () => ({ SUPABASE_CONFIG: { url: 'https://abc.supabase.co', key: 'sb_publishable_test' } }))
vi.mock('../core/docs/api', () => ({ listDocs: vi.fn(), putDoc: vi.fn() }))
vi.mock('./session', () => ({ currentSession: vi.fn(), storedUserId: vi.fn() }))
const caps = vi.hoisted(() => ({ extension: true }))
vi.mock('./capabilities', () => ({ capabilities: caps }))

import { listDocs, putDoc } from '../core/docs/api'
import { loadApplicationData, saveApplications } from './application-storage'
import { readDocMeta, setDocMeta } from './docs'
import { checkFirstSync, forgetOtherAccount, onAccountDeleted, onSignedIn, onSignedOut, resolveFirstSync } from './docs-session'
import { loadFeed, loadSettings } from './feed-storage'
import { currentSession, storedUserId } from './session'
import { loadProfile, saveProfile } from './storage'

const KINDS = Object.keys(DOC_LABELS) as DocKind[]
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

// put_user_doc in memory, one set of rows per account (RLS): the version check and the conflict answer.
type Row = { data: unknown; version: number }
let accounts = new Map<string, Map<DocKind, Row>>()
// Who is signed in on this device (the stored session). null: nobody.
let signedIn: string | null = null
const rowsOf = (userId: string) => {
  if (!accounts.has(userId)) accounts.set(userId, new Map())
  return accounts.get(userId)!
}
const session = (userId: string): Session => ({ accessToken: `at-${userId}`, refreshToken: 'rt', expiresAt: 9_999_999_999, userId, email: `${userId}@b.co` })

function serve() {
  // Like the real one: only the kinds asked for, and only when the server holds a newer version.
  vi.mocked(listDocs).mockImplementation(async (_config, s, since) => ({
    ok: true,
    rows: [...rowsOf(s.userId)]
      .filter(([kind, row]) => since[kind] !== undefined && row.version > since[kind]!)
      .map(([kind, row]) => ({ kind, data: clone(row.data), version: row.version })),
  }))
  vi.mocked(putDoc).mockImplementation(async (_config, s, kind, data, expected) => {
    const rows = rowsOf(s.userId)
    const row = rows.get(kind)
    const current = row?.version ?? 0
    if (current !== expected) return { ok: false, reason: 'conflict', version: current, data: row ? clone(row.data) : null }
    rows.set(kind, { data: clone(data), version: current + 1 })
    return { ok: true, version: current + 1 }
  })
}

const app = (id: string): Application => ({
  id,
  jobId: null,
  job: { title: 'Frontend', company: 'PT Contoh', url: '', source: 'manual', description: '', capturedAt: '2026-12-01T00:00:00.000Z' },
  status: 'draft',
  cvId: null,
  letterId: null,
  followUpAt: null,
  notes: '',
  events: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})
const listRow = (items: { id: string }[], stamp = '2026-12-10T00:00:00.000Z'): ListDoc<{ id: string }> => ({
  items,
  stamps: Object.fromEntries(items.map((item) => [item.id, stamp])),
  tombstones: {},
})
const serverIds = (userId: string, kind: DocKind) => (rowsOf(userId).get(kind)?.data as ListDoc<{ id: string }> | undefined)?.items.map((item) => item.id)
const localIds = async () => (await loadApplicationData()).applications.map((item) => item.id)
// Everything any request carried to the server.
const sent = () => JSON.stringify(vi.mocked(putDoc).mock.calls.map((call) => call[3]))

// Data written by an older version, or before anyone signed in: the plain cache keys, no docMeta.
async function legacy(applications: Application[]) {
  await fakeBrowser.storage.local.set({ applications })
}

beforeEach(() => {
  fakeBrowser.reset()
  flags.docsSync = true
  caps.extension = true
  accounts = new Map()
  signedIn = null
  vi.mocked(listDocs).mockReset()
  vi.mocked(putDoc).mockReset()
  serve()
  vi.mocked(currentSession).mockReset()
  vi.mocked(currentSession).mockImplementation(async () => (signedIn === null ? null : session(signedIn)))
  vi.mocked(storedUserId).mockReset()
  vi.mocked(storedUserId).mockImplementation(async () => signedIn)
})

afterEach(() => {
  vi.useRealTimers()
})

// What finishLogin does: the cache of another account is emptied while the previous session (if any) is still stored,
// then the new session is stored and the first sync runs.
async function signInAs(userId: string) {
  await forgetOtherAccount(userId)
  signedIn = userId
  return onSignedIn(userId)
}
// The notices waiting for a page to show them (platform/docs.ts).
const pendingNotices = async () =>
  (((await fakeBrowser.storage.local.get('docNotices')).docNotices ?? []) as { notice: unknown }[]).map((entry) => entry.notice)
// Every request the server got for one account.
const putsFor = (userId: string) => vi.mocked(putDoc).mock.calls.filter((call) => call[1].userId === userId)
async function expectAllSixEmpty() {
  const data = await loadApplicationData()
  expect(data.applications).toEqual([])
  expect(data.cvs).toEqual([])
  expect(data.letters).toEqual([])
  expect((await loadProfile()).personal.firstName).toBe('')
  expect(await loadFeed()).toEqual([])
  expect(await loadSettings()).toEqual(normalizeSettings(createDefaultSettings()))
}

describe('onSignedIn: another account signs in on this browser', () => {
  it('empties the cache of the account that was here, uploads none of it, and fills it from the new account', async () => {
    await saveProfile(setPersonalField(createEmptyProfile(), 'firstName', 'Ani'))
    await legacy([app('a1'), app('a2')])
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'A' })
    rowsOf('B').set('applications', { data: listRow([app('b1'), app('b2')]), version: 4 })

    signedIn = 'B'
    expect(await onSignedIn('B')).toEqual({ conflicts: [] })

    expect(await localIds()).toEqual(['b1', 'b2'])
    expect((await loadProfile()).personal.firstName).toBe('')
    expect(sent()).not.toContain('a1')
    expect(sent()).not.toContain('Ani')
    expect(serverIds('B', 'applications')).toEqual(['b1', 'b2'])
    expect(rowsOf('B').get('applications')?.version).toBe(4)
    for (const kind of KINDS) expect((await readDocMeta(kind)).userId).toBe('B')
  })

  it('empties it even when the server cannot be reached, so the new account never sees it', async () => {
    await legacy([app('a1')])
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'A' })
    vi.mocked(listDocs).mockResolvedValue({ ok: false, reason: 'network' })

    signedIn = 'B'
    await onSignedIn('B')

    expect(await localIds()).toEqual([])
    expect(putDoc).not.toHaveBeenCalled()
  })
})

describe('onSignedIn: the first sign-in with data on this device', () => {
  it('uploads the cache when the account has nothing yet', async () => {
    await legacy([app('x'), app('y'), app('z')])

    signedIn = 'u1'
    expect(await onSignedIn('u1')).toEqual({ conflicts: [] })

    expect(serverIds('u1', 'applications')).toEqual(['x', 'y', 'z'])
    const sentDoc = rowsOf('u1').get('applications')?.data as ListDoc<{ id: string }>
    expect(Object.keys(sentDoc.stamps).sort()).toEqual(['x', 'y', 'z'])
    expect((await readDocMeta('applications')).userId).toBe('u1')
    expect((await readDocMeta('applications')).dirty).toEqual([])
    expect(await localIds()).toEqual(['x', 'y', 'z'])
  })

  it('takes the account copy when this device has nothing', async () => {
    rowsOf('u1').set('applications', { data: listRow([app('s1')]), version: 2 })

    signedIn = 'u1'
    expect(await onSignedIn('u1')).toEqual({ conflicts: [] })

    expect(await localIds()).toEqual(['s1'])
    expect(putDoc).not.toHaveBeenCalled()
  })

  it('asks when both have data, and writes nothing until the choice is made', async () => {
    await legacy([app('l1'), app('l2'), app('l3')])
    rowsOf('u1').set('applications', { data: listRow(['s1', 's2', 's3', 's4', 's5'].map(app)), version: 7 })

    signedIn = 'u1'
    const { conflicts } = await onSignedIn('u1')

    expect(conflicts).toEqual([{ kind: 'applications', label: 'Lamaran', localCount: 3, serverCount: 5 }])
    expect(putDoc).not.toHaveBeenCalled()
    expect(await localIds()).toEqual(['l1', 'l2', 'l3'])
    expect(serverIds('u1', 'applications')).toEqual(['s1', 's2', 's3', 's4', 's5'])
    expect((await readDocMeta('applications')).userId).toBeNull()
    // Asked again the next time a page opens, still without writing.
    expect(await checkFirstSync()).toEqual(conflicts)
    expect(putDoc).not.toHaveBeenCalled()
  })

  it('counts the filled profile sections (an emptied summary or project list is not filled)', async () => {
    await saveProfile({ ...setPersonalField(createEmptyProfile(), 'firstName', 'Siti'), projects: [] })
    const server = { ...createEmptyProfile(), personal: { ...createEmptyProfile().personal, firstName: 'Sita' }, skills: ['SQL'], custom: [] }
    rowsOf('u1').set('profile', { data: { value: server, stamps: { personal: '2026-12-10T00:00:00.000Z', experience: '2026-12-10T00:00:00.000Z' } }, version: 1 })

    signedIn = 'u1'
    const { conflicts } = await onSignedIn('u1')

    expect(conflicts).toEqual([{ kind: 'profile', label: 'Profil', localCount: 1, serverCount: 2 }])
  })

  it('does nothing in builds without sync', async () => {
    flags.docsSync = false
    await legacy([app('x')])

    signedIn = 'u1'
    expect(await onSignedIn('u1')).toEqual({ conflicts: [] })

    expect(listDocs).not.toHaveBeenCalled()
    expect(putDoc).not.toHaveBeenCalled()
  })

  it('leaves everything unbound when the server cannot be read, and tries again later', async () => {
    await legacy([app('x')])
    vi.mocked(listDocs).mockResolvedValueOnce({ ok: false, reason: 'network' })

    signedIn = 'u1'
    expect(await onSignedIn('u1')).toEqual({ conflicts: [] })
    expect((await readDocMeta('applications')).userId).toBeNull()
    expect(putDoc).not.toHaveBeenCalled()

    expect(await checkFirstSync()).toEqual([])
    expect(serverIds('u1', 'applications')).toEqual(['x'])
  })
})

describe('a sign-in that cannot read the account says so', () => {
  it('another account was here: the emptied workspace comes with a notice', async () => {
    await legacy([app('a1')])
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'A' })
    vi.mocked(listDocs).mockResolvedValue({ ok: false, reason: 'network' })

    signedIn = 'B'
    await onSignedIn('B')

    expect(await localIds()).toEqual([])
    expect(await pendingNotices()).toEqual([{ type: 'failed', reason: 'network' }])
  })

  it('the first sign-in in a new browser: a notice instead of an empty workspace without a word', async () => {
    vi.mocked(listDocs).mockResolvedValue({ ok: false, reason: 'server' })

    signedIn = 'u1'
    await onSignedIn('u1')

    expect(await pendingNotices()).toEqual([{ type: 'failed', reason: 'server' }])
  })

  it('switching accounts through the real sign-in order: a failed first read comes with a notice', async () => {
    await legacy([app('a1')])
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'A' })
    vi.mocked(listDocs).mockResolvedValue({ ok: false, reason: 'network' })

    await signInAs('B')

    expect(await localIds()).toEqual([])
    expect(await pendingNotices()).toEqual([{ type: 'failed', reason: 'network' }])
  })

  it('switching accounts through the real sign-in order: a successful read gives no notice', async () => {
    await legacy([app('a1')])
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'A' })
    rowsOf('B').set('applications', { data: listRow([app('b1')]), version: 1 })

    await signInAs('B')

    expect(await localIds()).toEqual(['b1'])
    expect(await pendingNotices()).toEqual([])
  })

  it('a refresh of kinds already bound and already read that fails says nothing (the next one tries again)', async () => {
    signedIn = 'u1'
    for (const kind of KINDS) await setDocMeta(kind, { userId: 'u1', version: 3 })
    vi.mocked(listDocs).mockResolvedValue({ ok: false, reason: 'network' })

    await onSignedIn('u1')

    expect(await pendingNotices()).toEqual([])
  })
})

describe('a session of another account than the stored one (switched meanwhile)', () => {
  it('the first sign-in reads and binds nothing', async () => {
    await legacy([app('x')])
    signedIn = 'u1'
    vi.mocked(currentSession).mockResolvedValue(session('u2'))

    expect(await onSignedIn('u1')).toEqual({ conflicts: [] })

    expect(listDocs).not.toHaveBeenCalled()
    expect(putDoc).not.toHaveBeenCalled()
    expect((await readDocMeta('applications')).userId).toBeNull()
  })

  it('resolveFirstSync rejects and writes nothing', async () => {
    await legacy([app('l1')])
    rowsOf('u1').set('applications', { data: listRow([app('s1')]), version: 2 })
    signedIn = 'u1'
    await onSignedIn('u1')
    vi.mocked(listDocs).mockClear()
    vi.mocked(currentSession).mockResolvedValue(session('u2'))

    await expect(resolveFirstSync({ applications: 'local' })).rejects.toThrow()

    expect(listDocs).not.toHaveBeenCalled()
    expect(putDoc).not.toHaveBeenCalled()
    expect((await readDocMeta('applications')).userId).toBeNull()
  })
})

describe('resolveFirstSync', () => {
  beforeEach(async () => {
    await legacy([app('l1'), app('l2'), app('l3')])
    rowsOf('u1').set('applications', { data: listRow(['s1', 's2', 's3', 's4', 's5'].map(app)), version: 7 })
    signedIn = 'u1'
    await onSignedIn('u1')
  })

  it('"server" replaces this device with the account copy', async () => {
    await resolveFirstSync({ applications: 'server' })

    expect(await localIds()).toEqual(['s1', 's2', 's3', 's4', 's5'])
    expect(putDoc).not.toHaveBeenCalled()
    expect((await readDocMeta('applications')).userId).toBe('u1')
  })

  it('"local" replaces the account copy, written over the server version, and the dropped items stay deleted', async () => {
    await resolveFirstSync({ applications: 'local' })

    expect(serverIds('u1', 'applications')).toEqual(['l1', 'l2', 'l3'])
    expect(vi.mocked(putDoc).mock.calls[0]?.[4]).toBe(7)
    const doc = rowsOf('u1').get('applications')?.data as ListDoc<{ id: string }>
    expect(Object.keys(doc.tombstones).sort()).toEqual(['s1', 's2', 's3', 's4', 's5'])
    expect(await localIds()).toEqual(['l1', 'l2', 'l3'])
  })

  it('writes nothing and says so when the server cannot be read', async () => {
    vi.mocked(listDocs).mockResolvedValueOnce({ ok: false, reason: 'network' })

    await expect(resolveFirstSync({ applications: 'local' })).rejects.toThrow()

    expect(putDoc).not.toHaveBeenCalled()
    expect((await readDocMeta('applications')).userId).toBeNull()
    expect(await localIds()).toEqual(['l1', 'l2', 'l3'])
  })
})

describe('onSignedOut', () => {
  async function signedInWith(applications: Application[]) {
    signedIn = 'u1'
    await legacy(applications)
    await onSignedIn('u1')
  }

  it('empties the six cached kinds and their metadata, and keeps the AI key and telemetry', async () => {
    await signedInWith([app('x')])
    await saveProfile(setPersonalField(createEmptyProfile(), 'firstName', 'Siti'))
    await fakeBrowser.storage.local.set({ aiKey: 'sk-rahasia', telemetry: { enabled: true }, feed: [{ id: 'j1' }] })
    await checkFirstSync()

    await onSignedOut()
    signedIn = null

    expect(await localIds()).toEqual([])
    expect((await loadApplicationData()).cvs).toEqual([])
    expect((await loadApplicationData()).letters).toEqual([])
    expect((await loadProfile()).personal.firstName).toBe('')
    expect(await loadFeed()).toEqual([])
    expect(await loadSettings()).toEqual(normalizeSettings(createDefaultSettings()))
    for (const kind of KINDS) expect((await readDocMeta(kind)).userId).toBeNull()
    const kept = await fakeBrowser.storage.local.get(['aiKey', 'telemetry'])
    expect(kept).toEqual({ aiKey: 'sk-rahasia', telemetry: { enabled: true } })
  })

  it('sends an edit still waiting for its debounce before it empties the cache', async () => {
    await signedInWith([app('x')])
    await saveApplications([app('x'), app('y')])

    await onSignedOut()

    expect(serverIds('u1', 'applications')).toEqual(['x', 'y'])
    expect(await localIds()).toEqual([])
  })

  it('keeps an edit the server did not get on this device, still marked as this account, and sends nothing after', async () => {
    await signedInWith([app('x')])
    vi.useFakeTimers()
    vi.mocked(putDoc).mockResolvedValue({ ok: false, reason: 'network' })
    await saveApplications([app('x'), app('y')])

    await onSignedOut()
    signedIn = null
    vi.mocked(putDoc).mockClear()
    await saveApplications([app('x'), app('y'), app('z')])
    await vi.advanceTimersByTimeAsync(1600)

    expect(await localIds()).toEqual(['x', 'y', 'z'])
    expect((await readDocMeta('applications')).userId).toBe('u1')
    expect(putDoc).not.toHaveBeenCalled()
  })

  it('keeps data this device never gave to an account (a first-sync choice still open), held for that account', async () => {
    rowsOf('u1').set('applications', { data: listRow([app('s1')]), version: 1 })
    await signedInWith([app('l1')])

    await onSignedOut()

    expect(await localIds()).toEqual(['l1'])
    expect((await readDocMeta('applications')).heldFor).toBe('u1')
  })

  it('records the signed-out account on all six kinds', async () => {
    await signedInWith([app('x')])

    await onSignedOut()

    for (const kind of KINDS) expect((await readDocMeta(kind)).heldFor).toBe('u1')
  })

  it('empties nothing in builds without sync', async () => {
    flags.docsSync = false
    signedIn = 'u1'
    await legacy([app('x')])

    await onSignedOut()

    expect(await localIds()).toEqual(['x'])
  })
})

describe('onAccountDeleted', () => {
  it('keeps the data on this device and unties it from the deleted account, so a new sign-in offers to upload it', async () => {
    signedIn = 'u1'
    await legacy([app('x')])
    await onSignedIn('u1')

    await onAccountDeleted()
    signedIn = 'u2'
    await onSignedIn('u2')

    expect(await localIds()).toEqual(['x'])
    expect(serverIds('u2', 'applications')).toEqual(['x'])
  })
})

describe('onAccountDeleted on the web', () => {
  it('empties all six kinds with no owner and no tombstones, sends nothing, and the next account gets none of it', async () => {
    caps.extension = false
    signedIn = 'u1'
    await legacy([app('x')])
    await saveProfile(setPersonalField(createEmptyProfile(), 'firstName', 'Ani'))
    await onSignedIn('u1')
    await vi.waitFor(async () => expect(serverIds('u1', 'applications')).toEqual(['x']))
    vi.mocked(putDoc).mockClear()

    await onAccountDeleted()

    await expectAllSixEmpty()
    for (const kind of KINDS) expect(await readDocMeta(kind)).toEqual({ userId: null, version: 0, dirty: [], stamps: {}, tombstones: {} })
    signedIn = 'u2'
    await onSignedIn('u2')
    expect(sent()).not.toContain('Ani')
    expect(sent()).not.toContain('"x"')
    expect(serverIds('u2', 'applications')).toBeUndefined()
  })
})

describe('the data of the account that signed out never reaches the next one', () => {
  it('A signs out with an edit the server did not get; B signs in: all six kinds are empty and nothing is sent for B', async () => {
    signedIn = 'A'
    await saveProfile(setPersonalField(createEmptyProfile(), 'firstName', 'Ani'))
    await legacy([app('a1')])
    await onSignedIn('A')
    vi.mocked(putDoc).mockResolvedValue({ ok: false, reason: 'network' })
    await saveApplications([app('a1'), app('a2')])
    await onSignedOut()
    signedIn = null
    serve()

    await signInAs('B')

    await expectAllSixEmpty()
    expect(putsFor('B')).toEqual([])
    expect(rowsOf('B').size).toBe(0)
  })

  it('the same, for a kind never bound because its first-sync choice was still open', async () => {
    rowsOf('A').set('applications', { data: listRow([app('s1')]), version: 1 })
    await legacy([app('l1')])
    expect((await signInAs('A')).conflicts).toHaveLength(1)
    await saveApplications([app('l1'), app('l2')])
    await onSignedOut()
    signedIn = null

    await signInAs('B')

    await expectAllSixEmpty()
    expect(putsFor('B')).toEqual([])
  })

  it('a feed written after the sign-out (a run that was still going) is not given to B either', async () => {
    await legacy([app('a1')])
    await signInAs('A')
    await onSignedOut()
    signedIn = null
    await fakeBrowser.storage.local.set({ feed: [{ id: 'late-job' }] })

    await signInAs('B')

    expect(await loadFeed()).toEqual([])
    expect(putsFor('B')).toEqual([])
  })

  it('A signs out, then A signs back in: the unsent edit is kept and sent', async () => {
    await legacy([app('x')])
    await signInAs('A')
    vi.mocked(putDoc).mockResolvedValue({ ok: false, reason: 'network' })
    await saveApplications([app('x'), app('y')])
    await onSignedOut()
    signedIn = null
    serve()

    await signInAs('A')

    expect(await localIds()).toEqual(['x', 'y'])
    expect(serverIds('A', 'applications')).toEqual(['x', 'y'])
  })

  it('data from before this version with the old session still stored belongs to that session\'s account, not to B', async () => {
    await legacy([app('old')])
    signedIn = 'A' // the session the old encrypted sync left behind

    await signInAs('B')

    expect(await localIds()).toEqual([])
    expect(putsFor('B')).toEqual([])
  })

  it('data that never belonged to an account (no owner, no old session) is still offered to whoever signs in first', async () => {
    await legacy([app('mine')])

    await signInAs('B')

    expect(serverIds('B', 'applications')).toEqual(['mine'])
  })
})
