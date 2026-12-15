import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FirstSyncConflict } from '../../platform/docs-session'
import { FirstSyncChoice } from './FirstSyncChoice'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLElement | null = null

const conflicts: FirstSyncConflict[] = [
  { kind: 'profile', label: 'Profil', localCount: 2, serverCount: 4 },
  { kind: 'applications', label: 'Lamaran', localCount: 3, serverCount: 5 },
]

async function render(props: Parameters<typeof FirstSyncChoice>[0]) {
  container?.remove()
  container = document.createElement('div')
  document.body.append(container)
  await act(async () => createRoot(container!).render(<FirstSyncChoice {...props} />))
}

const row = (label: string) => [...document.querySelectorAll('fieldset')].find((set) => set.textContent?.startsWith(label)) as HTMLFieldSetElement
const option = (set: HTMLFieldSetElement, text: string) => [...set.querySelectorAll('label')].find((l) => l.textContent?.trim() === text)?.control as HTMLInputElement
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent('click', { bubbles: true })))

afterEach(() => {
  container?.remove()
  container = null
})

describe('FirstSyncChoice', () => {
  it('shows one row per kind with both counts', async () => {
    await render({ conflicts, resolve: vi.fn(), onDone: vi.fn() })
    expect(row('Profil').textContent).toContain('Profil: 2 di perangkat ini, 4 di akunmu')
    expect(row('Lamaran').textContent).toContain('Lamaran: 3 di perangkat ini, 5 di akunmu')
    expect(option(row('Lamaran'), 'Pakai yang di perangkat ini')).toBeTruthy()
    expect(option(row('Lamaran'), 'Pakai yang di akun')).toBeTruthy()
  })

  it('"Pakai yang di akun" for Lamaran, then Lanjutkan, resolves with that choice', async () => {
    const resolve = vi.fn().mockResolvedValue(undefined)
    const onDone = vi.fn()
    await render({ conflicts: [conflicts[1]!], resolve, onDone })

    expect(button('Lanjutkan').disabled).toBe(true)
    await click(option(row('Lamaran'), 'Pakai yang di akun'))
    await click(button('Lanjutkan'))

    expect(resolve).toHaveBeenCalledWith({ applications: 'server' })
    expect(onDone).toHaveBeenCalled()
  })

  it('waits for a choice on every row', async () => {
    const resolve = vi.fn().mockResolvedValue(undefined)
    await render({ conflicts, resolve, onDone: vi.fn() })

    await click(option(row('Profil'), 'Pakai yang di perangkat ini'))
    expect(button('Lanjutkan').disabled).toBe(true)
    await click(option(row('Lamaran'), 'Pakai yang di akun'))
    await click(button('Lanjutkan'))

    expect(resolve).toHaveBeenCalledWith({ profile: 'local', applications: 'server' })
  })

  it('stays, with a reason, when the server cannot be reached', async () => {
    const onDone = vi.fn()
    await render({ conflicts: [conflicts[1]!], resolve: vi.fn().mockRejectedValue(new Error('network')), onDone })

    await click(option(row('Lamaran'), 'Pakai yang di perangkat ini'))
    await click(button('Lanjutkan'))

    expect(onDone).not.toHaveBeenCalled()
    expect(container!.textContent).toContain('Tidak terhubung ke internet atau server. Coba lagi.')
    expect(button('Lanjutkan').disabled).toBe(false)
  })
})
