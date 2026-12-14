# Web app job-kit (halaman options di website)

Status: disetujui PIC (2026-12-14).

## Maksud dan alasan

Orang harus bisa memakai job-kit tanpa memasang extension lebih dulu. Alur yang diinginkan PIC:

1. Landing page job-kit
2. Masuk (email + kode)
3. Pakai job-kit di web: Profile, Lowongan, Lamaran, Data, Akun
4. Pasang extension untuk autofill dan pengambilan lowongan otomatis
5. Beli kredit untuk Buat CV, Buat surat, dan Nilai dengan AI

Halaman options yang sekarang hanya ada di `chrome-extension://…/options.html` juga tersedia sebagai web app di website.

## Keputusan PIC

- **Data utama di Supabase** (bukan `chrome.storage`, dan bukan sync terenkripsi). Web dan extension membaca dan menulis data yang sama begitu pengguna masuk. Konsekuensinya diterima: isi profil, lamaran, CV, dan surat tersimpan di server, dilindungi RLS, tetapi tidak terenkripsi ujung ke ujung. Halaman privasi wajib diubah sesuai keadaan ini.
- **Lowongan: extension yang mengambil, web yang menampilkan.** Web tidak mengambil lowongan dari situs mana pun, dan tidak ada scraping di server. Tanpa extension, pengguna tetap bisa menambah lowongan manual dan melacak Lamaran. Tombol pengambilan otomatis di web diganti ajakan memasang extension.
- **Jalur 1: satu kode UI, dua build.** UI options yang ada dibuild juga sebagai web app biasa. Yang berbeda hanya lapisan `src/platform`.
- **"Hapus semua" dan Import di halaman Data berlaku untuk data di server**, jadi semua perangkat (web dan extension) ikut berubah. Teks konfirmasi menyatakan itu dan bahwa tindakannya tidak bisa dibatalkan; halaman privasi menyebutnya.
- **Masuk terpisah di web dan extension.** Setelah memasang extension, pengguna memasukkan kode email sekali lagi. Tidak ada `externally_connectable` dan tidak ada pengoperan sesi dari web ke extension.

## Pendekatan yang ditimbang

| Jalur | Isi | Untung | Rugi | Keputusan |
|---|---|---|---|---|
| 1. Satu UI, dua build | Build kedua (Vite, tanpa WXT) dari `src/entrypoints/options`, dengan adapter platform web | Kode UI dan tes tetap satu; extension tetap jalan offline lewat cache | Ada dua adapter platform yang harus dijaga | **Dipilih**: risiko paling kecil |
| 2. Web satu-satunya UI | Options di extension hanya membuka website | Tampilan hanya di satu tempat | Pengaturan lowongan dan izin harus dikirim web→extension lewat `externally_connectable`; options tidak bisa offline | Ditolak |
| 3. Web app terpisah | Misalnya Next.js, memakai ulang `src/core` | Bebas dari batasan extension | UI ditulis dua kali dan akan menyimpang | Ditolak |

## Tujuan

- Web app di `https://<domain>/app/` memakai komponen yang sama dengan options extension.
- Masuk dengan email OTP Supabase yang sama dengan extension (`LoginGate`).
- Profile, Lowongan (tampil + tambah manual), Lamaran (termasuk detail, CV, surat), Data (ekspor/impor), dan Akun (saldo, riwayat, beli kredit, hapus akun) bekerja di web.
- Buat CV, Buat surat, dan Nilai dengan AI di web memotong kredit lewat Edge Function `generate` yang sama.
- Beli kredit QRIS di web lewat `create-payment` yang sama.
- Extension memakai Supabase sebagai sumber data, dengan cache lokal untuk autofill dan side panel.
- Perubahan di web muncul di extension, dan sebaliknya, tanpa data hilang.

## Bukan tujuan

