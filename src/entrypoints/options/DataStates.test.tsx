import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmptyProfile } from '../../core/profile/profile'
import { ConfirmDelete, ImportPreview } from './DataStates'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLElement | null = null

async function show(node: React.ReactElement): Promise<string> {
  container = document.createElement('div')
  document.body.append(container)
  await act(async () => createRoot(container!).render(node))
  return container.textContent ?? ''
}

afterEach(() => {
  container?.remove()
  container = null
})

const preview = (mode: 'merge' | 'replace') => ({
  kind: 'import-preview' as const,
  fileName: 'job-kit.json',
  fileSize: 100,
  mode,
  profile: createEmptyProfile(),
  applications: null,
  changes: { merge: [], replace: [] },
})

describe('Data page copy: the data lives in the account', () => {
  it('Hapus semua says the account loses it, on every device', async () => {
    const text = await show(<ConfirmDelete state={{ kind: 'confirm-delete', typed: '' }} dispatch={vi.fn()} onConfirm={vi.fn()} />)
    expect(text).toContain(
      'Ini menghapus profil, lowongan, lamaran, CV, dan surat di akunmu, jadi hilang juga di semua perangkat (web dan extension). Tidak bisa dibatalkan.',
    )
    expect(text).not.toContain('storage browser ini')
    expect(text).not.toContain('Tidak ada backup di server')
  })

  it('Import in replace mode says the account is replaced, on every device', async () => {
    const text = await show(<ImportPreview state={preview('replace')} dispatch={vi.fn()} onApply={vi.fn()} />)
    expect(text).toContain('Data di akunmu akan diganti isi file ini, di semua perangkat.')
  })

  it('Import in merge mode keeps its own explanation', async () => {
    const text = await show(<ImportPreview state={preview('merge')} dispatch={vi.fn()} onApply={vi.fn()} />)
    expect(text).toContain('Gabung menambah data dari berkas tanpa menimpa yang sudah ada.')
    expect(text).not.toContain('Data di akunmu akan diganti')
  })
})
