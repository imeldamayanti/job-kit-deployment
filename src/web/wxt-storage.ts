// The web build's stand-in for `wxt/utils/storage` (aliased in web/vite.config.ts). Same calls, but the values live in
// localStorage (`local:`) and sessionStorage (`session:`) as JSON, under the key without its area: `local:x` is `localStorage['x']`.
// Only what platform/ calls is here; src/web/wxt-storage.test.ts checks that against the source.

type Area = 'local' | 'session'
type Options<T> = { fallback?: T }
type Listener = (value: unknown, previous: unknown) => void
type Entry = { key: string; value: unknown }

function resolve(key: string): { area: Area; name: string; store: Storage } {
  const split = key.indexOf(':')
  const area = key.slice(0, split)
  if (area !== 'local' && area !== 'session') throw new Error(`Invalid storage area "${area}" in "${key}". Options: local, session`)
  return { area, name: key.slice(split + 1), store: area === 'local' ? localStorage : sessionStorage }
}

// A value that is not JSON (written by something else) counts as nothing stored.
function parse(raw: string | null): unknown {
  if (raw === null) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

const watchers = new Map<string, Set<Listener>>()
let listening = false

function notify(area: Area, name: string, previous: unknown, value: unknown) {
  for (const listener of [...(watchers.get(`${area}:${name}`) ?? [])]) listener(value, previous)
}

// Another tab of the same site wrote: the browser tells this tab through a `storage` event (never for its own writes).
function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  window.addEventListener('storage', (event) => {
    const area: Area | null = event.storageArea === localStorage ? 'local' : event.storageArea === sessionStorage ? 'session' : null
    if (!area) return
    if (event.key === null) {
      // `clear()` in the other tab: every watcher of this area sees its value gone.
      for (const full of [...watchers.keys()]) if (full.startsWith(`${area}:`)) notify(area, full.slice(area.length + 1), null, null)
      return
    }
    notify(area, event.key, parse(event.oldValue), parse(event.newValue))
  })
}

// Writes every pair or none: `setItems` is one write in the extension, and platform/docs.ts relies on that to keep a value and its
// metadata together. A failure (a full quota) puts every key back as it was and throws; watchers hear of the changes only after
// all of them landed, so none sees a value before its pair.
function writeAll(items: Entry[]) {
  const first = new Map<string, { store: Storage; name: string; area: Area; before: string | null }>()
  const last = new Map<string, string | null>()
  try {
    for (const { key, value } of items) {
      const { area, name, store } = resolve(key)
      const full = `${area}:${name}`
      if (!first.has(full)) first.set(full, { store, name, area, before: store.getItem(name) })
      // null and undefined remove the key, as the extension's storage does.
      const after = value === null || value === undefined ? null : JSON.stringify(value)
      if (after === null) store.removeItem(name)
      else store.setItem(name, after)
      last.set(full, after)
    }
  } catch (error) {
    for (const { store, name, before } of first.values()) {
      try {
        if (before === null) store.removeItem(name)
        else store.setItem(name, before)
      } catch {
        // Putting back the old value cannot need more room than it had; nothing more to do if it still fails.
      }
    }
    throw error
  }
  for (const [full, { area, name, before }] of first) {
    const after = last.get(full) ?? null
    if (before !== after) notify(area, name, parse(before), parse(after))
  }
}

const write = (key: string, value: unknown) => writeAll([{ key, value }])

function read<T>(key: string, options?: Options<T>): T | null {
  const { name, store } = resolve(key)
  return (parse(store.getItem(name)) ?? options?.fallback ?? null) as T | null
}

function watch(key: string, listener: Listener): () => void {
  const { area, name } = resolve(key)
  listen()
  const full = `${area}:${name}`
  const set = watchers.get(full) ?? new Set<Listener>()
  set.add(listener)
  watchers.set(full, set)
  return () => {
    set.delete(listener)
    if (set.size === 0) watchers.delete(full)
  }
}

export const storage = {
  getItem: async <T>(key: string, options?: Options<T>): Promise<T | null> => read<T>(key, options),
  getItems: async (keys: string[]): Promise<Entry[]> => keys.map((key) => ({ key, value: read(key) })),
  setItem: async (key: string, value: unknown): Promise<void> => write(key, value),
  setItems: async (items: Entry[]): Promise<void> => writeAll(items),
  removeItem: async (key: string): Promise<void> => write(key, null),
  removeItems: async (keys: string[]): Promise<void> => writeAll(keys.map((key) => ({ key, value: null }))),
  watch: (key: string, listener: Listener): (() => void) => watch(key, listener),
  defineItem<T>(key: string, options?: Options<T>) {
    resolve(key)
    const fallback = (): T | null => options?.fallback ?? null
    return {
      key,
      fallback: fallback(),
      getValue: async (): Promise<T> => read<T>(key, options) as T,
      setValue: async (value: T | null): Promise<void> => write(key, value),
      removeValue: async (): Promise<void> => write(key, null),
      // The fallback stands for "nothing stored", as in the extension's storage.
      watch: (listener: (value: T, previous: T) => void): (() => void) =>
        watch(key, (value, previous) => listener((value ?? fallback()) as T, (previous ?? fallback()) as T)),
    }
  },
}
