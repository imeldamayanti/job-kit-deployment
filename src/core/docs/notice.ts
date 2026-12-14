// What the sync layer tells the page about the account copy.
//   conflict  - an edit made here lost to a newer one from another device.
//   too-large - the server refused this kind's size; the change stays on this device only.
export type DocNotice = { type: 'conflict'; labels: string[] } | { type: 'too-large'; label: string }

export function docNoticeText(notice: DocNotice): string {
  if (notice.type === 'too-large') return `${notice.label} terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.`
  return `Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: ${notice.labels.join(', ')}.`
}
