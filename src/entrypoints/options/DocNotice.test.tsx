import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocNotice } from './DocNotice'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLElement | null = null

afterEach(() => {
  container?.remove()
  container = null
  vi.useRealTimers()
})

describe('DocNotice', () => {
  it('names the kinds a newer version replaced, then goes away', async () => {
    vi.useFakeTimers()
    let emit: (labels: string[]) => void = () => {}
    const watch = (cb: (labels: string[]) => void) => {
      emit = cb
      return () => {}
    }
    container = document.createElement('div')
    document.body.append(container)
    await act(async () => createRoot(container!).render(<DocNotice watch={watch} />))
    expect(container.textContent).toBe('')

    await act(async () => emit(['Lamaran', 'Profil']))
    expect(container.textContent).toBe('Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: Lamaran, Profil.')

    await act(async () => vi.advanceTimersByTime(8000))
    expect(container.textContent).toBe('')
  })
})
