import { useCallback, useEffect, useState } from 'react'
import { canConfirmDelete, DELETE_WORD } from '../../core/data/state'
import type { ApiFailure } from '../../core/sync/api'
import { failureText } from '../../core/sync/messages'
import { capabilities } from '../../platform/capabilities'
import { Button } from '../../ui/primitives/Button'
import { CreditSection, type CreditsProps } from './CreditSection'
import { TextField } from '../../ui/primitives/TextField'

export type { CreditsProps }
// `configured`: this build keeps the data in an account. Signed in, the data syncs by itself; there is nothing to unlock or press.
export type AccountInfo = { configured: boolean; email: string | null }

// Everything the page does goes through this, so tests (and a preview) can stand in for the real thing.
export type AccountApi = {
  load: () => Promise<AccountInfo>
  allow: () => Promise<boolean>
  startLogin: (email: string) => Promise<{ ok: true } | { ok: false; reason: ApiFailure }>
  finishLogin: (email: string, code: string) => Promise<{ ok: true } | { ok: false; reason: ApiFailure }>
  signOut: () => Promise<void>
  deleteAccount: () => Promise<{ ok: true } | { ok: false; reason: ApiFailure }>
  telemetry: TelemetryApi
}

export type TelemetryApi = {
  available: () => boolean
  isOn: () => Promise<boolean>
  enable: () => Promise<boolean>
  disable: () => Promise<void>
  pending: () => Promise<string[]>
}

const card = 'flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-md'

