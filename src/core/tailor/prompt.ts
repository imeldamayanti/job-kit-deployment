import { truncateText } from '../feed/text'
import { CV_LANG, type Lang } from './language'
import type { CvPayload } from './privacy'

// One call asks for the requirements and the draft together: the spike (T45) found two calls no better and twice the
// requests, which matters at a free tier of about 20 a day. job-kit computes coverage itself and uses the model's "covered" only as a claim for requirements that name no tool (coverage.ts).
const SHAPE = `{
  "requirements": ["requirement lowongan, maksimal 8"],
  "covered": ["requirement dari daftar di atas yang didukung profil, disalin persis"],
  "skills": ["skill dari daftar skill profil, diurutkan dari yang paling relevan"],
  "experience": [{ "sourceId": "id pengalaman", "bullets": ["butir hasil penyesuaian"] }],
  "education": ["id pendidikan yang relevan"]
}`

// The bullets are written in the language the person picks on the CV tab (English unless they pick Indonesia).
const LANGUAGE_RULE: Record<Lang, string> = {
  en: '- Tulis semua butir dalam bahasa Inggris yang natural untuk CV, apa pun bahasa lowongan dan deskripsi asalnya. Kalau lowongan berbahasa Indonesia, pakai padanan istilahnya dalam bahasa Inggris. Nama alat, skill, dan angka tetap persis seperti di profil.',
  id: '- Tulis semua butir dalam bahasa Indonesia yang natural untuk CV, apa pun bahasa lowongan dan deskripsi asalnya. Kalau lowongan berbahasa Inggris, pakai padanan istilahnya dalam bahasa Indonesia, kecuali istilah yang lazim dipakai apa adanya. Nama alat, skill, dan angka tetap persis seperti di profil.',
}

export const cvSystem = (lang: Lang): string => `Kamu menyesuaikan CV dengan lowongan. Dari teks lowongan, ambil requirement-nya, lalu pilih dan rapikan isi profil agar selaras.
Aturan keras:
- Hanya gunakan fakta yang ada di profil. Jangan menambah skill, alat, angka, persen, atau pencapaian yang tidak tertulis di deskripsi pengalaman.
- "skills" hanya boleh berisi nama dari daftar skill profil.
- Tiap pengalaman ditulis TEPAT 3 butir, supaya CV terlihat rata (kalau deskripsinya hanya memuat 1 atau 2 hal, tulis sebanyak yang ada). Jangan memangkas pengalaman yang kurang relevan menjadi 1 butir.
- Tiap butir ditulis ulang dari deskripsi pengalaman asalnya supaya selaras dengan kebutuhan lowongan: pilih hal yang paling dibutuhkan lowongan untuk ditonjolkan, pakai kata kerja dan istilah lowongan bila memang menggambarkan hal yang sama dengan yang dikerjakan, dan jangan menyalin kalimat asli apa adanya. Faktanya tidak boleh berubah.
${LANGUAGE_RULE[lang]}
- Sertakan SEMUA pengalaman di profil di "experience"; jangan ada yang dibuang. Urutan pengalaman diatur job-kit berdasarkan tanggal, jadi jangan diurutkan ulang. Yang boleh kamu urutkan hanya butir di dalam satu pengalaman, dari yang paling relevan.
- Jangan menulis jabatan, nama perusahaan, institusi, atau tanggal. Kode seperti {C1} atau {S1} boleh muncul apa adanya.
- Requirement yang tidak didukung profil tetap ditulis di "requirements"; jangan ditambal dengan butir karangan.
- Balas hanya JSON, tanpa teks lain, tanpa code fence.
Bentuk JSON:
${SHAPE}`

export const CV_SYSTEM = cvSystem(CV_LANG)

const MAX_POSTING_CHARS = 4000

export function cvUserPrompt(job: { title: string; description: string }, payload: CvPayload): string {
  return `LOWONGAN\nJudul: ${job.title}\n${truncateText(job.description, MAX_POSTING_CHARS)}\n\nPROFIL\n${JSON.stringify(payload, null, 1)}`
}
