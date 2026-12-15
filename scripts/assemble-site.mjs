// Puts the website (site/) next to the web app (dist-web/app, written by `vite build`), so dist-web/ is the whole deploy.
// Only what the website serves is copied: the pages, the stylesheet, the images, the headers, and the runtime scripts.
// Tests, type files, README, SQL, and vercel.json stay out.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const site = join(root, 'site')
const out = join(root, 'dist-web')

const FILES = ['style.css', 'favicon.png', '_headers', 'admin.js', 'admin-core.js', 'config.js', 'feedback.js', 'feedback-core.js']

if (!existsSync(join(out, 'app', 'index.html'))) throw new Error('dist-web/app is missing: run `vite build --config web/vite.config.ts` first')

// A copy from an earlier run must not outlive the page it came from; only the app (just built) is kept.
for (const name of readdirSync(out)) if (name !== 'app') rmSync(join(out, name), { recursive: true, force: true })

const pages = readdirSync(site).filter((name) => name.endsWith('.html'))
for (const name of [...pages, ...FILES]) cpSync(join(site, name), join(out, name))
mkdirSync(join(out, 'assets'), { recursive: true })
cpSync(join(site, 'assets'), join(out, 'assets'), { recursive: true })

console.log(`dist-web: ${pages.length} pages, ${FILES.length} files, assets/, app/`)
