import { join } from 'node:path'
import type { Plugin } from 'vite'
import { describe, expect, it } from 'vitest'
import { platformSwap, swappedPlatformPath } from './platform-swap'

const root = join(__dirname, '..', '..')
const platform = (name: string) => join(root, 'src', 'platform', name)
const web = (name: string) => join(root, 'src', 'web', 'platform', name)

describe('swappedPlatformPath', () => {
  it('points src/platform/permissions.ts at src/web/platform/permissions.ts', () => {
    expect(swappedPlatformPath(root, platform('permissions.ts'))).toBe(web('permissions.ts'))
  })

  it('leaves a platform file without a web version alone', () => {
    expect(swappedPlatformPath(root, platform('account.ts'))).toBeNull()
  })

  it('leaves files outside src/platform alone, the web versions included', () => {
    expect(swappedPlatformPath(root, join(root, 'src', 'core', 'build.ts'))).toBeNull()
    expect(swappedPlatformPath(root, web('permissions.ts'))).toBeNull()
  })

  it('leaves an import with a query such as ?url alone', () => {
    expect(swappedPlatformPath(root, `${platform('permissions.ts')}?x`)).toBeNull()
  })
})

describe('platformSwap plugin', () => {
  // The plugin asks Vite to resolve normally first (skipSelf), then swaps the answer.
  const resolveWith = async (resolved: { id: string } | null, source = './permissions') => {
    const plugin = platformSwap(root) as Plugin & { resolveId: (this: unknown, source: string, importer: string, options: object) => Promise<unknown> }
    const calls: unknown[] = []
    const context = { resolve: async (...args: unknown[]) => (calls.push(args), resolved) }
    const result = await plugin.resolveId.call(context, source, join(root, 'src', 'platform', 'sync.ts'), {})
    return { result, calls, plugin }
  }

  it('runs before Vite resolves, so it sees every import first', () => {
    expect(platformSwap(root).enforce).toBe('pre')
  })

  it('swaps src/platform/permissions.ts for the web version', async () => {
    const { result, calls } = await resolveWith({ id: platform('permissions.ts') })
    expect(result).toMatchObject({ id: web('permissions.ts') })
    expect(calls).toHaveLength(1)
    expect((calls[0] as unknown[])[2]).toMatchObject({ skipSelf: true })
  })

  it('does not change src/platform/account.ts', async () => {
    expect((await resolveWith({ id: platform('account.ts') }, './account')).result).toBeNull()
  })

  it('does nothing for an import that does not resolve', async () => {
    expect((await resolveWith(null, 'nowhere')).result).toBeNull()
  })
})
