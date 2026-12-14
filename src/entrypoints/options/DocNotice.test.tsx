import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DocNotice as Notice } from '../../core/docs/notice'
import { DocNotice } from './DocNotice'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLElement | null = null

afterEach(() => {
  container?.remove()
  container = null
  vi.useRealTimers()
})

describe('DocNotice', () => {
  it('names the kinds a newer version replaced, then goes away, and says when a kind is too large', async () => {
    vi.useFakeTimers()
    let emit: (notice: Notice) => void = () => {}
    const watch = (cb: (notice: Notice) => void) => {
      emit = cb
      return () => {}
    }
    container = document.createElement('div')
    document.body.append(container)
    await act(async () => createRoot(container!).render(<DocNotice watch={watch} />))
    expect(container.textContent).toBe('')

    await act(async () => emit({ type: 'conflict', labels: ['Lamaran', 'Profil'] }))
    expect(container.textContent).toBe('Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: Lamaran, Profil.')

    await act(async () => vi.advanceTimersByTime(8000))
    expect(container.textContent).toBe('')

    await act(async () => emit({ type: 'too-large', label: 'Lowongan' }))
    expect(container.textContent).toBe('Lowongan terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.')
  })
})
