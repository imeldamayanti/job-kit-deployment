// @vitest-environment node
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = __dirname
const pages = readdirSync(dir).filter((f) => f.endsWith('.html'))
const read = (f: string) => readFileSync(join(dir, f), 'utf8')

describe('static site', () => {
  it('has the pages the plan asks for', () => {
    expect(pages.sort()).toEqual(['admin.html', 'harga.html', 'index.html', 'kontak.html', 'masukan.html', 'pasang.html', 'privasi.html', 'syarat.html'])
  })

  it('keeps the admin page out of search results and out of the public navigation', () => {
    expect(read('admin.html')).toContain('noindex')
    for (const page of pages.filter((p) => p !== 'admin.html')) expect(read(page)).not.toContain('/admin')
  })

  it.each(pages)('%s is a complete Indonesian page with a title and viewport', (page) => {
    const html = read(page)
    expect(html).toContain('<html lang="id">')
    expect(html).toMatch(/<title>[^<]{5,}<\/title>/)
    expect(html).toContain('name="viewport"')
    expect(html).toContain('name="description"')
  })

  it.each(pages)('%s links only to files and pages that exist', (page) => {
    const hrefs = [...read(page).matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]!)
    // /app/ is the web app, built into dist-web/app by `npm run build:web`; it is not a file of site/.
    for (const href of hrefs.filter((h) => h.startsWith('/') && !h.startsWith('/_vercel') && h !== '/app/')) {
      const path = href === '/' ? 'index.html' : href.slice(1)
      expect(existsSync(join(dir, path)) || existsSync(join(dir, `${path}.html`)), `${page} -> ${href}`).toBe(true)
    }
  })

  it('privacy page says what Lowongan sends and that the extension has no telemetry', () => {
    const html = read('privasi.html')
    expect(html).toContain('role incaran dan lokasi')
    expect(html).toContain('telemetri <b>mati secara bawaan</b>')
    expect(html).toContain('Draf.')
    expect(html).toContain('Supabase')
  })

  it('privacy page describes the account, the AI server, and Midtrans instead of the old no-account text', () => {
    const html = read('privasi.html')
    expect(html).not.toContain('tidak memakai akun')
    expect(html).not.toContain('belum tersedia di versi ini')
    expect(html).toContain('Midtrans')
    expect(html).toContain('penyedia AI')
  })

  it('privacy page is honest about what survives account deletion', () => {
    const html = read('privasi.html')
    expect(html).not.toContain('semua data online')
    expect(html).not.toContain('tanpa pengenal')
    expect(html).toContain('pembukuan')
    expect(html).toContain('tidak lagi terkait dengan akunmu')
    expect(html).toContain('Midtrans menyimpan alamat email pembayar pada tiap transaksinya')
  })

  it('privacy page names the AI recipient neutrally and lists what is sent, as the code sends it', () => {
    const html = read('privasi.html')
    expect(html).not.toContain('DeepSeek')
    expect(html).toContain('penyedia AI pihak ketiga')
    for (const text of ['role incaran, level, skill', 'lokasi dan tipe kerja', 'butir deskripsi pengalaman', 'jenjang dan jurusan', 'teks lowongan']) {
      expect(html, text).toContain(text)
    }
  })

  it('privacy page does not call the account optional or say all data lives only in the browser', () => {
    const html = read('privasi.html')
    expect(html).not.toContain('Akun dan sinkron (opsional')
    expect(html).not.toContain('Karena data hanya ada di browsermu')
    expect(html).not.toContain('Sinkron antar perangkat (opsional')
  })

  it('privacy page says the data is on the server, readable by the account only, and not end-to-end encrypted', () => {
    const html = read('privasi.html')
    expect(html).toContain('<h2>Penyimpanan data</h2>')
    expect(html).toContain(
      'Kalau kamu masuk, profil, preferensi kerja, lowongan, lamaran, CV, dan suratmu disimpan di Supabase (server di Singapura) supaya sama di web dan extension. Hanya akunmu yang bisa membacanya (Row Level Security), tetapi data ini tidak terenkripsi ujung ke ujung. Extension menyimpan salinannya di browser supaya autofill tetap jalan saat offline. Web app juga menyimpan salinan di browser selama kamu masuk. Hapus akun menghapus semuanya dari server.',
    )
    // The earlier text: everything stays in the browser, or is encrypted with a separate sync password the server cannot read.
    for (const stale of ['Yang tetap di browsermu', 'Yang tetap di browser ini', 'Disimpan lokal', 'kata sandi sinkron', 'dienkripsi di browsermu', 'tidak bisa membaca isinya', 'Data di browsermu yang terhapus']) {
      expect(html, stale).not.toContain(stale)
    }
    expect(html).not.toMatch(/hanya (ada )?di browser/i)
  })

  it('privacy page says Hapus semua and Import replace act on the account', () => {
    expect(read('privasi.html')).toContain('di akunmu, jadi hilang juga di semua perangkat')
  })

  it('landing page links to the web app, and no longer says the data only lives in this browser', () => {
    const html = read('index.html')
    expect(html).toContain('href="/app/"')
    expect(html).not.toMatch(/hanya ada di browser/i)
    expect(html).not.toContain('tetap di browsermu')
    expect(html).not.toContain('Profilmu tersimpan di browser ini')
  })

  it('price page links to the web app', () => {
    expect(read('harga.html')).toContain('href="/app/"')
  })

  it('price page states the package, the all-in price, non-cash-out credits, and the 1 year expiry', () => {
    const html = read('harga.html')
    for (const text of ['Rp20.000', '50 kredit', 'sudah termasuk semua biaya', 'tidak bisa diuangkan', '1 tahun']) {
      expect(html, text).toContain(text)
    }
    expect(html.toLowerCase()).not.toContain('admin')
  })

  it('links the price page from every public page', () => {
    for (const page of pages.filter((p) => p !== 'admin.html')) expect(read(page), page).toContain('href="/harga"')
  })

  it('_headers carries the same CSP as vercel.json', () => {
    const config = JSON.parse(read('vercel.json'))
    const csp: string = config.headers[0].headers.find((h: { key: string }) => h.key === 'Content-Security-Policy').value
    const headers = read('_headers')
    expect(headers).toMatch(/^\/\*$/m)
    expect(headers).toContain(`Content-Security-Policy: ${csp}`)
    expect(headers).toContain('X-Content-Type-Options: nosniff')
    expect(headers).toContain('X-Frame-Options: DENY')
  })

  it('_headers gives /app/* its own CSP that also allows the Midtrans QR images, and detaches the one from /*', () => {
    const headers = read('_headers')
    const blocks = Object.fromEntries(
      headers
        .split(/\n(?=\S)/)
        .map((block) => block.split('\n').filter((line) => line.trim() !== ''))
        .map(([pattern, ...lines]) => [pattern!.trim(), lines.map((line) => line.trim())]),
    )
    const all = blocks['/*']!
    const app = blocks['/app/*']!
    expect(app).toBeDefined()
    const csp = (lines: string[]) => lines.find((line) => line.startsWith('Content-Security-Policy: '))!.slice('Content-Security-Policy: '.length)
    expect(csp(app)).toBe(csp(all).replace("img-src 'self' data:", "img-src 'self' data: https://api.midtrans.com https://api.sandbox.midtrans.com"))
    expect(csp(all)).not.toContain('midtrans')
    // Cloudflare applies every matching block and joins a repeated header with a comma, which browsers read as two policies
    // (their intersection): without the detach the Midtrans hosts would still be blocked. The detach must come after /*.
    expect(headers.indexOf('/app/*')).toBeGreaterThan(headers.indexOf('/*\n'))
    expect(app.indexOf('! Content-Security-Policy')).toBeGreaterThanOrEqual(0)
    expect(app.indexOf('! Content-Security-Policy')).toBeLessThan(app.findIndex((line) => line.startsWith('Content-Security-Policy: ')))
  })

  it('loads no third-party script besides Vercel analytics', () => {
    for (const page of pages) {
      const srcs = [...read(page).matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!)
      for (const src of srcs) expect(src.startsWith('/'), `${page}: ${src}`).toBe(true)
    }
  })

  it('ships only a public Supabase key, or none yet', async () => {
    const { SUPABASE } = await import('./config.js')
    const { isPublicKey } = await import('./feedback-core.js')
    expect(SUPABASE.url === '' || /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(SUPABASE.url)).toBe(true)
    expect(SUPABASE.key === '' || isPublicKey(SUPABASE.key)).toBe(true)
  })

  it('has the feedback table script: insert-only for anon, RLS on, no select policy', () => {
    const sql = readFileSync(join(dir, 'supabase/feedback.sql'), 'utf8')
    expect(sql).toContain('enable row level security')
    expect(sql).toMatch(/for insert\s+to anon/)
    expect(sql).not.toMatch(/for (select|update|delete|all)/i)
    expect(sql).toContain('grant insert on public.feedback to anon')
  })

  it('vercel.json: clean URLs and a CSP that allows only itself plus Supabase', () => {
    const config = JSON.parse(read('vercel.json'))
    expect(config.cleanUrls).toBe(true)
    const headers = Object.fromEntries(config.headers[0].headers.map((h: { key: string; value: string }) => [h.key, h.value]))
    const csp: string = headers['Content-Security-Policy']
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self'")
    expect(csp).toMatch(/connect-src 'self' https:\/\/\*\.supabase\.co/)
    expect(csp).not.toContain('unsafe-inline')
    expect(csp).toContain("frame-ancestors 'none'")
  })

  it.each(pages)('%s has no inline style or script, so the CSP does not break it', (page) => {
    const html = read(page)
    expect(html).not.toMatch(/\sstyle="/)
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>/)
    expect(html).not.toMatch(/\son[a-z]+="/)
  })

  it('keeps tests, SQL and docs out of the deploy', () => {
    const ignore = read('.vercelignore').split('\n')
    for (const entry of ['*.test.ts', '*.d.ts', 'supabase', 'README.md']) expect(ignore).toContain(entry)
  })
})
