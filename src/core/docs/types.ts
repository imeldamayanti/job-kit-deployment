import type { SectionId } from '../profile/sections'
import type { Profile } from '../profile/types'

// The documents the web app and the extension keep in step through `user_docs`.
export type DocKind = 'profile' | 'applications' | 'tailoredCvs' | 'coverLetters' | 'feed' | 'feedSettings'

// Shown in the "newer version used" notice.
export const DOC_LABELS: Record<DocKind, string> = {
  profile: 'Profil',
  applications: 'Lamaran',
  tailoredCvs: 'CV',
  coverLetters: 'Surat',
  feed: 'Lowongan',
  feedSettings: 'Pengaturan lowongan',
}

// Every stamp is an ISO timestamp. A removed id leaves a tombstone so another device cannot bring it back.
export type ListDoc<T extends { id: string }> = {
  items: T[]
  stamps: Record<string, string>
  tombstones: Record<string, string>
}

export type ProfileDoc = { value: Profile; stamps: Partial<Record<SectionId, string>> }

// One stamp for the whole value.
export type ValueDoc<T> = { value: T; stamp: string }
