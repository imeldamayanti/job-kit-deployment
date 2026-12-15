import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { Application } from '../core/applications/types'
import { docNoticeText, type DocNotice } from '../core/docs/notice'
import type { DocKind, ListDoc } from '../core/docs/types'
import type { Job } from '../core/feed/types'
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

import { listDocs, putDoc } from '../core/docs/api'
import { createDocStore, refreshDocs, refreshDocsOnVisible, setDocMeta, watchDocNotices, whenPushed, type DocStore } from './docs'
import { loadFeed, saveFeed } from './feed-storage'
import { currentSession, storedUserId } from './session'

const session: Session = { accessToken: 'at', refreshToken: 'rt', expiresAt: 9_999_999_999, userId: 'u1', email: 'a@b.co' }

// put_user_doc in memory: the version check, the conflict answer with the server copy, and the size limit.
type Row = { data: unknown; version: number }
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
let rows = new Map<DocKind, Row>()
let maxBytes = Number.POSITIVE_INFINITY

function serve() {
  // Like the real one: only the kinds asked for, and only when the server holds a newer version.
  vi.mocked(listDocs).mockImplementation(async (_config, _session, since) => ({
    ok: true,
    rows: [...rows].filter(([kind, row]) => since[kind] !== undefined && row.version > since[kind]!).map(([kind, row]) => ({ kind, data: clone(row.data), version: row.version })),
  }))
  vi.mocked(putDoc).mockImplementation(async (_config, _session, kind, data, expected) => {
    if (JSON.stringify(data).length > maxBytes) return { ok: false, reason: 'too-large' }
    const row = rows.get(kind)
    const current = row?.version ?? 0
    if (current !== expected) return { ok: false, reason: 'conflict', version: current, data: row ? clone(row.data) : null }
    rows.set(kind, { data: clone(data), version: current + 1 })
    return { ok: true, version: current + 1 }
  })
}

const app = (id: string, notes = ''): Application => ({
  id,
  jobId: null,
  job: { title: 'Frontend', company: 'PT Contoh', url: '', source: 'manual', description: '', capturedAt: '2026-12-01T00:00:00.000Z' },
  status: 'draft',
  cvId: null,
  letterId: null,
  followUpAt: null,
  notes,
  events: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
})

const serverList = (kind: DocKind) => rows.get(kind)?.data as ListDoc<{ id: string }> | undefined
const ids = (kind: DocKind) => serverList(kind)?.items.map((item) => item.id)

// One "device": its own cache and metadata keys, the same server and the same account.
async function device(prefix: string) {
  const store = createDocStore({ keyPrefix: prefix })
  const applications = store.defineListDoc<Application>('applications', 'local:applications')
  const notices: DocNotice[] = []
  store.watchDocNotices((labels) => notices.push(labels))
  await store.setDocMeta('applications', { userId: 'u1' })
  return { store, applications, notices }
}

// setValue returns once the cache is written; this lets the 1.5 s debounce pass and waits for the pushes it started.
async function pass(...stores: Pick<DocStore, 'whenPushed'>[]): Promise<void> {
  await vi.advanceTimersByTimeAsync(1500)
  await Promise.all(stores.map((store) => store.whenPushed()))
}
const conflict = (...labels: string[]): DocNotice => ({ type: 'conflict', labels })

