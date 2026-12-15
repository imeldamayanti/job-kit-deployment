import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { platformSwap } from '../src/web/platform-swap.ts'

// The options page of the extension, built as a website at /app/. Same UI code; what the extension provides
// (storage, the browser API, platform/*.ts) is swapped for web versions. `npm run dev:web`, `npm run build:web`.
const root = fileURLToPath(new URL('..', import.meta.url))
const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))

export default defineConfig({
  root: at('web'),
  base: '/app/',
  plugins: [react(), tailwindcss(), platformSwap(root)],
  resolve: {
    alias: [
      { find: 'wxt/utils/storage', replacement: at('src/web/wxt-storage.ts') },
      { find: 'wxt/browser', replacement: at('src/web/wxt-browser.ts') },
    ],
  },
  // The server build: accounts, credits, and the documents kept in user_docs (src/core/build.ts).
  define: { 'import.meta.env.WXT_AI_MODE': JSON.stringify('server') },
  build: {
    outDir: at('dist-web/app'),
    emptyOutDir: true,
  },
  server: { fs: { allow: [root] } },
})