- Mengambil lowongan dari server atau dari web app.
- Web app yang bisa dipakai offline.
- Mengganti model bayar ke langganan (tetap paket kredit; dibahas terpisah).
- Aplikasi mobile.
- Mode `byok` di web (hanya extension, seperti sekarang).

## Yang tidak boleh terjadi (anti-tujuan)

- Data pengguna terbaca oleh pengguna lain (RLS wajib di setiap tabel baru, dengan tes).
- Perubahan dari web atau extension menimpa perubahan yang lain tanpa ketahuan.
- Autofill di extension berhenti saat offline atau saat Supabase lambat.
- Halaman privasi menjanjikan sesuatu yang tidak benar (misalnya "data hanya di browser").
- Kunci rahasia (service role, kunci AI, server key Midtrans) masuk ke bundle web.

## Bentuk solusi

### Build dan hosting

- Entry web baru, misalnya `web/index.html` + `web/main.tsx`, yang me-render `App` dari `src/entrypoints/options` di dalam penyedia platform web.
- Pemilihan adapter platform saat build (alias Vite atau modul `platform/index` yang dipilih per target). Komponen tidak boleh memeriksa "apakah ini extension" di banyak tempat; perbedaan dikumpulkan di adapter dan satu flag kemampuan (`capabilities: { extension: boolean }`) untuk menyembunyikan fitur khusus extension.
- Skrip `build:web` menghasilkan satu folder deploy: isi `site/` yang dipublikasi (aturan salin seperti deploy 2026-12-14: html, css, js runtime, `assets/`, `favicon.png`, `_headers`) ditambah web app di `/app/`. Folder ini yang diunggah ke Cloudflare Pages project `job-kit` (akun imeldadamayantik, `job-kit-3rr.pages.dev`).
- `_headers` diperluas untuk `/app/*`: `img-src` harus mengizinkan host gambar QR Midtrans; `connect-src` tetap `'self' https://*.supabase.co`. Tidak ada skrip atau gaya inline.
- Tombol "Masuk" / "Mulai" di landing dan `harga.html` mengarah ke `/app/`.

### Data di Supabase

- Tabel baru, misalnya `public.user_docs (user_id, kind, data jsonb, version int, updated_at)`, primary key `(user_id, kind)`, RLS "own rows" seperti `sync.sql`. `kind`: `profile`, `applications`, `tailoredCvs`, `coverLetters`, `feed`, `feedSettings`. Satu baris per item storage yang sekarang ada, supaya adapter tinggal memetakan `defineItem` ke baris.
- Tulis dengan cek versi (optimistic concurrency): klien mengirim versi yang ia baca; kalau versi di server sudah lebih baru, klien mengambil ulang, menerapkan ulang perubahannya, lalu menulis lagi. Untuk daftar (lamaran, lowongan, CV, surat) penerapan ulang per item memakai id; untuk profil, field yang diubah. Tidak boleh ada penimpaan diam-diam.
- Batas ukuran per baris diperiksa (seperti `char_length` di `user_data`); feed dipangkas dengan aturan `prune` yang sudah ada sebelum ditulis.
- Tetap lokal di extension, tidak ke server: `aiKey`, `telemetry`, `accountStatus` (cache), `openedJobs`, `feedState`, `feedRuns`, `aiUsage`.
- `delete_account()` yang ada sudah menghapus baris lewat `on delete cascade`; tabel baru harus ikut pola itu.

### Adapter platform

- **Web:** fungsi `load*`/`save*`/`watch*` di `platform/storage.ts`, `platform/applications.ts`, `platform/feed-storage.ts` punya padanan yang membaca/menulis `user_docs`. `watch*` di web memakai pengambilan ulang saat tab kembali fokus (Realtime boleh, tidak wajib). Sesi Supabase di `localStorage` browser. Fitur extension (izin situs, buka tab dengan autofill, jalankan feed, kartu BYOK, ukuran `chrome.storage`) disembunyikan; "Buka & isi" menjadi "Buka" (tab baru biasa) plus ajakan memasang extension.
- **Extension:** adapter yang sama menulis ke Supabase saat pengguna masuk dan menyimpan salinan di `chrome.storage.local` sebagai cache. Autofill dan side panel membaca cache. Penulisan saat offline diantre dan dikirim saat online, dengan aturan cek versi yang sama.