beforeEach(() => {
  fakeBrowser.reset()
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-14T09:00:00.000Z'))
  flags.docsSync = true
  rows = new Map()
  maxBytes = Number.POSITIVE_INFINITY
  vi.mocked(listDocs).mockReset()
  vi.mocked(putDoc).mockReset()
  serve()
  vi.mocked(currentSession).mockReset()
  vi.mocked(currentSession).mockResolvedValue(session)
  vi.mocked(storedUserId).mockReset()
  vi.mocked(storedUserId).mockResolvedValue('u1')
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('setValue', () => {
  it('writes the cache at once and the server 1.5 s later', async () => {
    const { store, applications } = await device('a.')
    const seen: string[][] = []
    applications.watch((list) => seen.push(list.map((item) => item.id)))

    await applications.setValue([app('x')])
    expect(await applications.getValue()).toEqual([app('x')])
    expect(seen).toEqual([['x']])
    await vi.advanceTimersByTimeAsync(1400)
    expect(putDoc).not.toHaveBeenCalled()

    await pass(store)
    expect(rows.get('applications')?.version).toBe(1)
    expect(ids('applications')).toEqual(['x'])
    expect(putDoc).toHaveBeenCalledTimes(1)
  })

  it('returns before the server answers, even when it never does', async () => {
    const { applications } = await device('a.')
    vi.mocked(putDoc).mockImplementation(() => new Promise(() => {}))

    await applications.setValue([app('x')])
    await vi.advanceTimersByTimeAsync(1500)
    expect(putDoc).toHaveBeenCalledTimes(1)
    await applications.setValue([app('x'), app('y')])

    expect((await applications.getValue()).map((item) => item.id)).toEqual(['x', 'y'])
  })

  it('sends a later edit once a request that hung has timed out', async () => {
    const { store, applications } = await device('a.')
    // The first request ends only when request() gives up after 15 s, as a network failure.
    vi.mocked(putDoc).mockImplementationOnce(() => new Promise((resolve) => setTimeout(() => resolve({ ok: false, reason: 'network' }), 15_000)))

    await applications.setValue([app('x')])
    await vi.advanceTimersByTimeAsync(1500)
    await applications.setValue([app('x'), app('y')])
    await vi.advanceTimersByTimeAsync(15_000)
    await store.whenPushed()

    expect(ids('applications')).toEqual(['x', 'y'])
  })

  it('sends rapid edits as one write', async () => {
    const { store, applications } = await device('a.')

    await applications.setValue([app('x')])
    await vi.advanceTimersByTimeAsync(500)
    await applications.setValue([app('x'), app('y')])
    await pass(store)

    expect(putDoc).toHaveBeenCalledTimes(1)
    expect(ids('applications')).toEqual(['x', 'y'])
  })

  it("keeps both devices' new applications written from the same version, with no notice", async () => {
    const a = await device('a.')
    const b = await device('b.')

    await Promise.all([a.applications.setValue([app('from-a')]), b.applications.setValue([app('from-b')])])
    await pass(a.store, b.store)
    await a.store.refreshDocs()

    expect(ids('applications')?.sort()).toEqual(['from-a', 'from-b'])
    expect((await a.applications.getValue()).map((item) => item.id).sort()).toEqual(['from-a', 'from-b'])
    expect((await b.applications.getValue()).map((item) => item.id).sort()).toEqual(['from-a', 'from-b'])
    expect(a.notices).toEqual([])
    expect(b.notices).toEqual([])
  })

  it('keeps the later edit of the same application and tells the device whose edit lost', async () => {
    const a = await device('a.')
    const b = await device('b.')
    await a.applications.setValue([app('x')])
    await pass(a.store)
    await b.store.refreshDocs()

    vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'))
    await a.applications.setValue([app('x', 'catatan A')])
    vi.setSystemTime(new Date('2026-12-14T10:05:00.000Z'))
    await b.applications.setValue([app('x', 'catatan B')])
    await b.store.refreshDocs()
    await pass(a.store, b.store)

    expect((serverList('applications')?.items[0] as Application).notes).toBe('catatan B')
    expect((await a.applications.getValue())[0]?.notes).toBe('catatan B')
    expect(a.notices).toEqual([conflict('Lamaran')])
    expect(docNoticeText(conflict('Lamaran'))).toBe('Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: Lamaran.')
    expect(b.notices).toEqual([])
  })

  it('gives no notice when the losing edit is the same as the winning one', async () => {
    const a = await device('a.')
    const b = await device('b.')
    await a.applications.setValue([app('x')])
    await pass(a.store)
    await b.store.refreshDocs()

    vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'))
    await a.applications.setValue([app('x', 'sama')])
    vi.setSystemTime(new Date('2026-12-14T10:05:00.000Z'))
    await b.applications.setValue([app('x', 'sama')])
    await b.store.refreshDocs()
    await pass(a.store, b.store)

    expect(a.notices).toEqual([])
  })

  it('keeps the change in the cache while signed out and sends it once the session is back', async () => {
    const { store, applications } = await device('a.')
    vi.mocked(currentSession).mockResolvedValue(null)
    vi.mocked(storedUserId).mockResolvedValue(null)

    await applications.setValue([app('x')])
    await pass(store)
    expect(await applications.getValue()).toEqual([app('x')])
    expect(putDoc).not.toHaveBeenCalled()

    vi.mocked(currentSession).mockResolvedValue(session)
    vi.mocked(storedUserId).mockResolvedValue('u1')
    await store.refreshDocs()

    expect(ids('applications')).toEqual(['x'])
  })

  it('stays dirty after a conflict answer without a version and sends again on the next refresh', async () => {
    const { store, applications } = await device('a.')
    vi.mocked(putDoc).mockResolvedValueOnce({ ok: false, reason: 'conflict' })

    await applications.setValue([app('x')])
    await pass(store)
    expect(rows.size).toBe(0)

    await store.refreshDocs()
    expect(ids('applications')).toEqual(['x'])
  })

  it('stops after three retries when every write conflicts', async () => {
    const { store, applications } = await device('a.')
    vi.mocked(putDoc).mockImplementation(async () => ({ ok: false, reason: 'conflict', version: 7, data: null }))

    await applications.setValue([app('x')])
    await pass(store)

    expect(putDoc).toHaveBeenCalledTimes(4)
  })

  it('stays in the cache only when the metadata belongs to nobody or to another account', async () => {
    const { store, applications } = await device('a.')
    await store.setDocMeta('applications', { userId: 'someone-else' })

    await applications.setValue([app('x')])
    await pass(store)
    await store.refreshDocs()

    expect(await applications.getValue()).toEqual([app('x')])
    expect(listDocs).not.toHaveBeenCalled()
    expect(putDoc).not.toHaveBeenCalled()
  })

  it('sends and reads nothing while the session belongs to another account than the cache, and stays dirty', async () => {
    const { store, applications } = await device('a.')
    vi.mocked(currentSession).mockResolvedValue({ ...session, userId: 'u2' })

    await applications.setValue([app('x')])
    await pass(store)
    await store.refreshDocs()

    expect(putDoc).not.toHaveBeenCalled()
    expect(listDocs).not.toHaveBeenCalled()
    expect((await store.readDocMeta('applications')).dirty).toEqual(['x'])

    vi.mocked(currentSession).mockResolvedValue(session)
    await store.refreshDocs()
    expect(ids('applications')).toEqual(['x'])
  })

  it('drops tombstones older than 90 days on the next write', async () => {
    const { store, applications } = await device('a.')
    await applications.setValue([app('x'), app('y')])
    await applications.setValue([app('y')])
    expect(Object.keys((await store.readDocMeta('applications')).tombstones)).toEqual(['x'])

    vi.setSystemTime(new Date('2027-04-01T00:00:00.000Z'))
    await applications.setValue([app('y', 'baru')])

    const meta = await store.readDocMeta('applications')
    expect(meta.tombstones).toEqual({})
    expect(meta.dirty).not.toContain('x')
  })
})

describe('refreshDocs', () => {
  it('asks the server only for the data of kinds newer than the cache', async () => {
    const a = await device('a.')
    const b = await device('b.')
    await a.applications.setValue([app('x')])
    await pass(a.store)

    await b.store.refreshDocs()
    expect(vi.mocked(listDocs).mock.calls.at(-1)?.[2]).toEqual({ applications: 0 })
    expect(await b.applications.getValue()).toEqual([app('x')])

    // Nothing changed since: the version the cache holds is sent, so the server sends no data back.
    await a.store.refreshDocs()
    await b.store.refreshDocs()
    expect(vi.mocked(listDocs).mock.calls.slice(-2).map((call) => call[2])).toEqual([{ applications: 1 }, { applications: 1 }])
  })
})

describe('removeValue', () => {
  it('empties the list on the server, and another device does not bring the old item back', async () => {
    const a = await device('a.')
    const b = await device('b.')
    await a.applications.setValue([app('x')])
    await pass(a.store)
    await b.store.refreshDocs()
    expect(await b.applications.getValue()).toEqual([app('x')])

    vi.setSystemTime(new Date('2026-12-14T10:00:00.000Z'))
    await a.applications.removeValue()
    await pass(a.store)
    expect(serverList('applications')?.items).toEqual([])
    expect(Object.keys(serverList('applications')?.tombstones ?? {})).toEqual(['x'])

    await b.store.refreshDocs()
    expect(await b.applications.getValue()).toEqual([])
    await b.applications.setValue([app('y')])
    await pass(b.store)
    expect(ids('applications')).toEqual(['y'])
  })
})

describe('profile and value documents', () => {
  it('keeps edits to different profile sections from two devices', async () => {
    const storeA = createDocStore({ keyPrefix: 'a.' })
    const storeB = createDocStore({ keyPrefix: 'b.' })
    const profileA = storeA.defineProfileDoc('local:profile', createEmptyProfile)
    const profileB = storeB.defineProfileDoc('local:profile', createEmptyProfile)
    await storeA.setDocMeta('profile', { userId: 'u1' })
    await storeB.setDocMeta('profile', { userId: 'u1' })

    const withName = setPersonalField(createEmptyProfile(), 'firstName', 'Imelda')
    const withEducation = { ...createEmptyProfile(), education: [...createEmptyProfile().education, { id: 'e1' } as never] }
    await Promise.all([profileA.setValue(withName), profileB.setValue(withEducation)])
    await pass(storeA, storeB)
    await storeA.refreshDocs()

    const merged = await profileA.getValue()
    expect(merged.personal.firstName).toBe('Imelda')
    expect(merged.education).toEqual([{ id: 'e1' }])
  })

  it('syncs a single value with one stamp', async () => {
    const storeA = createDocStore({ keyPrefix: 'a.' })
    const storeB = createDocStore({ keyPrefix: 'b.' })
    const valueA = storeA.defineValueDoc('feedSettings', 'local:feedSettings', { n: 0 })
    const valueB = storeB.defineValueDoc('feedSettings', 'local:feedSettings', { n: 0 })
    await storeA.setDocMeta('feedSettings', { userId: 'u1' })
    await storeB.setDocMeta('feedSettings', { userId: 'u1' })

    await valueA.setValue({ n: 1 })
    await pass(storeA)
    await storeB.refreshDocs()

    expect(await valueB.getValue()).toEqual({ n: 1 })
  })
})

describe('storage modules', () => {
  it('keeps a feed the server refuses as too large on this device, says so once, and does not send it again unchanged', async () => {
    await setDocMeta('feed', { userId: 'u1' })
    const notices: DocNotice[] = []
    const stop = watchDocNotices((notice) => notices.push(notice))
    maxBytes = 50
    const jobs = [{ id: 'j1', title: 'A long enough title to pass the limit' }] as unknown as Job[]

    await saveFeed(jobs)
    await pass({ whenPushed })
    stop()

    expect(notices).toEqual([{ type: 'too-large', label: 'Lowongan' }])
    expect(notices.map(docNoticeText)).toEqual(['Lowongan terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.'])
    expect(rows.size).toBe(0)
    expect(await loadFeed()).toEqual(jobs)
    expect(putDoc).toHaveBeenCalledTimes(1)

    await refreshDocs()
    expect(putDoc).toHaveBeenCalledTimes(1)
  })

  it('makes no request and writes no metadata when DOCS_SYNC is off', async () => {
    flags.docsSync = false
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const store = createDocStore({ keyPrefix: 'a.' })
    const applications = store.defineListDoc<Application>('applications', 'local:applications')

    await applications.setValue([app('x')])
    await applications.setValue([])
    await pass(store)
    await store.refreshDocs()

    expect(await applications.getValue()).toEqual([])
    expect(Object.keys(await fakeBrowser.storage.local.get(null)).filter((key) => key.includes('docMeta') || key.includes('docNotices'))).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(listDocs).not.toHaveBeenCalled()
    expect(putDoc).not.toHaveBeenCalled()
    expect(currentSession).not.toHaveBeenCalled()
  })
})

describe('notices raised where no page listens (the background, the side panel)', () => {
  it('are kept in local:docNotices and reach a page that opens later, or one already open in another context', async () => {
    // The background: nobody listens there.
    const background = createDocStore({ keyPrefix: 'n.' })
    const backgroundFeed = background.defineListDoc<{ id: string }>('feed', 'local:feed')
    await background.setDocMeta('feed', { userId: 'u1' })
    // An options page already open: same storage, another JS context.
    const open = createDocStore({ keyPrefix: 'n.' })
    open.defineListDoc<{ id: string }>('feed', 'local:feed')
    const seenOpen: DocNotice[] = []
    open.watchDocNotices((notice) => seenOpen.push(notice))
    maxBytes = 10

    await backgroundFeed.setValue([{ id: 'a-long-enough-id' }])
    await pass(background)
    await vi.advanceTimersByTimeAsync(0)

    expect(seenOpen).toEqual([{ type: 'too-large', label: 'Lowongan' }])
    const stored = (await fakeBrowser.storage.local.get('n.docNotices'))['n.docNotices'] as { id: string; notice: DocNotice }[]
    expect(stored.map((entry) => entry.notice)).toEqual([{ type: 'too-large', label: 'Lowongan' }])

    // A page opened later gets what is still pending, once.
    const later = createDocStore({ keyPrefix: 'n.' })
    const seenLater: { notice: DocNotice; id: string }[] = []
    later.watchDocNotices((notice, id) => seenLater.push({ notice, id }))
    await vi.advanceTimersByTimeAsync(0)
    expect(seenLater.map((entry) => entry.notice)).toEqual([{ type: 'too-large', label: 'Lowongan' }])

    // Shown: cleared, so the next page does not show it again.
    await later.clearDocNotices(seenLater.map((entry) => entry.id))
    const next: DocNotice[] = []
    createDocStore({ keyPrefix: 'n.' }).watchDocNotices((notice) => next.push(notice))
    await vi.advanceTimersByTimeAsync(0)
    expect(next).toEqual([])
    expect(seenOpen).toHaveLength(1)
  })

  it('keeps the 10 most recent, and the same notice still waiting only once', async () => {
    const store = createDocStore({ keyPrefix: 'm.' })
    for (let index = 1; index <= 12; index++) await store.raiseDocNotice(conflict(`L${index}`))
    await store.raiseDocNotice(conflict('L12'))
    const seen: DocNotice[] = []
    store.watchDocNotices((notice) => seen.push(notice))
    await vi.advanceTimersByTimeAsync(0)
    expect(seen).toEqual(Array.from({ length: 10 }, (_, index) => conflict(`L${index + 3}`)))
  })
})

describe('refreshDocsOnVisible', () => {
  it('refreshes when the page becomes visible, until stopped', async () => {
    await setDocMeta('feed', { userId: 'u1' })
    const stop = refreshDocsOnVisible()
    await vi.advanceTimersByTimeAsync(0)
    const before = vi.mocked(listDocs).mock.calls.length

    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.mocked(listDocs).mock.calls.length).toBe(before + 1)

    stop()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.mocked(listDocs).mock.calls.length).toBe(before + 1)
  })
})

