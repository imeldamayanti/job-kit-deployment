import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EntryCard } from './EntryCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLElement | null = null
afterEach(() => {
  container?.remove()
  container = null
})

async function render(onDelete: () => void) {
  container = document.createElement('div')
  document.body.append(container)
  await act(async () =>
    createRoot(container!).render(
      <EntryCard title="PT Maju Jaya" subtitle="Staf" period="" expanded={false} canMoveUp={false} canMoveDown={false} onToggle={() => {}} onMoveUp={() => {}} onMoveDown={() => {}} onDelete={onDelete}>
        <p>isi</p>
      </EntryCard>,
    ),
  )
}
const byLabel = (label: string) => [...document.querySelectorAll('button')].filter((b) => b.getAttribute('aria-label') === label || b.textContent?.trim() === label)
const click = (el: Element | undefined) => act(async () => void el?.dispatchEvent(new MouseEvent('click', { bubbles: true })))

describe('EntryCard delete', () => {
  // A mis-click on the bin must not wipe an entry that is autosaved and synced to every device.
  it('asks first, and deletes only after the second press', async () => {
    const onDelete = vi.fn()
    await render(onDelete)
    await click(byLabel('Hapus')[0])
    expect(onDelete).not.toHaveBeenCalled()
    expect(container?.textContent).toContain('Hapus PT Maju Jaya?')
    await click(byLabel('Ya, hapus')[0])
    expect(onDelete).toHaveBeenCalledTimes(1)
  })

  it('Batal keeps the entry', async () => {
    const onDelete = vi.fn()
    await render(onDelete)
    await click(byLabel('Hapus')[0])
    await click(byLabel('Batal')[0])
    expect(onDelete).not.toHaveBeenCalled()
    expect(container?.textContent).not.toContain('Hapus PT Maju Jaya?')
  })
})
