import { describe, expect, it } from 'vitest'
import { createEmptyProfile } from '../profile/profile'
import type { Profile } from '../profile/types'
import { mergeList, mergeProfile, mergeValue, pruneTombstones, stampList, stampProfile, stampValue } from './merge'
import type { ListDoc, ProfileDoc } from './types'

type Item = { id: string; title: string }

const NOW = '2026-12-14T12:00:00.000Z'
const day = (n: number) => new Date(Date.parse(NOW) - n * 86_400_000).toISOString()
const doc = (items: Item[], stamps: Record<string, string>, tombstones: Record<string, string> = {}): ListDoc<Item> => ({ items, stamps, tombstones })
const at = (hhmm: string) => `2026-12-14T${hhmm}:00.000Z`

describe('stampList', () => {
  it('stamps only new or changed items', () => {
    const prev = doc([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], { a: at('08:00'), b: at('08:00') })
    const next = stampList(prev, [{ id: 'a', title: 'A' }, { id: 'b', title: 'B2' }, { id: 'c', title: 'C' }], at('10:00'))
    expect(next.stamps).toEqual({ a: at('08:00'), b: at('10:00'), c: at('10:00') })
    expect(next.tombstones).toEqual({})
  })

  it('moves a removed id into a tombstone and drops its stamp', () => {
    const prev = doc([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], { a: at('08:00'), b: at('08:00') })
    const next = stampList(prev, [{ id: 'b', title: 'B' }], at('10:00'))
    expect(next.items).toEqual([{ id: 'b', title: 'B' }])
    expect(next.stamps).toEqual({ b: at('08:00') })
    expect(next.tombstones).toEqual({ a: at('10:00') })
  })

  it('clears the tombstone when the id comes back', () => {
    const prev = doc([], {}, { a: at('09:00') })
    const next = stampList(prev, [{ id: 'a', title: 'A' }], at('10:00'))
    expect(next.stamps).toEqual({ a: at('10:00') })
    expect(next.tombstones).toEqual({})
  })
})