function TelemetryCard({ api }: { api: TelemetryApi }) {
  const [on, setOn] = useState<boolean | null>(null)
  const [lines, setLines] = useState<string[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const load = useCallback(async () => {
    const enabled = await api.isOn()
    setOn(enabled)
    setLines(enabled ? await api.pending() : [])
  }, [api])
  useEffect(() => void load(), [load])
  if (!api.available() || on === null) return null
  return (
    <section className={card}>
      <h2 className="text-[15px] font-bold text-text-primary">Bantu perbaiki job-kit</h2>
      <p className="text-[13px] text-text-secondary">
        <b>Opsional, mati secara bawaan.</b> Bila kamu nyalakan, job-kit mengirim hitungan anonim: berapa kali Fill dipakai, lamaran ditambah, CV atau surat dibuat, lowongan diambil, sinkron jalan, atau ada error, per hari dan per versi. Tidak ada isi profil, CV, lowongan, URL, email, atau pesan error, dan tidak ada ID pengguna atau perangkat.
      </p>
      {on ? (
        <>
          <p className="text-[13px] text-text-primary"><b>Menyala.</b> Yang akan dikirim berikutnya (hari yang sudah selesai dikirim sehari sekali):</p>
          {lines.length === 0 ? <p className="text-[13px] text-text-secondary">Belum ada hitungan.</p> : <ul className="list-disc pl-5 text-[13px] text-text-secondary">{lines.map((line) => <li key={line}>{line}</li>)}</ul>}
          <div><Button variant="secondary" onClick={() => void api.disable().then(load)}>Matikan dan hapus hitungan</Button></div>
        </>
      ) : (
        <div>
          <Button
            variant="secondary"
            onClick={() => {
              setMessage(null)
              void api.enable().then(async (ok) => {
                if (!ok) setMessage('Izin ke server belum diberikan, jadi telemetri tetap mati.')
                await load()
              })
            }}
          >
            Nyalakan telemetri
          </Button>
        </div>
      )}
      {message && <p role="status" className="text-[13px] text-amber-700">{message}</p>}
    </section>
  )
}

// `credits` is the balance and history of the server build; the builds without accounts pass nothing and show none of it.
// onSignedOut: the page around it drops the account at once (balance, sidebar, gate) after Keluar or Hapus akun.
export function AccountPage({ api, onExport, credits, onSignedOut }: { api: AccountApi; onExport: () => void; credits?: CreditsProps; onSignedOut?: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      {credits && <CreditSection {...credits} />}
      <AccountMain api={api} onExport={onExport} credits={credits?.status?.credits ?? 0} onSignedOut={onSignedOut} />
      <TelemetryCard api={api.telemetry} />
    </div>
  )
}

// `credits` is what is left on the balance, which deleting the account takes with it.
function AccountMain({ api, onExport, credits, onSignedOut }: { api: AccountApi; onExport: () => void; credits: number; onSignedOut?: () => void }) {
  const [info, setInfo] = useState<AccountInfo | null>(null)
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [typed, setTyped] = useState('')

  const refresh = useCallback(async () => setInfo(await api.load()), [api])
  useEffect(() => void refresh(), [refresh])

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setMessage(null)
    try {
      await work()
    } finally {
      setBusy(false)
    }
  }

  const sendCode = () =>
    run(async () => {
      // The server host is asked for here, inside the click, before anything is sent.
      if (!(await api.allow())) return setMessage('Izin ke server sinkron belum diberikan, jadi tidak ada yang dikirim.')
      const result = await api.startLogin(email)
      if (!result.ok) return setMessage(failureText(result.reason))
      setStep('code')
      setMessage('Kode sudah dikirim ke emailmu. Cek juga folder spam.')
    })

  const login = () =>
    run(async () => {
      const result = await api.finishLogin(email, code)
      if (!result.ok) return setMessage(failureText(result.reason))
      setCode('')
      await refresh()
    })

  const remove = () =>
    run(async () => {
      const result = await api.deleteAccount()
      if (!result.ok) return setMessage(failureText(result.reason))
      setDeleting(false)
      setTyped('')
      setMessage(`Akun dihapus. Data sinkron ikut terhapus; catatan pembelian dan pemakaian kredit tetap disimpan, tidak lagi terkait dengan akunmu. ${capabilities.extension ? 'Data di browser ini tetap ada.' : 'Data di browser ini juga dihapus.'}`)
      await refresh()
      onSignedOut?.()
    })

  if (info === null) return null

  const notice = message && <p role="status" className="text-[13px] text-amber-700">{message}</p>

  if (!info.configured) {
    return (
      <section className={card}>
        <h2 className="text-[15px] font-bold text-text-primary">Akun dan sinkron</h2>
        <p className="text-[13px] text-text-secondary">Sinkron belum tersedia di versi ini. Datamu tetap tersimpan di browser ini, dan kamu bisa mencadangkannya lewat halaman Data.</p>
      </section>
    )
  }

  if (info.email === null) {
    return (
      <section className={card}>
        <h2 className="text-[15px] font-bold text-text-primary">Akun dan sinkron</h2>
        <p className="text-[13px] text-text-secondary">
          Masuk dengan email. Profil, lamaran, CV, surat, dan lowongan tersimpan di akunmu dan sama di web dan extension.
        </p>
        {step === 'email' ? (
          <div className="flex max-w-[360px] flex-col gap-3">
            <TextField label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Button disabled={busy || !/^\S+@\S+\.\S+$/.test(email)} onClick={() => void sendCode()}>Kirim kode</Button>
          </div>
        ) : (
          <div className="flex max-w-[360px] flex-col gap-3">
            <TextField label="Kode dari email" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
            <div className="flex gap-2">
              <Button disabled={busy || code.trim().length < 6} onClick={() => void login()}>Masuk</Button>
              <Button variant="secondary" onClick={() => { setStep('email'); setMessage(null) }}>Ganti email</Button>
            </div>
          </div>
        )}
        {notice}
      </section>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <section className={card}>
        <h2 className="text-[15px] font-bold text-text-primary">Akun dan sinkron</h2>
        <p className="text-[13px] text-text-secondary">Masuk sebagai <b>{info.email}</b>. Data tersimpan di akunmu dan sama di web dan extension.</p>
        <div>
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => { await api.signOut(); await refresh(); onSignedOut?.() })}>Keluar</Button>
        </div>
        {notice}
      </section>

      <section className={card}>
        <h2 className="text-[15px] font-bold text-text-primary">Datamu</h2>
        <p className="text-[13px] text-text-secondary">Export menyimpan semua data ke satu berkas di komputermu.</p>
        <div><Button variant="secondary" onClick={onExport}>Ke halaman Data</Button></div>
        {!deleting ? (
          <div><Button variant="danger" onClick={() => setDeleting(true)}>Hapus akun</Button></div>
        ) : (
          <div className="flex max-w-[420px] flex-col gap-3">
            <p className="text-[13px] text-text-secondary">
              Akunmu dan data sinkron dihapus dari server dan tidak bisa dipulihkan. Catatan pembelian dan pemakaian kredit tetap disimpan, tidak lagi terkait dengan akunmu.{' '}
              {/* The web app keeps its copy only for the signed-in account (platform/docs-session.ts onAccountDeleted). */}
              <b>{capabilities.extension ? 'Data di browser ini tidak ikut terhapus.' : 'Data di browser ini juga ikut dihapus.'}</b>
            </p>
            {credits > 0 && <p role="note" className="text-[13px] font-semibold text-amber-700">Sisa {credits} kredit akan hilang.</p>}
            <TextField label={`Ketik ${DELETE_WORD} untuk melanjutkan`} value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div className="flex gap-2">
              <Button variant="danger" disabled={busy || !canConfirmDelete(typed)} onClick={() => void remove()}>Hapus akun dan data online</Button>
              <Button variant="secondary" onClick={() => { setDeleting(false); setTyped('') }}>Batal</Button>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
