import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '../sync/api'
import { listDocs, putDoc } from './api'

const CFG = { url: 'https://abc.supabase.co/', key: 'sb_publishable_x' }
const SESSION: Session = { accessToken: 'at', refreshToken: 'rt', expiresAt: 2_000_000_000, userId: 'u1', email: 'a@b.co' }
const reply = (body: unknown, status = 200) => vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body })
const asFetch = (fn: ReturnType<typeof vi.fn>) => fn as unknown as typeof fetch
const call = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body?: string }]

// Answers by URL: the version list, then the data of the kinds asked for.
function server(versions: unknown, data: unknown = []) {
  return vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url.includes('select=kind,version') ? versions : data) }))
}

describe('listDocs', () => {
  it('reads the versions first, then the data of only the kinds newer than the cache', async () => {
    const f = server(
      [{ kind: 'profile', version: 3 }, { kind: 'feed', version: 5 }, { kind: 'applications', version: 2 }],
      [{ kind: 'profile', data: { x: 1 }, version: 3 }],
    )
    const result = await listDocs(CFG, SESSION, { profile: 2, feed: 5 }, asFetch(f))
    expect(result).toEqual({ ok: true, rows: [{ kind: 'profile', data: { x: 1 }, version: 3 }] })
    expect(f).toHaveBeenCalledTimes(2)
    const [url, init] = call(f)
    expect(url).toBe('https://abc.supabase.co/rest/v1/user_docs?select=kind,version')
    expect(init.method).toBe('GET')
    expect(init.headers.apikey).toBe(CFG.key)
    expect(init.headers.Authorization).toBe('Bearer at')
    expect(f.mock.calls[1]?.[0]).toBe('https://abc.supabase.co/rest/v1/user_docs?select=kind,data,version&kind=in.(profile)')
  })

  it('reads no data when no kind is newer, and a kind with no cached version counts from 0', async () => {
    const same = server([{ kind: 'feed', version: 5 }])
    expect(await listDocs(CFG, SESSION, { feed: 5, profile: 0 }, asFetch(same))).toEqual({ ok: true, rows: [] })
    expect(same).toHaveBeenCalledTimes(1)

    const fresh = server([{ kind: 'feed', version: 1 }, { kind: 'profile', version: 1 }], [{ kind: 'feed', data: {}, version: 1 }, { kind: 'profile', data: {}, version: 1 }])
    const result = await listDocs(CFG, SESSION, { feed: 0, profile: 0 }, asFetch(fresh))
    expect(result.ok && result.rows.map((row) => row.kind)).toEqual(['feed', 'profile'])
    expect(fresh.mock.calls[1]?.[0]).toBe('https://abc.supabase.co/rest/v1/user_docs?select=kind,data,version&kind=in.(feed,profile)')
  })

  it('maps 401 to signed-out and a thrown fetch to network', async () => {
    expect(await listDocs(CFG, SESSION, { profile: 0 }, asFetch(reply({}, 401)))).toEqual({ ok: false, reason: 'signed-out' })
    expect(await listDocs(CFG, SESSION, { profile: 0 }, asFetch(vi.fn().mockRejectedValue(new Error('offline'))))).toEqual({ ok: false, reason: 'network' })
  })

  it('treats an answer that is not a list as a server failure, not as an empty account, and drops unknown kinds', async () => {
    expect(await listDocs(CFG, SESSION, { profile: 0 }, asFetch(reply({ message: 'oops' })))).toEqual({ ok: false, reason: 'server' })
    expect(await listDocs(CFG, SESSION, { profile: 0 }, asFetch(server([{ kind: 'profile', version: 1 }], { message: 'oops' })))).toEqual({ ok: false, reason: 'server' })
    const f = server([{ kind: 'profile', version: 1 }, { kind: 'secret', version: 4 }], [{ kind: 'profile', data: {}, version: 1 }, { kind: 'secret', data: {}, version: 4 }])
    expect(await listDocs(CFG, SESSION, { profile: 0, secret: 0 } as never, asFetch(f))).toEqual({ ok: true, rows: [{ kind: 'profile', data: {}, version: 1 }] })
    expect(f.mock.calls[1]?.[0]).toBe('https://abc.supabase.co/rest/v1/user_docs?select=kind,data,version&kind=in.(profile)')
  })
})

// A fetch that answers only when its request is aborted (the timeout).
function hanging() {
  return vi.fn((_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))))
}

describe('timeouts', () => {
  afterEach(() => vi.useRealTimers())

  it('gives the version list 15 s, and the data and the write 60 s each', async () => {
    vi.useFakeTimers()
    const outcomes: string[] = []
    const list = hanging()
    void listDocs(CFG, SESSION, { profile: 0 }, asFetch(list)).then((r) => outcomes.push(`list:${r.ok ? 'ok' : r.reason}`))
    await vi.advanceTimersByTimeAsync(15_000)
    expect(outcomes).toEqual(['list:network'])

    const data = vi.fn((url: string, init: { signal: AbortSignal }) =>
      url.includes('select=kind,version') ? Promise.resolve({ ok: true, status: 200, json: async () => [{ kind: 'feed', version: 2 }] }) : hanging()(url, init))
    void listDocs(CFG, SESSION, { feed: 0 }, asFetch(data)).then((r) => outcomes.push(`data:${r.ok ? 'ok' : r.reason}`))
    void putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(hanging())).then((r) => outcomes.push(`put:${r.ok ? 'ok' : r.reason}`))
    await vi.advanceTimersByTimeAsync(59_000)
    expect(outcomes).toEqual(['list:network'])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(outcomes.sort()).toEqual(['data:network', 'list:network', 'put:network'])
  })
})

describe('putDoc', () => {
  it('posts the RPC body and returns the new version', async () => {
    const f = reply({ ok: true, version: 4 })
    const result = await putDoc(CFG, SESSION, 'applications', { items: [] }, 3, asFetch(f))
    expect(result).toEqual({ ok: true, version: 4 })
    const [url, init] = call(f)
    expect(url).toBe('https://abc.supabase.co/rest/v1/rpc/put_user_doc')
    expect(init.method).toBe('POST')
    expect(init.headers.apikey).toBe(CFG.key)
    expect(init.headers.Authorization).toBe('Bearer at')
    expect(JSON.parse(init.body!)).toEqual({ p_kind: 'applications', p_data: { items: [] }, p_expected: 3 })
  })

  it('maps a conflict answer to reason conflict with the server version and data', async () => {
    const f = reply({ ok: false, reason: 'conflict', version: 7, data: { items: [1] } })
    expect(await putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(f))).toEqual({ ok: false, reason: 'conflict', version: 7, data: { items: [1] } })
  })

  it('maps too-large, HTTP 401, network failure and an unreadable answer', async () => {
    expect(await putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(reply({ ok: false, reason: 'too-large' })))).toEqual({ ok: false, reason: 'too-large' })
    expect(await putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(reply({}, 401)))).toEqual({ ok: false, reason: 'signed-out' })
    expect(await putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(vi.fn().mockRejectedValue(new Error('x'))))).toEqual({ ok: false, reason: 'network' })
    expect(await putDoc(CFG, SESSION, 'feed', {}, 0, asFetch(reply({ hello: 1 })))).toEqual({ ok: false, reason: 'server' })
  })
})
