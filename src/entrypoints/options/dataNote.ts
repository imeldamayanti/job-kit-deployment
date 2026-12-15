import { DOCS_SYNC } from '../../core/build'
import { capabilities } from '../../platform/capabilities'

// Where the person's data lives, said once for the sidebar and the Data page. In the server build it is the account (the website
// reads it from there; the extension also copies it to the browser so autofill works offline). The builds with no account keep
// the data on this device only, and keep the text they had: `local`.
export function dataNote(local: string): string {
  if (!capabilities.extension) return 'Datamu tersimpan di akunmu. Hapus akun di halaman Akun menghapus semuanya.'
  return DOCS_SYNC ? 'Datamu tersimpan di akunmu dan disalin ke browser ini supaya autofill tetap jalan saat offline.' : local
}
