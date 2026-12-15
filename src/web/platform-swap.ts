import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Plugin } from 'vite'

// The web build runs the options UI as it is, with the pieces that talk to the browser extension replaced: when an import
// resolves to src/platform/<name>.ts and src/web/platform/<name>.ts exists, that file is used instead. A web file must not import
// its platform twin by path: the swap would hand it its own file back.
export function swappedPlatformPath(root: string, id: string): string | null {
  if (id.includes('?') || dirname(id) !== join(root, 'src', 'platform') || !id.endsWith('.ts')) return null
  const web = join(root, 'src', 'web', 'platform', basename(id))
  return existsSync(web) ? web : null
}

export function platformSwap(root: string): Plugin {
  return {
    name: 'job-kit:platform-swap',
    // Before Vite's own resolver, which would settle every relative import first and leave this hook nothing to see.
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!resolved || resolved.external) return null
      const swapped = swappedPlatformPath(root, resolved.id)
      return swapped ? { ...resolved, id: swapped } : null
    },
  }
}
