import { browser } from 'wxt/browser'
import type { SaveOutcome } from '../core/profile/autosave'
import { migrateProfile } from '../core/profile/migrate'
import { createEmptyProfile } from '../core/profile/profile'
import { isQuotaError } from '../core/profile/storage-errors'
import type { Profile } from '../core/profile/types'
import { defineProfileDoc } from './docs'

// Kept in user_docs while signed in; 'local:profile' is the cache (and the whole store when signed out).
const profileItem = defineProfileDoc('local:profile', createEmptyProfile)

export async function loadProfile(): Promise<Profile> {
  return migrateProfile(await profileItem.getValue())
}

// A refused write changes nothing, so the profile saved earlier is still there. A profile the server refuses as too
// large stays on this device and is reported the same way.
export async function saveProfile(profile: Profile): Promise<SaveOutcome> {
  try {
    await profileItem.setValue(profile)
    return { ok: true }
  } catch (error) {
    if (isQuotaError(error)) return { ok: false, reason: 'storage-full' }
    throw error
  }
}

export function watchProfile(onChange: (profile: Profile) => void): () => void {
  return profileItem.watch((value) => onChange(migrateProfile(value)))
}

export type StorageUsage = { used: number; quota: number }

export async function loadStorageUsage(): Promise<StorageUsage> {
  const used = await browser.storage.local.getBytesInUse(null)
  return { used, quota: browser.storage.local.QUOTA_BYTES }
}