### Konflik suntingan (keputusan pembuat dokumen, boleh dikoreksi PIC)

- Setiap item di daftar (lamaran, lowongan, CV, surat) membawa `updatedAt` sendiri; profil membawa `updatedAt` per bagian (Personal, Contact, Education, dst.).
- Item atau bagian yang sama diubah di dua tempat: yang ditulis terakhir menang, dan klien yang kalah menampilkan pemberitahuan singkat ("Lamaran X diubah di perangkat lain; versi terbaru dipakai").
- Penulisan dari antrean offline yang `updatedAt`-nya lebih lama dari versi server untuk item itu dibuang (server menang), dengan pemberitahuan yang sama. Item yang tidak bentrok tetap ditulis.

### Lingkup per build (keputusan pembuat dokumen)

- Pengaturan lowongan (`feedSettings`) hanya bisa diubah di extension, karena mengaktifkan sumber butuh izin situs (`requestOrigins`). Di web halaman itu disembunyikan; `feedSettings` tetap disinkronkan supaya perangkat baru mendapat pengaturan yang sama.
- Build tanpa akun (`byok` dan build share tanpa AI) tetap sepenuhnya lokal seperti sekarang. Adapter extension punya dua mode: lokal saja, dan Supabase + cache.

### Migrasi dari data lokal dan sync lama

- Saat pertama masuk di extension versi baru: kalau server kosong untuk `kind` itu, data lokal diunggah. Kalau server dan lokal sama-sama berisi, pengguna memilih mana yang dipakai (satu layar, per jenis data), seperti `confirmOverwrite` di sync sekarang.
- Sync terenkripsi lama (`platform/sync.ts`, tabel `user_data`) dimatikan di UI. Tabel `user_data` dibiarkan sampai PIC memutuskan menghapusnya.

### Edge Functions

- CORS di `_shared/http.ts` menerima origin extension (`EXTENSION_ID`) dan origin website (secret baru, misalnya `SITE_ORIGINS`, daftar dipisah koma). Origin lain tetap tidak dijawab.
- Tidak ada perubahan pada logika kredit, plafon, atau pembayaran.

### Halaman dan teks

- `privasi.html` diubah: akun wajib untuk memakai web app; isi profil, lamaran, CV, surat, dan lowongan tersimpan di Supabase (region ap-southeast-1), dibatasi RLS, tidak terenkripsi ujung ke ujung; hapus akun menghapus semuanya; extension menyimpan salinan di browser.
- Catatan di sidebar ("Data disimpan tanpa enkripsi di storage browser ini…") diganti sesuai keadaan baru, berbeda untuk web dan extension.
- Ajakan pasang extension: di sidebar web dan di halaman Lowongan saat kosong, menuju `pasang.html`.

## Batasan

- Supabase proyek `ktgcjqxoohuvxwvsjhif`, auth email OTP (butuh SMTP; tertunda PIC).
- Edge Functions belum di-deploy dan `billing.sql` belum dijalankan; web app bergantung pada keduanya untuk login, saldo, AI, dan beli kredit.
- Commit tanpa trailer Co-Authored-By dan tanpa footer Claude (aturan PIC).
- Tes yang ada harus tetap lulus; komponen yang sama dites di kedua adapter lewat adapter palsu.

## Diserahkan ke pembuat

- Mekanisme persis pemilihan adapter (alias Vite vs injeksi lewat context).
- Struktur folder entry web.
- Penamaan tabel, kolom, dan secret.
- Realtime vs ambil ulang saat fokus.
- Urutan task dan pembagian commit.
