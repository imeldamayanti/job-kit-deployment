# Website job-kit (statis)

Folder ini adalah sumber website: HTML, CSS, dan sedikit JS, tanpa dependensi. Web app-nya ada di `web/` dan `src/`; keduanya digabung ke `dist-web/` oleh `npm run build:web`.

## Deploy ke Cloudflare Pages (dikerjakan pemilik akun; tertunda PIC)

Vercel Hobby tidak boleh dipakai komersial, jadi website pindah ke Cloudflare Pages sejak kredit AI berbayar.

1. Bangun dari akar repo: `npm run build:web`. Hasilnya `dist-web/`: halaman website di akarnya dan web app di `dist-web/app/` (dibuka lewat `/app/`). Skrip `scripts/assemble-site.mjs` hanya menyalin berkas yang dilayani website (halaman, CSS, JS runtime, `assets/`, `favicon.png`, `_headers`); tes, SQL, README ini, dan `vercel.json` tidak ikut.
2. Cloudflare dashboard > Workers & Pages > project `job-kit` > unggah **`dist-web/`** sebagai deployment baru (Direct Upload). Jangan unggah `site/`: ia tidak berisi web app.
3. Header (CSP dan lainnya) dibaca dari `_headers`. Blok `/app/*` membawa CSP sendiri (ditambah host gambar Midtrans untuk kode QR); Cloudflare Pages menerapkan semua blok yang cocok dan menggabungkan header yang sama dengan koma, jadi blok itu memakai `! Content-Security-Policy` untuk melepas CSP dari `/*` lebih dulu. URL bersih (`/pasang`, `/harga`) sudah bawaan Cloudflare Pages.
4. Cek respons halaman: `curl -sI https://<alamat-pages>/ | grep -i content-security-policy` harus memuat CSP `/*`, dan `curl -sI https://<alamat-pages>/app/ | grep -i content-security-policy` harus memuat satu CSP dengan `api.midtrans.com`.
5. Setelah header terbukti dipakai, hapus `vercel.json` (belum dihapus: menunggu langkah ini; tes `site.test.ts` yang membandingkan CSP-nya ikut disesuaikan). Cloudflare Pages tidak membaca `.vercelignore`; `npm run build:web` sudah menyalin hanya berkas website ke `dist-web/`, jadi tes, SQL, dan README ini tidak ikut terpublikasi.
6. Skrip Vercel Web Analytics di tiap halaman tidak berfungsi di Cloudflare Pages; ganti atau hapus (keputusan PIC).

## Deploy ke Vercel (cara lama, sampai pindah ke Cloudflare Pages)

1. Push repo ini ke GitHub milikmu (remote `origin` belum ada di salinan ini; tambahkan sendiri).
2. vercel.com > Add New > Project > pilih repo.
3. **Root Directory: `site`**. Framework Preset: **Other**. Build Command dan Output Directory dikosongkan. Deploy.
4. Dashboard proyek > **Analytics** > Enable (Web Analytics). Skrip `/_vercel/insights/script.js` sudah ada di tiap halaman; angka mulai muncul setelah ada kunjungan.
5. Buka alamat `*.vercel.app` dan cek: `/`, `/pasang`, `/harga`, `/privasi`, `/masukan`.
6. Domain sendiri (opsional): Settings > Domains.

Catatan:
- Paket Vercel Hobby hanya untuk pemakaian non-komersial. Cukup selama job-kit gratis; layanan berbayar (Fase 4) perlu Pro. Periksa syarat terbaru di vercel.com sebelum dipakai.
- `.vercelignore` menjaga tes, SQL, dan README ini tidak ikut terpublikasi.
- `vercel.json` memasang CSP (salinan yang sama ada di `_headers` untuk Cloudflare Pages; tes menjaga keduanya sama): hanya sumber sendiri, ditambah `https://*.supabase.co` untuk formulir. Jangan menambah skrip atau gaya inline; CSP akan memblokirnya.

## Halaman admin

`/admin` adalah halaman pribadi (tidak ada di navigasi, `noindex`). Ia memanggil fungsi `admin_stats()` di Supabase yang hanya menjawab email di tabel `admin_users` (`supabase/telemetry.sql`). Tanpa login tidak ada angka yang tampil.

## Sebelum diumumkan

- [ ] Tautan unduhan di `pasang.html` (zip dari `npm run zip:share`, atau Chrome Web Store).
- [ ] Formulir masukan: lihat `supabase/README.md`, lalu isi `config.js`.
- [ ] Kebijakan privasi: tinjau, isi kontak dan masa simpan, hapus label "Draf" setelah ditinjau.
- [ ] Verifikasi klaim analitik tanpa cookie di dokumentasi Vercel.

## Uji lokal

Tidak ada server bawaan. Server statis apa pun yang mendukung URL bersih cocok, misalnya `npx serve site`.
