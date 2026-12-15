import { failureText } from '../sync/messages'
import type { ApiFailure } from '../sync/api'

// What the sync layer tells the page about the account copy.
//   conflict  - an edit made here lost to a newer one from another device.
//   too-large - the server refused this kind's size; the change stays on this device only.
//   failed    - signing in, the account's copy could not be read (the workspace may look empty until it can).
export type DocNotice = { type: 'conflict'; labels: string[] } | { type: 'too-large'; label: string } | { type: 'failed'; reason: ApiFailure }

export function docNoticeText(notice: DocNotice): string {
  // Sign-in already succeeded here, so the reasons that read as login advice (rejected code, expired session) get one text.
  if (notice.type === 'failed') return notice.reason === 'network' ? failureText('network') : 'Data akunmu belum bisa dibaca. Coba muat ulang halaman sebentar lagi.'
  if (notice.type === 'too-large') return `${notice.label} terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.`
  return `Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: ${notice.labels.join(', ')}.`
}

// Adds a notice to the ones a page shows together: conflicts become one notice naming every kind, and a notice already
// shown is not repeated.
export function addDocNotice(shown: DocNotice[], next: DocNotice): DocNotice[] {
  if (next.type === 'conflict') {
    const index = shown.findIndex((notice) => notice.type === 'conflict')
    if (index === -1) return [...shown, next]
    const current = shown[index] as Extract<DocNotice, { type: 'conflict' }>
    const labels = [...new Set([...current.labels, ...next.labels])]
    return shown.map((notice, at) => (at === index ? { type: 'conflict', labels } : notice))
  }
  return shown.some((notice) => JSON.stringify(notice) === JSON.stringify(next)) ? shown : [...shown, next]
}
