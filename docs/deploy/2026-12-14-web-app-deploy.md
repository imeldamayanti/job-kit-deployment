# Deploy web app job-kit: rencana dan log

Tanggal: 2026-12-14. Branch: `feat/web-app` (PR #2). Supabase: `dqzfyrrcpjcifaqpuduq` (ap-southeast-1, akun imeldadamayantik; sebelumnya `ktgcjqxoohuvxwvsjhif`). Pages: project `job-kit` di akun Cloudflare `Imeldadamayantik@gmail.com's Account`, `https://job-kit-3rr.pages.dev`. Browser: Chrome Mac "Browser 1", akun Google imeldadamayantik.

## Rencana

1. Bereskan sisa bug di PR: notifikasi saat data akun gagal dibaca setelah ganti akun.
2. Database Supabase: pasang `billing.sql`, nyalakan `pg_cron`, pasang `billing-cron.sql`, pasang `docs.sql`. Cek tabel, fungsi, RLS, dan advisor keamanan.
3. Edge Functions: bundel (`npm run build:functions`) lalu deploy `generate`, `create-payment`, `midtrans-callback`. Set secret yang bukan kunci rahasia lewat dashboard (`SITE_ORIGINS`, `AI_MODEL`, harga, budget, `MIDTRANS_MODE=sandbox`, `EXTENSION_ID`). Kunci rahasia (`AI_API_KEY`, `MIDTRANS_SERVER_KEY`) diisi pemilik sendiri.
4. Auth Supabase: Email OTP aktif, templat memuat `{{ .Token }}`, Site URL dan Redirect URL memuat `https://job-kit-3rr.pages.dev`.
5. Build `npm run build:web`, unggah `dist-web/` sebagai deployment baru project Pages `job-kit` lewat Chrome (cek nama akun dulu).
6. Cek live: semua halaman 200, `/app/` punya tepat satu CSP dengan `api.midtrans.com`, tidak ada error konsol.
7. Uji ujung ke ujung di web: Mulai → masuk (kode OTP diketik pemilik) → isi Profil → cek baris `user_docs` di Supabase (kind, versi, pemilik, RLS) → ubah lagi → versi naik → hapus satu item → tombstone tersimpan.
8. Catat setiap error dan perbaikannya di bawah, commit, push ke PR.

Yang tidak dilakukan Claude: mengetik kata sandi, kunci API, server key, atau kode OTP; membayar; mengganti Midtrans ke production.

## Log error dan perbaikan

| # | Langkah | Error | Penyebab | Perbaikan | Status |
|---|---------|-------|----------|-----------|--------|
| 1 | 1. Bug ganti akun | Web kosong tanpa pemberitahuan kalau unduhan pertama gagal setelah ganti akun | `refreshDocs` di akhir `signIn` tidak melapor saat semua kind versi 0 | Commit f813f4a: notice `failed` + teks "Data akunmu belum bisa dibaca…" | Selesai |
| 2 | 3. Supabase DB | `apply_migration` billing: "confirmation expired" | Konfirmasi MCP kedaluwarsa setelah 10 menit | Jalankan ulang, disetujui | Selesai |
| 3 | 3. Supabase DB | Tabel billing, `user_docs`, `pg_cron` belum ada di project | Baru `sync.sql`/telemetry yang pernah dijalankan | Migration `billing`, `user_docs`, `billing_cron` (pg_cron + 2 job). Cek: `packages` = basic/10800/50, RLS aktif di 10 tabel | Selesai |
| 4 | 3. Supabase DB | Advisor: `admin_stats()` bisa dipanggil user login (SECURITY DEFINER) | Grant default ke `authenticated` | Dicek: fungsi menolak (42501) email yang tidak ada di `admin_users`, jadi aman. Advisor lain (`delete_account`, `ensure_account`, `put_user_doc`) memang untuk user login | Selesai |
| 5 | 4. Edge Functions | Dashboard Supabase di Chrome: "You do not have access to this project" | Project `job-kit` ada di org `imeldamayanti`, Chrome login `imeldadamayantik@gmail.com` | `midtrans-callback` dan `create-payment` dideploy lewat MCP; `generate` dan secrets menunggu `npx supabase login` | Menunggu PIC |
| 6 | 4. Edge Functions | `generate` 404, `midtrans-callback` 500, preflight tanpa `Access-Control-Allow-Origin` | `generate` belum dideploy; secrets (`MIDTRANS_SERVER_KEY`, `SITE_ORIGINS`, dll.) belum diisi | `npm run deploy:functions` + `supabase secrets set` setelah login CLI | Menunggu PIC |
| 7 | 6. Pages | Tidak ada | - | Zip `dist-web` (26 file) diunggah ke project `job-kit` (akun Imeldadamayantik), sukses | Selesai |
| 8 | 7. Cek live | Tidak ada | - | `/`, `/app/`, `/harga`, `/pasang`, `/privasi`, `/masukan`: 200. `/app/` punya 1 CSP dengan host Midtrans. Console bersih. Kode OTP terkirim | Selesai sebagian |
| 9 | 7. E2E web | Tidak ada | - | Login OTP OK. `accounts`: 3 kredit, trial, hangus 2027-12-15; `credit_ledger` +3 trial. Isi Profil → `user_docs` profile v1 (user_id benar), edit → v2 | Selesai |
| 10 | 7. RLS | Tidak ada | - | Anon: `user_docs`, `accounts`, RPC `put_user_doc` ditolak (42501); `packages` terbaca | Selesai |
| 11 | 7. E2E web | Edit sesudah `localStorage.clear()` tidak naik ke server, sesi keluar setelah reload | Efek tes: sesi dan `docMeta` ikut terhapus, owner guard menahan push (sesuai desain) | Login ulang untuk tes tombstone | Menunggu OTP |
| 12 | 4. Edge Functions | `npx supabase login` → `secrets list` 403 | CLI login ke akun `imeldadamayantik` (Chrome), bukan pemilik org `imeldamayanti` | Login ulang CLI dengan akun `imeldamayanti` (`npx supabase logout` lalu `npx supabase login --no-browser`, buka link di browser yang login `imeldamayanti`) | Menunggu PIC |
| 13 | Pindah akun | CLI dan dashboard tidak bisa masuk ke org `imeldamayanti` | Pemilik project lama tidak bisa diakses dari Chrome/CLI | Keputusan PIC: buat ulang di akun `imeldadamayantik`. Project baru `dqzfyrrcpjcifaqpuduq` (Singapore). Project lama dibiarkan | Selesai |
| 14 | 3. SQL (baru) | `supabase db query`: HostedMutationConsentRequiredError | CLI minta konfirmasi untuk mutasi di production | Jalankan ulang dengan `--yes` (disetujui PIC). `sync`, `telemetry`, `billing`, `docs`, `feedback`, `pg_cron`, `billing-cron`: 10 tabel RLS, 13 fungsi, 2 cron, paket basic | Selesai |
| 15 | 4. Functions (baru) | `secrets set`/`functions deploy`: konfirmasi yang sama | Sama | `--yes`. 6 secrets non-rahasia diisi; `generate`, `create-payment` (verify_jwt) dan `midtrans-callback` (tanpa JWT) aktif. Preflight dari Pages: 204 + `Access-Control-Allow-Origin` benar | Selesai |
| 16 | 5. Auth (baru) | Template email bawaan hanya berisi link, tidak bisa diubah | Supabase mewajibkan custom SMTP untuk mengedit template | Site URL diisi. SMTP Gmail diisi (host, port 587, username, pengirim). Chrome mengisi kolom password dengan password tersimpan lain; sudah dikosongkan. PIC mengisi App Password Gmail. Template "Magic link or OTP" dan "Confirm sign up" diganti jadi berisi `{{ .Token }}` (subjek "Kode masuk job-kit") | Selesai |
| 17 | 6. Pages (baru) | Tidak ada | - | Build dengan URL/key baru, deploy ulang; `config.js` live menunjuk ke `dqzfyrrcpjcifaqpuduq` | Selesai |
| 18 | Secrets rahasia | `midtrans-callback` 500 | `MIDTRANS_SERVER_KEY`, `AI_BASE_URL`, `AI_API_KEY` belum ada; `EXTENSION_ID` belum ada (ekstensi belum terbit) | PIC isi sendiri. `AI_BASE_URL` dan `AI_API_KEY` diisi lewat dashboard (Edge Functions > Secrets) karena perintah CLI tidak bisa diedit dari tombol Run; percobaan pertama sempat menyimpan nilai contoh `...`, lalu ditimpa. `MIDTRANS_SERVER_KEY` ditunda (akun Midtrans perlu verifikasi); `EXTENSION_ID` menunggu ekstensi terbit | AI selesai, Midtrans menunggu PIC |
| 19 | 7. E2E login (baru) | "Ada masalah di server" saat Kirim kode; auth log: `535 5.7.8 Username and Password not accepted` | Password SMTP yang tersimpan pertama kali bukan App Password yang valid | PIC menyimpan ulang App Password 16 karakter. Kirim kode berhasil, PIC masuk dengan kode dari email | Selesai |
| 20 | 7. E2E data (baru) | Tidak ada | - | `auth.users` 1 akun terkonfirmasi; `accounts` 3 kredit, kedaluwarsa 2027-12-15; `credit_ledger` +3 `trial`. Profil: v1 (nama depan), v3 (tambah pendidikan), v4 (hapus pendidikan: `education` kosong, `stamps.education` terisi). Data uji dikosongkan lagi | Selesai |
| 21 | 7. RLS (baru) | Tidak ada | - | Anon: `user_docs`, `accounts`, `credit_ledger` dan RPC `put_user_doc` ditolak (42501); `packages` terbaca (basic, 10800, 50) | Selesai |
| 22 | 7. E2E generate (baru) | Tidak ada | - | `generate` kind `score` dari web (1 lowongan uji): 200, skor 88, `deepseek-v4.1-flash`, 703/142 token, biaya $0.000381. `generations` status `done`; `credit_ledger` -1 `generate`; `accounts.credits` 3 → 2 | Selesai |
| 23 | Audit alur user | Kredit percobaan bisa didapat ulang dengan hapus akun lalu daftar lagi dengan email sama; batas 30/hari ikut jebol | `accounts` terhapus (cascade), jadi tidak ada jejak trial | Tabel `trial_grants` (hash SHA-256 email ternormalisasi: huruf kecil, tanpa +tag, Gmail tanpa titik) yang tidak ikut terhapus; batas harian dihitung dari sini. Backfill 1 akun lama. Privasi dan Harga diperbarui | Selesai |
| 24 | Audit alur user | Budget AI $5 global bisa dihabiskan akun percobaan, lalu pembeli ikut terblokir | `ai_guard` menjumlah semua pengguna | Akun yang belum pernah membeli berhenti di 30% budget (`budget-free`, pesan sendiri); pembeli tetap jalan sampai 100% | Selesai |
| 25 | Audit alur user | Refund mengembalikan kredit tapi biaya AI tetap keluar; bisa diulang 30x/jam | Tidak ada batas untuk panggilan gagal | `ai_guard` menolak (`refund-limit`) setelah 3 refund dalam 1 jam per pengguna. Pesan batas per jam diganti jadi "Coba lagi dalam satu jam" | Selesai |
| 26 | Deploy fix 23-25 | Wrangler CLI login ke akun lain | - | `billing.sql` diterapkan (`--yes`), `generate` di-deploy ulang, web di-upload lewat Chrome ke akun Imeldadamayantik. Live: `generate` tanpa kredit menjawab 402 `insufficient` (guard lolos) | Selesai |
| 27 | Audit alur user | `generate` saat kredit tidak cukup menjawab `credits: null`, saldo di layar tidak berubah | Project baru tidak lagi memberi izin tabel ke `service_role`; pembacaan `accounts` ditolak | `grant select on public.accounts to service_role` di `billing.sql` dan di project. Live: 402 `insufficient` dengan `credits: 0` | Selesai |
| 28 | Persiapan peluncuran (Threads) | - | Keputusan PIC: 20 kredit gratis per akun baru | `ensure_account` memberi 20 kredit (sekali per email, maks. 30 akun/hari). Teks login dan Harga diganti. SQL diterapkan, web di-upload ulang; live memuat "20 kredit". Akun lama tetap dengan kredit yang sudah ada | Selesai |
