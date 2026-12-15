import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import { createDefaultSettings, normalizeSettings } from '../core/feed/settings'
import type { Job } from '../core/feed/types'

const flags = vi.hoisted(() => ({ docsSync: true }))
vi.mock('../core/build', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/build')>()),
  get DOCS_SYNC() {
    return flags.docsSync
  },
}))
// No account bound here: nothing is sent; only what the cache keeps matters.
vi.mock('./session', () => ({ currentSession: vi.fn(async () => null), storedUserId: vi.fn(async () => null) }))

import { clearFeedData, loadAiKey, loadFeed, loadSettings, saveAiKey, saveFeed, saveSettings } from './feed-storage'

const settings = () => ({ ...normalizeSettings(createDefaultSettings()), fetchTime: '06:30' })
const jobs = [{ id: 'j1', title: 'Frontend' }] as unknown as Job[]

beforeEach(() => {
  fakeBrowser.reset()
  flags.docsSync = true
})

describe('clearFeedData (Hapus semua)', () => {
  it('with an account: clears the jobs but keeps the synced Pengaturan lowongan, which the web cannot set again', async () => {
    await saveSettings(settings())
    await saveFeed(jobs)
    await saveAiKey('sk-test')

    await clearFeedData()

    expect(await loadFeed()).toEqual([])
    expect(await loadAiKey()).toBe('')
    expect((await loadSettings()).fetchTime).toBe('06:30')
  })

  it('without an account (own key, shared build): clears the settings too, as before', async () => {
    flags.docsSync = false
    await saveSettings(settings())
    await saveFeed(jobs)

    await clearFeedData()

    expect(await loadFeed()).toEqual([])
    expect(await loadSettings()).toEqual(normalizeSettings(createDefaultSettings()))
  })
})