describe('mergeList', () => {
  it('keeps a local deletion even though the remote still has the item', () => {
    const local = doc([], {}, { a: at('10:00') })
    const remote = doc([{ id: 'a', title: 'A' }], { a: at('09:00') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(['a']), NOW)
    expect(merged.items).toEqual([])
    expect(merged.tombstones).toEqual({ a: at('10:00') })
    expect(lost).toEqual([])
  })

  it('takes a remote deletion over an older local copy', () => {
    const local = doc([{ id: 'a', title: 'A' }], { a: at('09:00') })
    const remote = doc([], {}, { a: at('10:00') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(), NOW)
    expect(merged.items).toEqual([])
    expect(merged.tombstones).toEqual({ a: at('10:00') })
    expect(lost).toEqual([])
  })

  it('takes the remote version when it is newer and reports the local edit as lost', () => {
    const local = doc([{ id: 'a', title: 'local' }], { a: at('10:00') })
    const remote = doc([{ id: 'a', title: 'remote' }], { a: at('10:05') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(['a']), NOW)
    expect(merged.items).toEqual([{ id: 'a', title: 'remote' }])
    expect(merged.stamps).toEqual({ a: at('10:05') })
    expect(lost).toEqual(['a'])
  })

  it('keeps the local version when it is newer', () => {
    const local = doc([{ id: 'a', title: 'local' }], { a: at('10:05') })
    const remote = doc([{ id: 'a', title: 'remote' }], { a: at('10:00') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(['a']), NOW)
    expect(merged.items).toEqual([{ id: 'a', title: 'local' }])
    expect(lost).toEqual([])
  })

  it('prefers the remote on a tie', () => {
    const local = doc([{ id: 'a', title: 'local' }], { a: at('10:00') })
    const remote = doc([{ id: 'a', title: 'remote' }], { a: at('10:00') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(['a']), NOW)
    expect(merged.items).toEqual([{ id: 'a', title: 'remote' }])
    expect(lost).toEqual(['a'])
  })

  it('carries an item that exists on one side only, remote order first then new local items', () => {
    const local = doc([{ id: 'x', title: 'X' }, { id: 'b', title: 'B' }], { x: at('08:00'), b: at('09:00') })
    const remote = doc([{ id: 'c', title: 'C' }, { id: 'x', title: 'X' }], { c: at('09:30'), x: at('08:00') })
    const { doc: merged, lost } = mergeList(local, remote, new Set(['b']), NOW)
    expect(merged.items.map((i) => i.id)).toEqual(['c', 'x', 'b'])
    expect(merged.stamps).toEqual({ c: at('09:30'), x: at('08:00'), b: at('09:00') })
    expect(lost).toEqual([])
  })

  it('drops a tombstone older than 90 days and keeps one of 89 days', () => {
    const local = doc([], {}, { old: day(91), recent: day(89) })
    const remote = doc([], {})
    const { doc: merged } = mergeList(local, remote, new Set(), NOW)
    expect(merged.tombstones).toEqual({ recent: day(89) })
  })
})

describe('stampValue and mergeValue', () => {
  it('stamps only when the value changed', () => {
    const prev = { value: { a: 1 }, stamp: at('08:00') }
    expect(stampValue(prev, { a: 1 }, at('10:00'))).toEqual(prev)
    expect(stampValue(prev, { a: 2 }, at('10:00'))).toEqual({ value: { a: 2 }, stamp: at('10:00') })
  })

  it('takes the newer side, remote on a tie, and reports a lost local edit', () => {
    const local = { value: 'l', stamp: at('10:00') }
    expect(mergeValue(local, { value: 'r', stamp: at('10:05') }, true)).toEqual({ doc: { value: 'r', stamp: at('10:05') }, lost: true })
    expect(mergeValue(local, { value: 'r', stamp: at('09:00') }, true)).toEqual({ doc: local, lost: false })
    expect(mergeValue(local, { value: 'r', stamp: at('10:00') }, false)).toEqual({ doc: { value: 'r', stamp: at('10:00') }, lost: false })
  })
})

describe('profile sections', () => {
  const base = (): ProfileDoc => ({ value: createEmptyProfile(), stamps: {} })
  const withProfile = (change: (p: Profile) => void): Profile => {
    const p = structuredClone(createEmptyProfile())
    change(p)
    return p
  }

  it('stamps only the sections whose JSON changed', () => {
    const next = withProfile((p) => { p.contact.email = 'a@b.co' })
    const stamped = stampProfile(base(), next, at('10:00'))
    expect(stamped.stamps).toEqual({ contact: at('10:00') })
    expect(stamped.value).toEqual(next)
  })

  it('maps summary to personal and jobPrefs to preferences', () => {
    const summary = stampProfile(base(), withProfile((p) => { p.summary = 'hi' }), at('10:00'))
    expect(summary.stamps).toEqual({ personal: at('10:00') })
    const prefs = stampProfile(base(), withProfile((p) => { p.jobPrefs = { ...p.jobPrefs, minSalary: '5000000' } }), at('10:00'))
    expect(Object.keys(prefs.stamps)).toEqual(['preferences'])
  })

  it('carries a section changed locally and another changed remotely', () => {
    const local: ProfileDoc = { value: withProfile((p) => { p.contact.email = 'a@b.co' }), stamps: { contact: at('10:00') } }
    const remote: ProfileDoc = { value: withProfile((p) => { p.education = [{ id: 'e1', institution: 'ITB', level: 'S1', major: 'IF', gpa: '', year: '' }] }), stamps: { education: at('10:05') } }
    const { doc: merged, lost } = mergeProfile(local, remote, new Set(['contact']), NOW)
    expect(merged.value.contact.email).toBe('a@b.co')
    expect(merged.value.education).toHaveLength(1)
    expect(merged.stamps).toEqual({ contact: at('10:00'), education: at('10:05') })
    expect(lost).toEqual([])
  })

  it('takes the newer side of a section changed on both and reports the lost local section', () => {
    const local: ProfileDoc = { value: withProfile((p) => { p.contact.email = 'local@b.co'; p.personal.firstName = 'Ani' }), stamps: { contact: at('10:00'), personal: at('10:10') } }
    const remote: ProfileDoc = { value: withProfile((p) => { p.contact.email = 'remote@b.co'; p.personal.firstName = 'Budi' }), stamps: { contact: at('10:05'), personal: at('10:00') } }
    const { doc: merged, lost } = mergeProfile(local, remote, new Set(['contact', 'personal']), NOW)
    expect(merged.value.contact.email).toBe('remote@b.co')
    expect(merged.value.personal.firstName).toBe('Ani')
    expect(lost).toEqual(['contact'])
  })
})

describe('pruneTombstones', () => {
  it('drops tombstones older than 90 days and keeps the rest', () => {
    const now = '2026-12-14T00:00:00.000Z'
    const tombstones = { old: '2026-09-01T00:00:00.000Z', recent: '2026-11-01T00:00:00.000Z' }
    expect(pruneTombstones(tombstones, now)).toEqual({ recent: '2026-11-01T00:00:00.000Z' })
  })
})
