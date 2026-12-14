import { PROFILE_SECTIONS, type SectionId } from '../profile/sections'
import type { Profile } from '../profile/types'
import type { ListDoc, ProfileDoc, ValueDoc } from './types'

// A tombstone is only needed while an offline device could still hold the old item.
const TOMBSTONE_DAYS = 90
const DAY_MS = 86_400_000

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
// A missing or unreadable stamp counts as the oldest possible.
const time = (stamp: string | undefined) => {
  const t = stamp === undefined ? 0 : Date.parse(stamp)
  return Number.isNaN(t) ? 0 : t
}

// A tombstone older than TOMBSTONE_DAYS before `now` has done its job and can go.
const tombstoneFresh = (stamp: string, now: string) => time(stamp) >= Date.parse(now) - TOMBSTONE_DAYS * DAY_MS

export function pruneTombstones(tombstones: Record<string, string>, now: string): Record<string, string> {
  return Object.fromEntries(Object.entries(tombstones).filter(([, stamp]) => tombstoneFresh(stamp, now)))
}

// Local wins only when strictly newer: on a tie the remote copy is the one everyone else already has.
const localWins = (local: string | undefined, remote: string | undefined) => time(local) > time(remote)

export function stampList<T extends { id: string }>(prev: ListDoc<T>, next: T[], now: string): ListDoc<T> {
  const before = new Map(prev.items.map((item) => [item.id, item]))
  const ids = new Set(next.map((item) => item.id))
  const stamps: Record<string, string> = {}
  const tombstones: Record<string, string> = {}
  for (const item of next) {
    const old = before.get(item.id)
    const stamp = old !== undefined && same(old, item) ? prev.stamps[item.id] : now
    if (stamp !== undefined) stamps[item.id] = stamp
  }
  // An id that is back in the list is no longer deleted.
  for (const [id, stamp] of Object.entries(prev.tombstones)) if (!ids.has(id)) tombstones[id] = stamp
  for (const id of before.keys()) if (!ids.has(id)) tombstones[id] = now
  return { items: next, stamps, tombstones }
}

type Side<T> = { item: T } | { deleted: true }

export function mergeList<T extends { id: string }>(
  local: ListDoc<T>,
  remote: ListDoc<T>,
  dirty: ReadonlySet<string>,
  now: string,
): { doc: ListDoc<T>; lost: string[] } {
  const localItems = new Map(local.items.map((item) => [item.id, item]))
  const remoteItems = new Map(remote.items.map((item) => [item.id, item]))
  const ids = new Set([...localItems.keys(), ...remoteItems.keys(), ...Object.keys(local.tombstones), ...Object.keys(remote.tombstones)])

  const stampOf = (doc: ListDoc<T>, items: Map<string, T>, id: string) => (items.has(id) ? doc.stamps[id] : doc.tombstones[id])
  const present = (doc: ListDoc<T>, items: Map<string, T>, id: string) => items.has(id) || id in doc.tombstones

  const winners = new Map<string, { side: Side<T>; stamp: string | undefined }>()
  const lost: string[] = []
  for (const id of ids) {
    const hasLocal = present(local, localItems, id)
    const hasRemote = present(remote, remoteItems, id)
    const localStamp = stampOf(local, localItems, id)
    const remoteStamp = stampOf(remote, remoteItems, id)
    const takeLocal = hasLocal && (!hasRemote || localWins(localStamp, remoteStamp))
    const item = (takeLocal ? localItems : remoteItems).get(id)
    winners.set(id, { side: item === undefined ? { deleted: true } : { item }, stamp: takeLocal ? localStamp : remoteStamp })
    if (!takeLocal && hasLocal && dirty.has(id)) lost.push(id)
  }

  const items: T[] = []
  const stamps: Record<string, string> = {}
  const tombstones: Record<string, string> = {}
  const take = (id: string) => {
    const winner = winners.get(id)
    if (winner === undefined) return
    if ('item' in winner.side) {
      items.push(winner.side.item)
      if (winner.stamp !== undefined) stamps[id] = winner.stamp
    } else if (winner.stamp !== undefined && tombstoneFresh(winner.stamp, now)) {
      tombstones[id] = winner.stamp
    }
  }
  // Remote order first, then items only this device has.
  for (const item of remote.items) take(item.id)
  for (const item of local.items) if (!remoteItems.has(item.id)) take(item.id)
  // Deleted ids carry no item, so they are not reached above.
  for (const [id, { side }] of winners) if ('deleted' in side) take(id)

  return { doc: { items, stamps, tombstones }, lost }
}

// Each section owns the Profile keys the options page edits together with it. The summary is typed in the personal form,
// skills have no editor of their own and travel with experience, and jobPrefs is the "Preferensi kerja" section.
const SECTION_KEYS: Record<SectionId, readonly (keyof Profile)[]> = {
  personal: ['personal', 'summary'],
  contact: ['contact'],
  education: ['education'],
  experience: ['experience', 'skills'],
  projects: ['projects'],
  custom: ['custom'],
  preferences: ['jobPrefs'],
}
const SECTION_IDS = PROFILE_SECTIONS.map((section) => section.id)

const sectionOf = (profile: Profile, id: SectionId) => SECTION_KEYS[id].map((key) => profile[key])

export function stampProfile(prev: ProfileDoc, next: Profile, now: string): ProfileDoc {
  const stamps: ProfileDoc['stamps'] = {}
  for (const id of SECTION_IDS) {
    const stamp = same(sectionOf(prev.value, id), sectionOf(next, id)) ? prev.stamps[id] : now
    if (stamp !== undefined) stamps[id] = stamp
  }
  return { value: next, stamps }
}

export function mergeProfile(local: ProfileDoc, remote: ProfileDoc, dirty: ReadonlySet<SectionId>, _now: string): { doc: ProfileDoc; lost: SectionId[] } {
  // `version` is a constant of the format, so the remote copy is the starting point.
  const value: Record<string, unknown> = { ...remote.value }
  const stamps: ProfileDoc['stamps'] = {}
  const lost: SectionId[] = []
  for (const id of SECTION_IDS) {
    const takeLocal = localWins(local.stamps[id], remote.stamps[id])
    const source = takeLocal ? local : remote
    for (const key of SECTION_KEYS[id]) {
      if (source.value[key] === undefined) delete value[key]
      else value[key] = source.value[key]
    }
    const stamp = source.stamps[id]
    if (stamp !== undefined) stamps[id] = stamp
    if (!takeLocal && dirty.has(id)) lost.push(id)
  }
  return { doc: { value: value as Profile, stamps }, lost }
}

export function stampValue<T>(prev: ValueDoc<T>, next: T, now: string): ValueDoc<T> {
  return same(prev.value, next) ? prev : { value: next, stamp: now }
}

export function mergeValue<T>(local: ValueDoc<T>, remote: ValueDoc<T>, dirty: boolean): { doc: ValueDoc<T>; lost: boolean } {
  const takeLocal = localWins(local.stamp, remote.stamp)
  return { doc: takeLocal ? local : remote, lost: !takeLocal && dirty }
}
