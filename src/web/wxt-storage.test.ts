import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storage } from './wxt-storage'

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('defineItem', () => {
  it('returns the fallback while nothing is stored', async () => {
    expect(await storage.defineItem('local:x', { fallback: 1 }).getValue()).toBe(1)
  })

  it('stores JSON under the key without its area, and calls watch', async () => {
    const item = storage.defineItem('local:x', { fallback: 1 })
    const seen = vi.fn()
    const stop = item.watch(seen)
    await item.setValue(2)
    expect(localStorage.getItem('x')).toBe('2')
    expect(await item.getValue()).toBe(2)
    expect(seen).toHaveBeenCalledWith(2, 1)
    stop()
  })

  it('stores structured values and reads them back as copies', async () => {
    const item = storage.defineItem<{ a: number[] }>('local:obj', { fallback: { a: [] } })
    await item.setValue({ a: [1, 2] })
    expect(localStorage.getItem('obj')).toBe('{"a":[1,2]}')
    expect(await item.getValue()).toEqual({ a: [1, 2] })
  })

  it('removeValue empties the key, falls back, and tells the watcher the fallback', async () => {
    const item = storage.defineItem('local:x', { fallback: 1 })
    await item.setValue(5)
    const seen = vi.fn()
    const stop = item.watch(seen)
    await item.removeValue()
    expect(localStorage.getItem('x')).toBeNull()
    expect(await item.getValue()).toBe(1)
    expect(seen).toHaveBeenCalledWith(1, 5)
    stop()
  })

  it('setValue(null) removes the key, as the extension storage does', async () => {
    const item = storage.defineItem<number | null>('local:x', { fallback: null })
    await item.setValue(5)
    await item.setValue(null)
    expect(localStorage.getItem('x')).toBeNull()
  })

  it('keeps session: keys in sessionStorage and never in localStorage', async () => {
    const item = storage.defineItem('session:y', { fallback: 'a' })
    await item.setValue('b')
    expect(sessionStorage.getItem('y')).toBe('"b"')
    expect(localStorage.getItem('y')).toBeNull()
  })

  it('does not call watch for a change to another key, or after unwatching', async () => {
    const item = storage.defineItem('local:x', { fallback: 0 })
    const seen = vi.fn()
    const stop = item.watch(seen)
    await storage.setItem('local:other', 1)
    stop()
    await item.setValue(3)
    expect(seen).not.toHaveBeenCalled()
  })

  it('does not call watch when the written value is the one already stored', async () => {
    const item = storage.defineItem('local:x', { fallback: 0 })
    await item.setValue(3)
    const seen = vi.fn()
    const stop = item.watch(seen)
    await item.setValue(3)
    expect(seen).not.toHaveBeenCalled()
    stop()
  })

  it('treats a stored value that is not JSON as missing', async () => {
    localStorage.setItem('x', '{not json')
    expect(await storage.defineItem('local:x', { fallback: 7 }).getValue()).toBe(7)
  })

  it('refuses an area the web has no store for', () => {
    expect(() => storage.defineItem('sync:x', { fallback: 1 })).toThrow(/area/)
  })
})

describe('another tab', () => {
  const fromOtherTab = (init: StorageEventInit) => window.dispatchEvent(new StorageEvent('storage', init))

  it('calls watch for a storage event of localStorage', () => {
    const item = storage.defineItem('local:x', { fallback: 1 })
    const seen = vi.fn()
    const stop = item.watch(seen)
    fromOtherTab({ key: 'x', oldValue: '1', newValue: '9', storageArea: localStorage })
    expect(seen).toHaveBeenCalledWith(9, 1)
    stop()
  })

  it('gives the fallback when the other tab removed the key', () => {
    const item = storage.defineItem('local:x', { fallback: 1 })
    const seen = vi.fn()
    const stop = item.watch(seen)
    fromOtherTab({ key: 'x', oldValue: '9', newValue: null, storageArea: localStorage })
    expect(seen).toHaveBeenCalledWith(1, 9)
    stop()
  })

  it('tells every watcher when the other tab cleared the whole store', () => {
    const a = vi.fn()
    const b = vi.fn()
    const stopA = storage.defineItem('local:a', { fallback: 0 }).watch(a)
    const stopB = storage.defineItem('local:b', { fallback: 0 }).watch(b)
    fromOtherTab({ key: null, storageArea: localStorage })
    expect(a).toHaveBeenCalledWith(0, 0)
    expect(b).toHaveBeenCalledWith(0, 0)
    stopA()
    stopB()
  })

  it('ignores an event of the other area', () => {
    const item = storage.defineItem('local:x', { fallback: 1 })
    const seen = vi.fn()
    const stop = item.watch(seen)
    fromOtherTab({ key: 'x', oldValue: '1', newValue: '9', storageArea: sessionStorage })
    expect(seen).not.toHaveBeenCalled()
    stop()
  })
})