describe('refreshDocsOnVisible sends what is waiting when the page goes away', () => {
  const fake = () => ({ refreshDocs: vi.fn(async () => {}), pushNow: vi.fn(async () => {}) }) as unknown as Pick<DocStore, 'refreshDocs' | 'pushNow'> & { pushNow: ReturnType<typeof vi.fn> }
  const hidden = (value: boolean) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (value ? 'hidden' : 'visible') })

  it('pushes at once when the tab is hidden, on pagehide, and when the network is back', async () => {
    const store = fake()
    const stop = refreshDocsOnVisible(store)
    hidden(true)
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('pagehide'))
    window.dispatchEvent(new Event('online'))
    hidden(false)
    expect(store.pushNow).toHaveBeenCalledTimes(3)
    stop()
    window.dispatchEvent(new Event('online'))
    expect(store.pushNow).toHaveBeenCalledTimes(3)
  })
})

describe('the cache changes hands while a request is out (sign-out, another account)', () => {
  it('drops a conflict answer for the old account instead of merging its copy into the emptied cache', async () => {
    const { store, applications } = await device('a.')
    rows.set('applications', { data: { items: [app('server-only')], stamps: { 'server-only': '2026-12-14T08:00:00.000Z' }, tombstones: {} }, version: 3 })
    let answer: (value: Awaited<ReturnType<typeof putDoc>>) => void = () => {}
    vi.mocked(putDoc).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))

    await applications.setValue([app('x')])
    await vi.advanceTimersByTimeAsync(1500)
    await store.resetDoc('applications', null)
    answer({ ok: false, reason: 'conflict', version: 3, data: clone(rows.get('applications')!.data) })
    await store.whenPushed()

    expect(await applications.getValue()).toEqual([])
    expect((await store.readDocMeta('applications')).userId).toBeNull()
    expect(putDoc).toHaveBeenCalledTimes(1)
  })

  it('drops an ok answer for the old account, so the new owner does not inherit its version', async () => {
    const { store, applications } = await device('a.')
    let answer: (value: Awaited<ReturnType<typeof putDoc>>) => void = () => {}
    vi.mocked(putDoc).mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))

    await applications.setValue([app('x')])
    await vi.advanceTimersByTimeAsync(1500)
    await store.resetDoc('applications', 'u2')
    answer({ ok: true, version: 9 })
    await store.whenPushed()

    expect(await store.readDocMeta('applications')).toEqual({ userId: 'u2', version: 0, dirty: [], stamps: {}, tombstones: {} })
  })
})
