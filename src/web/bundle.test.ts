import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const out = join(root, 'dist-web')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]))
}

let files: string[] = []

// A real build: the bundle is what ships, so this reads the files it wrote. The build takes tens of seconds.
beforeAll(() => {
  execSync('npm run build:web', { cwd: root, stdio: 'pipe' })
  files = walk(out)
}, 300_000)

const scripts = () => files.filter((file) => file.endsWith('.js') || file.endsWith('.mjs'))

describe('npm run build:web', () => {
  it('writes the app at dist-web/app/index.html, with its scripts under /app/', () => {
    expect(existsSync(join(out, 'app', 'index.html'))).toBe(true)
    const html = readFileSync(join(out, 'app', 'index.html'), 'utf8')
    expect(html).toMatch(/src="\/app\/assets\/[^"]+\.js"/)
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/) // the site's CSP allows no inline script
  })

  it('has the website beside the app', () => {
    for (const name of ['index.html', 'pasang.html', 'style.css', 'favicon.png', '_headers', 'config.js']) expect(existsSync(join(out, name)), name).toBe(true)
    expect(existsSync(join(out, 'assets', 'icon-128.png'))).toBe(true)
  })

  it('has no secret and no extension API in any script', () => {
    expect(scripts().length).toBeGreaterThan(0)
    for (const file of scripts()) {
      const text = readFileSync(file, 'utf8')
      for (const forbidden of ['service_role', 'sb_secret_', 'MIDTRANS_SERVER_KEY', 'chrome.runtime']) expect(text.includes(forbidden), `${forbidden} in ${relative(out, file)}`).toBe(false)
    }
  })

  it('does not ship tests, notes, deploy config, or the sql', () => {
    const names = files.map((file) => relative(out, file))
    expect(names.filter((name) => /\.test\.ts$|\.d\.ts$|(^|\/)README\.md$|(^|\/)vercel\.json$|\.sql$|(^|\/)supabase\//.test(name))).toEqual([])
  })

  it('builds in server mode: the account and sync code is in, the own-key provider code is not', () => {
    const text = scripts().map((file) => readFileSync(file, 'utf8')).join('\n')
    expect(text).toContain('user_docs')
    expect(text).not.toContain('api.anthropic.com')
  })
})
