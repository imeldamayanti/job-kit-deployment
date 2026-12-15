import { useState } from 'react'
import { failureText } from '../../core/sync/messages'
import { resolveFirstSync, type FirstSyncChoices, type FirstSyncConflict } from '../../platform/docs-session'
import { Button } from '../../ui/primitives/Button'
import { Logo } from '../../ui/primitives/Logo'

// The first sign-in when this device and the account both hold data of a kind (spec "Migrasi"): one row per kind, and
// nothing is written until every row has a choice and "Lanjutkan" is pressed.
export function FirstSyncChoice({
  conflicts,
  onDone,
  resolve = resolveFirstSync,
}: {
  conflicts: FirstSyncConflict[]
  onDone: () => void
  resolve?: (choices: FirstSyncChoices) => Promise<void>
}) {
  const [choices, setChoices] = useState<FirstSyncChoices>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const ready = conflicts.every((conflict) => choices[conflict.kind] !== undefined)

  const go = async () => {
    setBusy(true)
    setMessage(null)
    try {
      await resolve(choices)
      onDone()
    } catch {
      setMessage(failureText('network'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Pilih data yang dipakai" className="mx-auto flex w-full max-w-[520px] flex-col gap-4 rounded-xl border border-border bg-surface p-5 shadow-md">
      <div className="flex items-center gap-2">
        <Logo size={24} />
        <span className="text-[14px] font-bold text-text-primary">job-kit</span>
      </div>
      <div>
        <h2 className="text-[17px] font-bold tracking-[-0.01em] text-text-primary">Pilih data yang dipakai</h2>
        <p className="mt-1 text-[13px] text-text-secondary">Perangkat ini dan akunmu sama-sama berisi data. Untuk tiap jenis, yang tidak dipilih diganti.</p>
      </div>
      {conflicts.map((conflict) => (
        <fieldset key={conflict.kind} className="flex flex-col gap-2 rounded-lg border border-border px-4 py-3">
          <legend className="px-1 text-[13px] font-semibold text-text-primary">{`${conflict.label}: ${conflict.localCount} di perangkat ini, ${conflict.serverCount} di akunmu`}</legend>
          {(
            [
              ['local', 'Pakai yang di perangkat ini'],
              ['server', 'Pakai yang di akun'],
            ] as const
          ).map(([value, text]) => (
            <label key={value} className="flex items-center gap-2 text-[13px] text-text-primary">
              <input
                type="radio"
                className="h-[16px] w-[16px] accent-accent"
                name={`first-sync-${conflict.kind}`}
                checked={choices[conflict.kind] === value}
                onChange={() => setChoices((current) => ({ ...current, [conflict.kind]: value }))}
              />
              {text}
            </label>
          ))}
        </fieldset>
      ))}
      {message && <p role="status" className="text-[13px] text-amber-700">{message}</p>}
      <Button className="w-full" disabled={busy || !ready} onClick={() => void go()}>Lanjutkan</Button>
    </section>
  )
}
