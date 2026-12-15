import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeBrowser } from 'wxt/testing/fake-browser'
import type { AccountStatus } from '../../core/account/access'
import { createDefaultSettings, setSourceEnabled } from '../../core/feed/settings'
import { emptyJob } from '../../core/feed/sources/shared'
import type { Job } from '../../core/feed/types'
import { createEmptyProfile } from '../../core/profile/profile'
import type { Session } from '../../core/sync/api'

// The web build: no extension around the page. Everything that needs the extension is off, and the page says where to get it.
vi.mock('../../platform/capabilities', () => ({ capabilities: { extension: false } }))
vi.mock('../../platform/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/sync')>()),
  currentSession: vi.fn(),
  storedUserId: vi.fn(),
}))
vi.mock('../../platform/docs-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/docs-session')>()),
  checkFirstSync: vi.fn(),
}))
vi.mock('../../platform/account', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/account')>()),
  loadAccountStatus: vi.fn(),
  refreshAccountStatus: vi.fn(),
}))
vi.mock('../../platform/open-job', () => ({ openJob: vi.fn(async () => 'panel'), openApplication: vi.fn(async () => 'panel') }))
vi.mock('../../platform/feed-control', () => ({ requestRefresh: vi.fn() }))
vi.mock('../../platform/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/storage')>()),
  loadStorageUsage: vi.fn(),
}))

import { loadAccountStatus, refreshAccountStatus } from '../../platform/account'
import { checkFirstSync } from '../../platform/docs-session'
import { saveFeed, saveSettings } from '../../platform/feed-storage'
import { requestRefresh } from '../../platform/feed-control'
import { openJob } from '../../platform/open-job'
import { loadStorageUsage, saveProfile } from '../../platform/storage'
import { currentSession, storedUserId } from '../../platform/sync'
import { App } from './App'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const session: Session = { accessToken: 'a', refreshToken: 'r', expiresAt: 9_999_999_999, userId: 'u1', email: 'nama@example.test' }
const status: AccountStatus = { credits: 3, paid: false, trialGranted: true, expiresAt: null, checkedAt: '2026-11-19T00:00:00.000Z' }
// A feed shows its jobs once there are roles to look for and a source that is on.
async function seedFeed(jobs: Job[], sourceOn = true) {
  const profile = createEmptyProfile()
  await saveProfile({ ...profile, jobPrefs: { ...profile.jobPrefs, roles: ['Frontend Engineer'] } })
  await saveSettings(sourceOn ? setSourceEnabled(createDefaultSettings(), 'lever', true) : createDefaultSettings())
  await saveFeed(jobs)
}
const AT = '2026-11-18T08:00:00.000Z'
const job: Job = {
  ...emptyJob('lever'), id: 'j1', status: 'new', score: null, aiFilled: [], firstSeenAt: AT, lastSeenAt: AT, imported: true,
  title: 'Frontend Engineer', company: 'PT Contoh', url: 'https://jobs.example.test/j1',
}

let container: HTMLElement | null = null
let root: Root | null = null
const settle = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
}
async function render(hash: string): Promise<void> {
  location.hash = hash
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root!.render(<App />))
  await settle()
}
const text = () => container?.textContent ?? ''
const buttons = (label: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label)
const installLinks = () => [...document.querySelectorAll('a')].filter((a) => a.textContent?.includes('Pasang extension'))

beforeEach(async () => {
  fakeBrowser.reset()
  localStorage.clear()
  vi.mocked(currentSession).mockResolvedValue(session)
  vi.mocked(storedUserId).mockResolvedValue('u1')
  vi.mocked(loadAccountStatus).mockResolvedValue(status)
  vi.mocked(refreshAccountStatus).mockResolvedValue(status)
  vi.mocked(checkFirstSync).mockResolvedValue([])
})

afterEach(async () => {
  await act(async () => root?.unmount())
  container?.remove()
  container = null
  root = null
  location.hash = ''
  vi.clearAllMocks()
})

describe('web build, signed in', () => {
  it('asks to install the extension in the sidebar, linking to /pasang', async () => {
    await render('#profile')
    const links = installLinks()
    expect(links.length).toBeGreaterThan(0)
    expect(links[0]?.getAttribute('href')).toBe('/pasang')
    expect(document.querySelector('aside')?.textContent).toContain('Pasang extension untuk autofill dan ambil lowongan otomatis')
  })

  it('also asks in Lowongan while there are no jobs', async () => {
    await render('#jobs')
    expect(document.querySelectorAll('main a[href="/pasang"]').length).toBe(1)
  })

  // The web build fetches nothing by itself: Lowongan points to Impor, and says nothing about a fetch that never ran.
  it('with no jobs, points to Impor and has no "Belum pernah diperbarui"', async () => {
    await seedFeed([], false)
    await render('#jobs')
    expect(text()).toContain('Tekan Impor untuk memasukkan file lowongan JSON')
    expect(text()).not.toContain('Belum pernah diperbarui')
  })

  it('has no Segarkan, no Atur, and no key card on Lowongan', async () => {
    await render('#jobs')
    for (const label of ['Segarkan', 'Atur', 'Atur Lowongan']) expect(buttons(label), label).toHaveLength(0)
    expect(text()).not.toContain('Kunci AI')
    expect(requestRefresh).not.toHaveBeenCalled()
  })

  it('shows Lowongan, not its settings page, even for the settings link', async () => {
    await render('#jobsettings')
    expect(document.querySelector('h1')?.textContent).toBe('Lowongan')
    expect(text()).not.toContain('Atur Lowongan')
    expect(text()).not.toContain('Penilaian AI')
    expect(text()).not.toContain('Kunci')
  })

  it('opens a job with "Buka" and has no "Buka & isi"', async () => {
    await seedFeed([job])
    await render('#jobs')
    expect(text()).toContain('Frontend Engineer')
    expect(buttons('Buka & isi')).toHaveLength(0)
    expect(text()).not.toContain('Buka & isi')
    const open = buttons('Buka')
    expect(open).toHaveLength(1)
    await act(async () => void open[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(openJob).toHaveBeenCalledWith(expect.objectContaining({ id: 'j1' }))
    // The extension's hint about clicking the job-kit icon has no place here.
    expect(text()).not.toContain('Klik ikon job-kit')
  })

  // Sources can only be turned on in Atur Lowongan, which the web build does not have: imported jobs must still show.
  it('lists imported jobs even though no source was ever turned on', async () => {
    await seedFeed([job], false)
    await render('#jobs')
    expect(text()).not.toContain('Lowongan belum dinyalakan')
    expect(text()).toContain('PT Contoh')
    expect(buttons('Buka')).toHaveLength(1)
  })

  it('does not show the install prompt in Lowongan once there are jobs', async () => {
    await seedFeed([job])
    await render('#jobs')
    expect(document.querySelectorAll('main a[href="/pasang"]')).toHaveLength(0)
    expect(document.querySelectorAll('aside a[href="/pasang"]')).toHaveLength(1)
  })

  it('says where the data lives, in the sidebar and on Data, without the storage meter', async () => {
    const web = 'Datamu tersimpan di akunmu. Hapus akun di halaman Akun menghapus semuanya.'
    await render('#data')
    expect(document.querySelector('aside')?.textContent).toContain(web)
    expect(document.querySelector('main')?.textContent).toContain(web)
    expect(text()).not.toContain('Pemakaian storage')
    expect(text()).not.toContain('chrome.storage.local')
    expect(loadStorageUsage).not.toHaveBeenCalled()
  })
})
