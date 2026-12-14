import { DOCS_SYNC } from '../../core/build'

// What Hapus semua and Import (Ganti seluruhnya) act on, said once for the Data page. In the server build the data lives in the
// account: both go through the same writes as any edit (platform/docs.ts), so they are pushed and reach every device. The builds
// with no account keep the data on this device alone, and keep the text they had.
export const deleteWarning = DOCS_SYNC
  ? 'Ini menghapus profil, lowongan, lamaran, CV, dan surat di akunmu, jadi hilang juga di semua perangkat (web dan extension). Tidak bisa dibatalkan.'
  : 'Profil, lowongan tersimpan, dan lamaran kamu beserta CV dan suratnya akan hilang dari storage browser ini. Tidak ada backup di server, hanya berkas Export kalau kamu punya.'

export const deleteCardBody = DOCS_SYNC
  ? 'Menghapus profil, lowongan, dan lamaran beserta CV dan suratnya di akunmu, jadi hilang juga di semua perangkat.'
  : 'Menghapus profil, lowongan, dan lamaran beserta CV dan suratnya dari storage browser ini. Tidak ada backup di server.'

export const deleteDone = DOCS_SYNC
  ? 'Profil, lowongan, dan lamaran di akunmu sekarang kosong, di semua perangkat.'
  : 'Profil, lowongan, dan lamaran di browser ini sekarang kosong.'

// `withoutApplications`: the file is from before Lamaran existed, so replacing leaves the applications as they are.
export function replaceNote(withoutApplications: boolean): string {
  const old = withoutApplications
    ? 'Ganti menimpa seluruh profil dengan isi berkas. Berkas ini dibuat sebelum ada fitur Lamaran, jadi lamaranmu tidak berubah.'
    : 'Ganti menimpa seluruh profil dan semua lamaran dengan isi berkas.'
  if (!DOCS_SYNC) return old
  return withoutApplications
    ? 'Data di akunmu akan diganti isi file ini, di semua perangkat. Berkas ini dibuat sebelum ada fitur Lamaran, jadi lamaranmu tidak berubah.'
    : 'Data di akunmu akan diganti isi file ini, di semua perangkat.'
}