describe('the functions on storage', () => {
  it('getItem, setItem and removeItem work on a key with its area', async () => {
    await storage.setItem('local:k', { n: 1 })
    expect(await storage.getItem('local:k')).toEqual({ n: 1 })
    expect(await storage.getItem('local:none')).toBeNull()
    await storage.removeItem('local:k')
    expect(localStorage.getItem('k')).toBeNull()
  })

  it('setItems writes every pair, across areas', async () => {
    await storage.setItems([
      { key: 'local:a', value: 1 },
      { key: 'session:b', value: [2] },
    ])
    expect(localStorage.getItem('a')).toBe('1')
    expect(sessionStorage.getItem('b')).toBe('[2]')
  })

  it('setItems tells the watchers of each key', async () => {
    const seen = vi.fn()
    const stop = storage.defineItem('local:a', { fallback: 0 }).watch(seen)
    await storage.setItems([{ key: 'local:a', value: 4 }])
    expect(seen).toHaveBeenCalledWith(4, 0)
    stop()
  })

  it('getItems answers in the order asked, with a fallback where it was given', async () => {
    await storage.setItem('local:a', 1)
    expect(await storage.getItems(['local:a', 'local:b'])).toEqual([
      { key: 'local:a', value: 1 },
      { key: 'local:b', value: null },
    ])
  })

  it('removeItems drops keys of both areas', async () => {
    await storage.setItems([
      { key: 'local:a', value: 1 },
      { key: 'session:b', value: 2 },
    ])
    await storage.removeItems(['local:a', 'session:b', 'local:never'])
    expect(localStorage.length).toBe(0)
    expect(sessionStorage.length).toBe(0)
  })

  it('rethrows the quota error of a full store so callers can say so', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      },
    })
    await expect(storage.defineItem('local:x', { fallback: 0 }).setValue(1)).rejects.toThrow(/quota/i)
    vi.unstubAllGlobals()
  })
})

describe('setItems is one write', () => {
  // The second setItem of the store throws a quota error; the first one worked.
  const failOnSecondWrite = () => {
    const real = localStorage
    let calls = 0
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => real.getItem(name),
      removeItem: (name: string) => real.removeItem(name),
      setItem: (name: string, value: string) => {
        calls += 1
        if (calls === 2) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        real.setItem(name, value)
      },
    })
    return real
  }

  it('leaves both keys as they were, rethrows, and tells no watcher when the second key hits the quota', async () => {
    await storage.setItem('local:value', 'old')
    // `meta` had no value before: it must be gone again, not left half-written.
    const real = failOnSecondWrite()
    const seen = vi.fn()
    const stops = [storage.defineItem('local:value', { fallback: '' }).watch(seen), storage.defineItem('local:meta', { fallback: '' }).watch(seen)]
    await expect(
      storage.setItems([
        { key: 'local:value', value: 'new' },
        { key: 'local:meta', value: 'new' },
      ]),
    ).rejects.toThrow(/quota/i)
    expect(real.getItem('value')).toBe('"old"')
    expect(real.getItem('meta')).toBeNull()
    expect(seen).not.toHaveBeenCalled()
    for (const stop of stops) stop()
  })

  it('tells watchers only after every key is written', async () => {
    const seenByFirst: unknown[] = []
    const stop = storage.defineItem('local:one', { fallback: 0 }).watch(() => {
      // Read at the moment the watcher runs: the second key must already hold its new value.
      seenByFirst.push(localStorage.getItem('two'))
    })
    await storage.setItems([
      { key: 'local:one', value: 1 },
      { key: 'local:two', value: 2 },
    ])
    expect(seenByFirst).toEqual(['2'])
    stop()
  })

  it('removeItems is all or nothing as well, and notifies after the removals', async () => {
    await storage.setItems([
      { key: 'local:a', value: 1 },
      { key: 'local:b', value: 2 },
    ])
    const seenByFirst: unknown[] = []
    const stop = storage.defineItem('local:a', { fallback: 0 }).watch(() => seenByFirst.push(localStorage.getItem('b')))
    await storage.removeItems(['local:a', 'local:b'])
    expect(seenByFirst).toEqual([null])
    stop()
  })
})

describe('coverage of what platform code calls', () => {
  // The web build swaps wxt/utils/storage for this file, so every method platform/ calls on `storage` must exist here.
  it('implements every storage.<method> used under src/platform', () => {
    const dir = join(__dirname, '..', 'platform')
    const used = new Set<string>()
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
      for (const match of readFileSync(join(dir, file), 'utf8').matchAll(/\bstorage\.(\w+)\s*(?:<[^(]*>)?\(/g)) used.add(match[1]!)
    }
    expect(used.size).toBeGreaterThan(0)
    for (const method of used) expect(typeof (storage as unknown as Record<string, unknown>)[method], method).toBe('function')
  })

  it('implements every method platform code calls on a defined item', () => {
    const item = storage.defineItem('local:probe', { fallback: 0 })
    for (const method of ['getValue', 'setValue', 'removeValue', 'watch']) expect(typeof (item as unknown as Record<string, unknown>)[method], method).toBe('function')
  })
})
