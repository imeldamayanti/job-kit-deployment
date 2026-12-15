# Laporan job-kit web app — 15 Desember 2026

Isi laporan:

1. Dokumentasi sistem
2. Test dan perbaikannya
3. Keamanan: apakah sistem bisa di-bypass atau di-hack
4. Panduan pakai untuk pengguna (step by step)

Kondisi saat laporan ditulis:

- Branch: `feat/web-app` (PR https://github.com/imeldamayanti/job-kit-deployment/pull/2)
- Commit terakhir sebelum laporan: `493c4ee`
- Situs live: https://job-kit-3rr.pages.dev

---

## 1. Dokumentasi

### 1.1 Gambaran umum

job-kit membantu orang melamar kerja:

- isi profil sekali;
- kumpulkan lowongan dan beri nilai kecocokan dengan AI;
- buat CV dan surat lamaran yang disesuaikan per lowongan dengan AI;
- lacak status lamaran;
- (opsional) isi form lamaran otomatis lewat extension Chrome.

Data tersimpan per akun, dan sama di web maupun extension.

| Bagian | Teknologi | Lokasi |
|---|---|---|
| Situs publik (Beranda, Cara pasang, Harga, Privasi, Syarat, Kontak, Masukan) | HTML statis | `site/` → Cloudflare Pages `job-kit-3rr.pages.dev` |
| Web app (Profile, Lowongan, Lamaran, Data, Akun) | React; halaman options extension yang dibuild untuk web | `src/entrypoints/options/`, build `npm run build:web` → `dist-web/` → `/app/` |
| Extension Chrome | WXT + React | `src/`; zip dikirim manual (versi uji) |
| Database + login | Supabase, project `dqzfyrrcpjcifaqpuduq` (Singapore) | `supabase/*.sql` |
| Server AI dan pembayaran | Supabase Edge Functions `generate`, `create-payment`, `midtrans-callback` | Sumber di `src/server/` dan `supabase/functions-src/`; bundle di `supabase/functions/` |
| Email kode masuk | SMTP Gmail (App Password) lewat Supabase Auth | Dashboard Supabase > Auth |
| Pembayaran | Midtrans QRIS | **Belum aktif**, menunggu verifikasi akun |

### 1.2 Alur data

1. **Masuk.** Pengguna mengetik email, Supabase mengirim kode 6 digit, dan sesi tersimpan di browser.
2. **Simpan data.** Profil, lowongan, lamaran, CV, dan surat disimpan di tabel `user_docs` lewat fungsi `put_user_doc`. Setiap simpanan diberi nomor versi, jadi web dan extension selalu sama.
3. **Pakai AI.** Browser memanggil `generate` dengan token login. Server lalu:
   1. memeriksa token ke Supabase Auth;
   2. menjalankan `ai_guard`, yang menolak bila budget habis, panggilan lebih dari 30 per jam, atau sudah 3 refund per jam;
   3. memotong kredit di muka lewat `reserve_credits`;
   4. memanggil model AI (`AI_MODEL`); kunci `AI_API_KEY` hanya ada di server;
   5. mengecek hasil terhadap profil supaya tidak ada fakta karangan;
   6. menjalankan `settle_generation`: kredit tetap terpotong bila sukses, dikembalikan bila gagal.
4. **Cron otomatis.**
   - `reap-reserved`, tiap 5 menit: mengembalikan kredit yang tertahan lebih dari 10 menit.
   - `expire-credits`, tiap hari 00:15 WIB: menghanguskan saldo yang sudah lewat 1 tahun.

### 1.3 Aturan kredit dan harga

| Aturan | Nilai | Diatur di |
|---|---|---|
| Kredit gratis | 20 kredit, hanya untuk **20 pendaftar pertama** dengan email Gmail, Yahoo, Outlook/Hotmail, atau iCloud (total, bukan per hari). Satu email hanya sekali, walau akun dihapus lalu daftar ulang | `supabase/billing.sql` → `ensure_account`: `v_trial_credits`, `v_trial_quota` |
| Paket | `basic`: Rp20.000 = 50 kredit | Tabel `packages`; `src/core/account/access.ts` (`PACKAGE`) |
| Biaya | 1 CV = 1 kredit, 1 surat = 1 kredit, nilai 10 lowongan = 1 kredit | `src/core/generate/protocol.ts` (`CREDIT_COST`) |
| Masa berlaku | 1 tahun sejak pembelian atau trial terakhir | `apply_payment`, `ensure_account` |
| Budget AI | `MONTHLY_AI_BUDGET_USD` per bulan (sekarang $5). Akun yang belum pernah membeli berhenti di 30% budget | Secret Edge Function + `ai_guard` |
| Tombol Beli kredit | Membuka jendela "segera hadir" selama `PAYMENTS_OPEN = false` | `src/core/account/access.ts` |

Membuka putaran kredit gratis baru: naikkan `v_trial_quota` (misalnya ke 40) di `billing.sql`, lalu jalankan ulang file SQL itu.

### 1.4 Secrets di Edge Functions

| Secret | Status |
|---|---|
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | Terisi |
| `MONTHLY_AI_BUDGET_USD`, `RATE_LIMIT_PER_HOUR` | Terisi |
| `SITE_ORIGINS` | Terisi |
| `MIDTRANS_MODE` | Terisi |
| `MIDTRANS_SERVER_KEY` | Belum diisi |
| `EXTENSION_ID` | Belum diisi, menunggu extension terbit |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Diisi otomatis oleh Supabase |

**Kunci AI tidak pernah dibagikan ke pengguna.** Kunci itu hanya ada di server. Browser hanya memegang *publishable key*, yang memang dirancang untuk publik.

### 1.5 Cara deploy

| Apa | Perintah / langkah |
|---|---|
| SQL | `npx supabase db query --remote=dqzfyrrcpjcifaqpuduq --yes -f supabase/billing.sql` |
| Edge Functions | `npm run deploy:functions` |
| Web | Lihat langkah di bawah |

Deploy web (±10 menit):

1. Jalankan `npm run build:web`.
2. Zip isi folder `dist-web/`.
3. Buka Cloudflare Pages, akun **Imeldadamayantik**, project `job-kit`, lalu Create deployment.
4. Upload zip-nya.
5. Reload halaman yang sudah terbuka supaya versi baru termuat.

Wrangler CLI tidak dipakai karena login ke akun Cloudflare yang lain.

### 1.6 Saat Midtrans sudah terverifikasi (±30 menit)

1. Isi `MIDTRANS_SERVER_KEY` sendiri di Supabase > Edge Functions > Secrets.
2. Ubah `PAYMENTS_OPEN = true` di `src/core/account/access.ts`.
3. Jalankan `npm run build:web`, lalu upload ke Cloudflare (lihat 1.5).
4. Isi Notification URL di dashboard Midtrans: `https://dqzfyrrcpjcifaqpuduq.supabase.co/functions/v1/midtrans-callback`.
5. Uji satu pembayaran sandbox. Saldo harus naik 50, dan `credit_ledger` harus mencatat `purchase`.

### 1.7 Cek kesehatan dari SQL

```sql
-- kuota kredit gratis terpakai (maks. 20)
select count(*) filter (where in_quota) as terpakai from trial_grants;
-- biaya AI bulan ini
select sum(cost_usd) from generations where created_at >= date_trunc('month', now());
-- refund per alasan (lonjakan 'fallback' = tanda penyalahgunaan, lihat 3.2 H1)
select refund_reason, count(*) from generations where status = 'refunded' group by 1;
-- saldo harus sama dengan jumlah ledger (hasil kosong = sehat)
select a.user_id from accounts a left join credit_ledger l using (user_id)
 group by a.user_id, a.credits having a.credits <> coalesce(sum(l.delta), 0);
```

Log lengkap error dan perbaikan selama deploy (30 baris) ada di [docs/deploy/2026-12-14-web-app-deploy.md](../deploy/2026-12-14-web-app-deploy.md).

---

## 2. Test dan perbaikannya

### 2.1 Hasil test terakhir (15 Des 2026)

| Jenis | Hasil |
|---|---|
| Unit, komponen, dan DB (vitest, PGlite) | 173 file: **2393 lolos**, 0 gagal, 7 dilewati (setelah perbaikan 2.2, H1, dan M2) |
| Typecheck (`npm run typecheck`) | Bersih |
| Situs publik | 57/57 lolos |
| Uji live di production | Semua berjalan: login kode email, simpan profil, generate skor + potong kredit, modal Beli kredit "segera hadir" |

### 2.2 Perbaikan di laporan ini

| Masalah | Penyebab | Perbaikan |
|---|---|---|
| Test `sample-applications` gagal: "expected 4, got 5" | Test menghitung "lamaran tanpa balasan 14 hari" dari tanggal **hari ini**. Makin lama, lamaran ke-5 ikut lewat 14 hari | Hitung dari `exportedAt` milik dump contoh, bukan `Date.now()` (`src/core/data/sample-applications.test.ts`) |

### 2.3 Ringkasan error dan perbaikan selama deploy

Rincian ada di log deploy.

| # | Error | Perbaikan |
|---|---|---|
| 1 | Kode email tidak terkirim (`535 Username and Password not accepted`) | Ganti ke App Password Gmail 16 karakter |
| 2 | `generate` menjawab 401 Invalid JWT dari web | Token diperiksa ke Supabase Auth, bukan didekode sendiri |
| 3 | Trial bisa didapat ulang dengan hapus akun lalu daftar lagi | Tabel `trial_grants` (hash email) yang tidak ikut terhapus |
| 4 | Akun percobaan bisa menghabiskan budget AI milik pembeli | Akun gratis berhenti di 30% budget |
| 5 | Refund bisa diulang tanpa batas, padahal biaya AI tetap keluar | Batas 3 refund per jam |
| 6 | Saldo tampil `null` saat kredit kurang | `grant select on accounts to service_role` |
| 7 | Beli kredit error "Kode QR belum bisa dibuat" | `PAYMENTS_OPEN = false` → jendela "segera hadir" |
| 8 | Harga tersebar di 20+ file | Semua diganti ke Rp20.000 / 50 kredit; seed SQL jadi upsert |

---

## 3. Keamanan: bisa di-bypass atau tidak?

**Kesimpulan:** tidak ditemukan celah kritis. Orang lain **tidak bisa**:

- membaca data pengguna lain;
- menambah saldo sendiri;
- memalsukan pembayaran;
- mencuri kunci AI.

Ditemukan **1 celah tinggi** dan **3 sedang**. Kerugiannya dibatasi budget AI bulanan, jadi tagihan tidak bisa membengkak. Yang bisa terganggu adalah pengguna gratis lain, karena budget gratis habis lebih cepat. Rincian di 3.2.

Cara memeriksa:

1. **Uji live ke production** dengan *publishable key* dan sesi login sendiri. Isinya hanya percobaan baca dan panggilan yang memang harus ditolak; tidak ada data yang diubah.
2. **Cek izin langsung di database**: `has_table_privilege`, `has_function_privilege`, dan policy RLS.
3. **Review kode** oleh reviewer keamanan terpisah.

### 3.1 Yang sudah terbukti aman

| Percobaan serangan | Hasil live |
|---|---|
| Tanpa login: baca `accounts`, `trial_grants`, `user_docs`, `feedback` | Ditolak 401 (`42501 permission denied`) |
| Tanpa login: panggil `reserve_credits` dengan biaya −100 (supaya saldo bertambah) | Ditolak 401 |
| Tanpa login: panggil `apply_payment` (menandai pembayaran lunas sendiri) | Ditolak 401 |
| Tanpa login: tulis `accounts` dengan `credits: 9999` | Ditolak 401 |
| Login: baca saldo, ledger, lamaran, dan dokumen milik user lain | 0 baris (RLS hanya memberi baris sendiri)¹ |
| Login: baca `trial_grants`, `admin_users`, `feedback`, `event_counts` | Ditolak 403 |
| Login: tulis atau ubah `accounts`, `credit_ledger`, `purchases`, `generations` | Tidak punya izin INSERT/UPDATE/DELETE (dicek di database) |
| Login: panggil fungsi kredit dan pembayaran (`reserve_credits`, `settle_generation`, `apply_payment`, `create_purchase`, `ai_guard`) | Tidak punya izin EXECUTE; hanya server (`service_role`) yang boleh |
| `generate` tanpa token, dengan token palsu, atau dengan publishable key sebagai token | Semua 401 |
| `midtrans-callback` dengan tanda tangan palsu | 401 "Invalid signature" |
| Panggil `generate` dari situs lain (CORS dari `evil.com`) | Browser tidak diberi izin; hanya `job-kit-3rr.pages.dev` yang boleh |
| Kunci rahasia di bundle web atau repo | Tidak ada. Hanya publishable key; `.env.local` tidak ikut git |

¹ Saat diuji baru ada 1 akun, jadi angka 0 baris saja belum cukup. Jaminannya datang dari policy RLS `auth.uid() = user_id`, yang sudah dicek di database.

Dari review kode, yang juga terbukti aman:

- **Pemotongan kredit:** biaya ditentukan server, saldo dikunci per baris (tidak bisa minus), dan biaya ≤ 0 ditolak.
- **Kredit gratis tidak bisa diulang.**
  - Hash email (huruf kecil, tanpa `+tag`, Gmail tanpa titik) tidak ikut terhapus saat akun dihapus.
  - Ada kunci supaya 20 pendaftar serentak tidak lolos lebih dari kuota.
- **Pembayaran:**
  - harga diambil dari database, bukan dari browser;
  - jumlah bayar harus sama dengan harga;
  - callback yang dikirim ulang tidak menambah kredit dua kali.
- **AI:** model, batas token, dan input maksimal (60 ribu karakter) diatur di server.
- **Fungsi database:** semua fungsi `SECURITY DEFINER` memakai `search_path = ''`.

### 3.2 Celah yang ditemukan

#### H1 — Tinggi: CV "fallback" gratis

- **Celahnya.** Bila satu pengalaman kerja dikirim dengan deskripsi kosong, AI menulis 0 poin untuk pengalaman itu. Server menganggap hasilnya *fallback* dan mengembalikan kredit, **tetapi teks CV lengkap tetap dikirim** (`src/server/generate.ts:89`, `src/core/tailor/pipeline.ts:52`). Celah ini hanya bisa dipakai orang yang mengubah request secara manual.
- **Akibatnya.**
  - Sampai 3 CV gratis per jam per akun, atau ±20 per serangan bila digabung dengan M1.
  - Budget gratis 30% ($1,5/bulan) bisa habis, lalu semua pengguna gratis terblokir sampai bulan depan.
- **Perbaikan.** Pilih salah satu:
  - kredit tetap dipotong bila hasil berisi teks; atau
  - *fallback* hanya berlaku bila **semua** pengalaman kosong.

  Waktu: ±30 menit, ditambah deploy ulang `generate`.
- **Status: sudah diperbaiki (15 Des 2026).**
  - Server sekarang hanya mengembalikan kredit bila AI tidak menulis satu poin pun (`nothingWritten` di `src/core/tailor/pipeline.ts`).
  - CV yang sebagian kosong tetap terpotong 1 kredit; bagian yang kosong tetap diisi dari profil.
  - Test baru ada di `src/server/generate.test.ts`.
  - `generate` sudah di-deploy ulang ke production.

#### M1 — Sedang: request paralel melewati batas per jam

- **Celahnya.** `ai_guard` mengecek sebelum kredit dipotong, jadi 20 request serentak lolos semua. Biaya AI baru tercatat setelah request selesai.
- **Akibatnya.** Batas 30 panggilan/jam dan 3 refund/jam bisa dilewati sampai sejumlah saldo. Budget bisa sedikit terlampaui.
- **Perbaikan.** Pindahkan cek guard ke dalam `reserve_credits`, di bawah kunci baris yang sama.

#### M2 — Sedang: satu orang bisa mengambil semua 20 kuota gratis

- **Celahnya.** Normalisasi email hanya berlaku untuk Gmail. Email sekali pakai, domain catch-all, dan alias Yahoo/Outlook dihitung sebagai orang yang berbeda.
- **Akibatnya.** Kampanye Threads bisa diborong satu orang: 400 kredit.
- **Perbaikan.**
  - Batasi kredit gratis ke penyedia email besar.
  - Pantau `trial_grants` setelah posting.
- **Status: sudah diperbaiki (15 Des 2026).**
  - Kredit gratis kini hanya untuk Gmail, Yahoo, Outlook/Hotmail/Live/MSN, dan iCloud (`trial_email_key` di `billing.sql`).
  - Alias dihitung satu orang: `+tag`, titik di Gmail, dan `-keyword` di Yahoo.
  - Email sekali pakai dan domain sendiri tetap bisa daftar dan membeli, tapi mulai dengan 0 kredit.
  - Teks di login, banner, sidebar, dan halaman Harga sudah diganti.
  - SQL sudah diterapkan dan web sudah di-deploy.
  - CAPTCHA tidak dipakai: login extension akan rusak, dan orang yang mengisi sendiri satu per satu tetap lolos.
  - Sisa risiko: satu orang dengan banyak akun Gmail/Outlook asli. Pantau dengan query di 1.7.

#### M3 — Sedang: penyimpanan bisa dipenuhi

- **Celahnya.** Tiap akun bisa menyimpan ±44 MB (`user_data` + `user_docs`, 4 MB per jenis), tanpa batas total dan tanpa batas frekuensi.
- **Akibatnya.** ±12 akun iseng bisa memenuhi kuota 500 MB paket gratis Supabase, lalu database jadi read-only.
- **Perbaikan.** Turunkan batas per jenis (misalnya 512 KB) dan tambah batas total per user di `put_user_doc`.

#### Celah rendah dan catatan

| # | Celah | Akibat | Perbaikan |
|---|---|---|---|
| L1 | `event_counts` dan `feedback` bisa diisi siapa saja tanpa batas | Spam masukan, statistik admin kacau | Lewatkan lewat Edge Function dengan batas per IP |
| L2 | `PAYMENTS_OPEN` hanya mematikan tombol. Begitu `MIDTRANS_SERVER_KEY` diisi, `create-payment` langsung bisa dipanggil | Tidak berbahaya: pembeli membayar harga resmi dan dapat kredit yang benar. Hanya membuka penjualan lebih awal | Isi kunci Midtrans bersamaan dengan `PAYMENTS_OPEN = true` |
| L3 | Akun 0 kredit bisa memanggil `generate` berulang; tiap panggilan menjalankan hitungan budget bulanan di database | Beban database, tanpa biaya AI | Cek saldo dulu sebelum `ai_guard` |
| Info | Sebelum Midtrans aktif, `create-payment` tanpa login menjawab 500 (bukan 401), karena kunci Midtrans dicek lebih dulu | Tidak berbahaya | Hilang sendiri setelah kunci diisi |

**Urutan perbaikan yang disarankan:**

1. **Sebelum posting Threads:**
   - H1 (selesai);
   - M2 (selesai, lewat pembatasan email).
2. **Minggu ini:** M1 dan M3.
3. **Nanti:** L1 dan L3.

---

## 4. Panduan pakai (untuk pengguna)

> Teks ini bisa disalin ke Threads atau dijadikan halaman di situs.

### Cara pakai job-kit, dari daftar sampai kirim lamaran

**Yang kamu butuhkan:**

- laptop atau komputer dengan Chrome;
- email aktif;
- CV PDF (opsional, supaya isi profil lebih cepat).

#### Langkah 1: Daftar dan masuk (2 menit)

1. Buka **https://job-kit-3rr.pages.dev**, lalu klik **Mulai**.
2. Ketik email, lalu tekan **Kirim kode**.
3. Buka email dengan subjek **"Kode masuk job-kit"**. Kalau tidak ada di Kotak Masuk, cek folder **Spam/Promosi** dan tunggu 1 menit.
4. Masukkan kode 6 angka, lalu tekan **Masuk**.

Kalau kamu termasuk **20 pendaftar pertama** dan memakai email **Gmail, Yahoo, Outlook/Hotmail, atau iCloud**, saldo **20 kredit gratis** langsung muncul.

#### Langkah 2: Isi profil (10 menit, cukup sekali)

**Cara cepat, dari CV PDF:**

1. Buka menu **Data**.
2. Di bagian Import, tekan **Pilih file**, lalu pilih CV PDF-mu.
3. Periksa pratinjaunya, lalu simpan.

**Cara manual:**

1. Buka menu **Profile**.
2. Isi **Personal Info**, **Contact & Address**, **Education**, **Work Experience**, dan **Projects**.
3. Di setiap pengalaman kerja, tulis singkat apa yang kamu kerjakan. AI menulis CV dari deskripsi ini, jadi makin jelas deskripsinya, makin bagus hasilnya.

**Terakhir, untuk kedua cara:** buka tab **Preferensi kerja** dan isi posisi yang kamu incar. Bagian ini dipakai untuk mencari lowongan yang cocok.

Semua tersimpan otomatis, tidak ada tombol simpan.

#### Langkah 3: Kumpulkan lowongan (5 menit)

1. Buka menu **Lowongan**.
2. Tekan **Impor** untuk memasukkan lowongan. Kalau extension sudah terpasang, lowongan diambil otomatis setiap hari.
3. Tekan **Nilai dengan AI** untuk melihat seberapa cocok tiap lowongan dengan profilmu. Biayanya 1 kredit untuk 10 lowongan.

#### Langkah 4: Buat CV dan surat lamaran per lowongan (3 menit per lowongan)

1. Pilih lowongan, lalu tekan **Siapkan lamaran**. Lamaran baru muncul di menu **Lamaran**.
   - Bisa juga lewat **Tambah lamaran** untuk mengisi sendiri.
2. Buka lamaran itu, lalu tekan **Buat CV** (1 kredit). AI menyusun ulang CV-mu supaya cocok dengan lowongan, hanya dari isi profilmu, tanpa mengarang.
3. Tekan **Buat surat** (1 kredit) untuk membuat surat lamaran.
4. Tekan **Unduh PDF** atau **Unduh Word**, lalu kirim lamaranmu.

#### Langkah 5: Lacak lamaran

1. Buka menu **Lamaran**, lalu tampilan **Papan**. Semua lamaranmu tersusun per status: Draft → Dilamar → Direview → Interview → Offer / Ditolak.
2. Geser kartu ke kolom baru saat statusnya berubah.
3. Buka **Visualisasi** untuk melihat berapa lamaran yang sampai ke tiap tahap.

#### Langkah 6 (opsional): Isi form lamaran otomatis dengan extension

1. Minta berkas `job-kit-...-chrome.zip` ke pembuat job-kit, lalu ekstrak.
2. Buka `chrome://extensions`, lalu nyalakan **Developer mode** di pojok kanan atas.
3. Klik **Load unpacked**, lalu pilih folder hasil ekstrak.
4. Klik ikon puzzle di Chrome, lalu sematkan job-kit.
5. Masuk dengan email yang sama. Datamu otomatis sama dengan di web.
6. Buka halaman form lamaran, lalu klik ikon job-kit.
7. Periksa isiannya, lalu tekan **Fill**.
8. Periksa form, lalu kirim sendiri. Kalau ada yang salah isi, tekan **Undo**.

#### Saldo dan akun

- **Akun:** menampilkan saldo, masa berlaku, dan riwayat pemakaian kredit.
- **Kredit habis:** profil, lowongan, dan lamaranmu tetap bisa dibuka dan diedit. Hanya fitur AI yang berhenti.
- **Beli kredit:** paket 50 kredit seharga Rp20.000 lewat QRIS, *segera hadir*.
- **Cadangan:** simpan datamu lewat **Data → Export JSON**.
- **Hapus akun:** ada di menu **Akun**, dan menghapus semua datamu.

#### Kalau ada masalah

| Masalah | Solusi |
|---|---|
| Kode tidak datang | Cek Spam/Promosi, tunggu 1–2 menit, lalu tekan **Kirim kode** lagi |
| "Kredit gratis hanya untuk 20 pendaftar pertama dengan email Gmail, Yahoo, Outlook, atau iCloud" | Kuota gratis sudah penuh, atau emailmu bukan dari penyedia itu. Semua fitur non-AI tetap bisa dipakai |
| "Coba lagi dalam satu jam" | Batas pemakaian per jam tercapai. Coba lagi nanti |
| Hasil AI ditolak karena "tidak ada di Profile-mu" | Lengkapi profil (pengalaman, skill), lalu coba lagi. Kredit dikembalikan kalau hasil ditolak |
| Tampilan aneh setelah update | Refresh halaman (Ctrl+R / Cmd+R) |
| Masalah lain | Hubungi lewat halaman **Kontak** atau **Masukan** di situs |
