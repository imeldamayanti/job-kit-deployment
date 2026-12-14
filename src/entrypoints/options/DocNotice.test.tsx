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
    let emit: (notice: Notice, id: string) => void = () => {}
    const watch = (cb: (notice: Notice, id: string) => void) => {
      emit = cb
      return () => {}
    }
    container = document.createElement('div')
    document.body.append(container)
    await act(async () => createRoot(container!).render(<DocNotice watch={watch} clear={async () => {}} />))
    expect(container.textContent).toBe('')

    await act(async () => emit({ type: 'conflict', labels: ['Lamaran', 'Profil'] }, '1'))
    expect(container.textContent).toBe('Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: Lamaran, Profil.')

    await act(async () => vi.advanceTimersByTime(8000))
    expect(container.textContent).toBe('')

    await act(async () => emit({ type: 'too-large', label: 'Lowongan' }, '2'))
    expect(container.textContent).toBe('Lowongan terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.')
  })

  it('merges the kinds of several conflict notices, keeps the other notices beside them, and clears what it showed', async () => {
    vi.useFakeTimers()
    let emit: (notice: Notice, id: string) => void = () => {}
    const watch = (cb: (notice: Notice, id: string) => void) => {
      emit = cb
      return () => {}
    }
    const clear = vi.fn(async () => {})
    container = document.createElement('div')
    document.body.append(container)
    await act(async () => createRoot(container!).render(<DocNotice watch={watch} clear={clear} />))

    await act(async () => {
      emit({ type: 'conflict', labels: ['Lamaran'] }, 'a')
      emit({ type: 'too-large', label: 'Lowongan' }, 'b')
      emit({ type: 'conflict', labels: ['Profil', 'Lamaran'] }, 'c')
    })
    const lines = [...container.querySelectorAll('p')].map((p) => p.textContent)
    expect(lines).toEqual([
      'Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: Lamaran, Profil.',
      'Lowongan terlalu besar untuk disimpan di akunmu. Perubahan tetap tersimpan di perangkat ini.',
    ])
    expect(clear.mock.calls.flat(2).sort()).toEqual(['a', 'b', 'c'])

    await act(async () => emit({ type: 'failed', reason: 'network' }, 'd'))
    expect(container.textContent).toContain('Tidak terhubung ke internet atau server. Coba lagi.')
  })
})
