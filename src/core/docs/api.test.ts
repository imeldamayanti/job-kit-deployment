import { describe, expect, it, vi } from 'vitest'
import type { Session } from '../sync/api'
import { listDocs, putDoc } from './api'

const CFG = { url: 'https://abc.supabase.co/', key: 'sb_publishable_x' }
const SESSION: Session = { accessToken: 'at', refreshToken: 'rt', expiresAt: 2_000_000_000, userId: 'u1', email: 'a@b.co' }
const reply = (body: unknown, status = 200) => vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body })
const asFetch = (fn: ReturnType<typeof vi.fn>) => fn as unknown as typeof fetch
const call = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body?: string }]

describe('listDocs', () => {
  it('reads the caller rows with the key and the bearer token', async () => {
    const f = reply([{ kind: 'profile', data: { x: 1 }, version: 3 }])
    const result = await listDocs(CFG, SESSION, asFetch(f))
    expect(result).toEqual({ ok: true, rows: [{ kind: 'profile', data: { x: 1 }, version: 3 }] })
    const [url, init] = call(f)
    expect(url).toBe('https://abc.supabase.co/rest/v1/user_docs?select=kind,data,version')
    expect(init.method).toBe('GET')
    expect(init.headers.apikey).toBe(CFG.key)
    expect(init.headers.Authorization).toBe('Bearer at')
  })

  it('maps 401 to signed-out and a thrown fetch to network', async () => {
    expect(await listDocs(CFG, SESSION, asFetch(reply({}, 401)))).toEqual({ ok: false, reason: 'signed-out' })
    expect(await listDocs(CFG, SESSION, asFetch(vi.fn().mockRejectedValue(new Error('offline'))))).toEqual({ ok: false, reason: 'network' })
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
