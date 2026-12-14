import { describe, expect, it } from 'vitest'
import type { ApiFailure } from '../sync/api'
import { docNoticeText } from './notice'

describe('docNoticeText: failed', () => {
  it('keeps the network text', () => {
    expect(docNoticeText({ type: 'failed', reason: 'network' })).toBe('Tidak terhubung ke internet atau server. Coba lagi.')
  })

  it.each<ApiFailure>(['rejected', 'rate-limit', 'signed-out', 'conflict', 'server'])('says the account data could not be read, not login advice, for %s', (reason) => {
    expect(docNoticeText({ type: 'failed', reason })).toBe('Data akunmu belum bisa dibaca. Coba muat ulang halaman sebentar lagi.')
  })
})
