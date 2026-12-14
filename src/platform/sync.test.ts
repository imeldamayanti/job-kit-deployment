import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { createEmptyProfile, setPersonalField } from '../core/profile/profile'

vi.mock('../core/sync/config', () => ({ SUPABASE_CONFIG: { url: 'https://abc.supabase.co', key: 'sb_publishable_test' } }))
vi.mock('./docs-session', () => ({
  forgetOtherAccount: vi.fn(async () => false),
  onSignedIn: vi.fn(async () => ({ conflicts: [] })),
  onSignedOut: vi.fn(async () => undefined),
  onAccountDeleted: vi.fn(async () => undefined),
}))
vi.mock('./telemetry', () => ({ noteEvent: vi.fn(async () => undefined) }))

import * as sync from './sync'
import { deleteMyAccount, finishLogin, loadAccount, signOutDevice } from './sync'
import { forgetOtherAccount, onAccountDeleted, onSignedIn, onSignedOut } from './docs-session'
import { sessionItem } from './session'
import { noteEvent } from './telemetry'
import { loadProfile, saveProfile } from './storage'
import { storage } from 'wxt/utils/storage'

let deleted = false
let signedOutOnServer = false

// A tiny Supabase: the auth verify and logout calls, and the delete_account function.
function fakeServer(): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input)
    const reply = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body }) as Response
    if (url.endsWith('/auth/v1/verify')) return reply({ access_token: 'at', refresh_token: 'rt', expires_in: 3600, user: { id: 'u1', email: 'a@b.co' } })
    if (url.includes('/auth/v1/logout')) { signedOutOnServer = true; return reply(null, 204) }
    if (url.endsWith('/rpc/delete_account')) { deleted = true; return reply(null, 204) }
    return reply({}, 404)
  }) as typeof fetch
}

// The old encrypted sync's own keys.
const LEGACY = { syncState: { profile: { hash: 'x' } }, syncLastAt: '2026-10-18T10:00:00.000Z' }

beforeEach(() => {
  fakeBrowser.reset()
  deleted = false
  signedOutOnServer = false
  vi.stubGlobal('fetch', fakeServer())
  vi.mocked(forgetOtherAccount).mockClear()
  vi.mocked(onSignedIn).mockClear()
  vi.mocked(onSignedOut).mockClear()
  vi.mocked(onAccountDeleted).mockClear()
})

describe('the encrypted sync is retired', () => {
  it('has no password unlock, lock or manual sync any more', () => {
    expect('unlock' in sync).toBe(false)
    expect('lock' in sync).toBe(false)
    expect('syncNow' in sync).toBe(false)
  })

  it('the account is the email alone', async () => {
    expect(await loadAccount()).toEqual({ configured: true, email: null })
    await finishLogin('a@b.co', '123456')
    expect(await loadAccount()).toEqual({ configured: true, email: 'a@b.co' })
  })
})

describe('finishLogin', () => {
  it('empties the cache of another account before the session is stored, then starts the first sync', async () => {
    let sessionWhenForgotten: unknown = 'not called'
    vi.mocked(forgetOtherAccount).mockImplementationOnce(async () => {
      sessionWhenForgotten = await sessionItem.getValue()
      return false
    })

    expect(await finishLogin('a@b.co', '123456')).toEqual({ ok: true })

    expect(forgetOtherAccount).toHaveBeenCalledWith('u1')
    expect(sessionWhenForgotten).toBeNull()
    expect(onSignedIn).toHaveBeenCalledWith('u1')
    expect((await sessionItem.getValue())?.userId).toBe('u1')
  })

  it('does not wait for the server copy: a slow Supabase does not hold the sign-in', async () => {
    vi.mocked(onSignedIn).mockImplementationOnce(() => new Promise(() => {}))
    expect(await finishLogin('a@b.co', '123456')).toEqual({ ok: true })
  })

  it('does nothing to the data when the code is wrong', async () => {
    vi.stubGlobal('fetch', (async () => ({ ok: false, status: 403, json: async () => ({}) })) as unknown as typeof fetch)
    expect((await finishLogin('a@b.co', '000000')).ok).toBe(false)
    expect(forgetOtherAccount).not.toHaveBeenCalled()
    expect(onSignedIn).not.toHaveBeenCalled()
  })
})

describe('signOutDevice', () => {
  it('lets the documents send and empty themselves while the session still exists, then forgets the session and the old sync keys', async () => {
    await finishLogin('a@b.co', '123456')
    await fakeBrowser.storage.local.set(LEGACY)
    await fakeBrowser.storage.session.set({ syncKey: 'k' })
    await storage.setItem('local:accountStatus', { userId: 'u1', status: { credits: 3 } })
    let sessionDuring: unknown = null
    vi.mocked(onSignedOut).mockImplementationOnce(async () => {
      sessionDuring = await sessionItem.getValue()
    })

    await signOutDevice()

    expect(onSignedOut).toHaveBeenCalledTimes(1)
    expect(sessionDuring).not.toBeNull()
    expect(signedOutOnServer).toBe(true)
    expect((await loadAccount()).email).toBeNull()
    expect(await storage.getItem('local:accountStatus')).toBeNull()
    expect(await fakeBrowser.storage.local.get(['syncState', 'syncLastAt'])).toEqual({})
    expect(await fakeBrowser.storage.session.get('syncKey')).toEqual({})
  })
  it('still signs out when emptying the documents fails, and records the error', async () => {
    await finishLogin('a@b.co', '123456')
    vi.mocked(noteEvent).mockClear()
    vi.mocked(onSignedOut).mockRejectedValueOnce(new Error('QuotaExceededError'))

    await expect(signOutDevice()).resolves.toBeUndefined()

    expect(signedOutOnServer).toBe(true)
    expect((await loadAccount()).email).toBeNull()
    expect(noteEvent).toHaveBeenCalledWith('error')
  })
})

describe('deleteMyAccount', () => {
  it('empties the server, keeps what is on this device, and unties it from the account', async () => {
    await saveProfile(setPersonalField(createEmptyProfile(), 'firstName', 'Siti'))
    await finishLogin('a@b.co', '123456')
    await storage.setItem('local:accountStatus', { userId: 'u1', status: { credits: 3 } })

    expect(await deleteMyAccount()).toEqual({ ok: true })

    expect(deleted).toBe(true)
    expect(onAccountDeleted).toHaveBeenCalledTimes(1)
    expect(onSignedOut).not.toHaveBeenCalled()
    expect(await storage.getItem('local:accountStatus')).toBeNull()
    expect((await loadAccount()).email).toBeNull()
    expect((await loadProfile()).personal.firstName).toBe('Siti')
  })

  it('does not claim the account is gone when the server refuses', async () => {
    await finishLogin('a@b.co', '123456')
    vi.stubGlobal('fetch', (async () => ({ ok: false, status: 500, json: async () => ({}) })) as unknown as typeof fetch)
    expect(await deleteMyAccount()).toEqual({ ok: false, reason: 'server' })
    expect((await loadAccount()).email).toBe('a@b.co')
    expect(onAccountDeleted).not.toHaveBeenCalled()
  })
})
