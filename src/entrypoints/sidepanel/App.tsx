import { Globe } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { AI_MODE } from '../../core/build'
import { formIsLocked } from '../../core/fill/frames'
import { formatFillSummary, formatMarkedNotice, matchPercent } from '../../core/fill/summary'
import { buildPlan } from '../../core/matching/plan'
import { selectItems } from '../../core/matching/selection'
import { sectionForKey } from '../../core/profile/sections'
import { isProfileEmpty } from '../../core/profile/summary'
import { refreshDocsOnVisible } from '../../platform/docs'
import { openApplicationPage, openEditProfile } from '../../platform/navigation'
import { requestSiteAccess } from '../../platform/permissions'
import { usePanelTab } from '../../ui/hooks/usePanelTab'
import { useStoredProfile } from '../../ui/hooks/useStoredProfile'
import { Mascot } from '../../ui/mascot/Mascot'
import { Button } from '../../ui/primitives/Button'
import { Logo } from '../../ui/primitives/Logo'
import { useAccess } from '../options/useAccess'
import { EmptyProfile } from './EmptyProfile'
import { FillNotice, FromFeed, UploadRows } from './PanelContext'
import { PanelLoginGate, PanelPreview } from './PanelLoginGate'
import { PlanRow, RequiredBadge } from './PlanRow'
import { ProfileTab } from './ProfileTab'
import { Tabs, type TabId } from './Tabs'
import { useFill } from './useFill'
import { useScan } from './useScan'

function toggled(set: ReadonlySet<string>, id: string, on: boolean): Set<string> {
  const next = new Set(set)
  if (on) next.add(id)
  else next.delete(id)
  return next
}

export function App() {
  // Accounts exist only in the server build (spec §5.5); the other builds have no sign-in.
  const accounts = AI_MODE === 'server'
  const access = useAccess(accounts)
  const [loginOpen, setLoginOpen] = useState(false)
  const { state, rescan } = useScan()
  const profile = useStoredProfile()
  const [disabled, setDisabled] = useState<ReadonlySet<string>>(new Set())
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set())
  const [tab, setTab] = useState<TabId>('autofill')
  const profileEmpty = profile !== null && isProfileEmpty(profile)
  // The profile edited on the web reaches the panel when it comes back into view.
  useEffect(() => refreshDocsOnVisible(), [])

  const scan = state.status === 'ready' ? state.scan : undefined
  const panelTab = usePanelTab(state.status === 'ready' ? state.tab?.id : undefined)
  const coverLetter = panelTab?.context?.coverLetter
  const plan = useMemo(() => (scan?.ok && profile ? buildPlan(scan.fields, profile, { coverLetter }) : null), [scan, profile, coverLetter])
  const frameLocked = scan?.ok === true && plan !== null && formIsLocked(plan.matched, scan.lockedFrame)

  useEffect(() => {
    setDisabled(new Set())
    setOverwrite(new Set())
  }, [scan])

  const selected = useMemo(() => (plan ? selectItems(plan.items, { disabled, overwrite }) : []), [plan, disabled, overwrite])
  const { phase, summary, record, undoLost, fill, undo } = useFill({
    tab: state.status === 'ready' ? state.tab : undefined,
    canUndo: scan?.ok === true && scan.canUndo,
    items: selected,
    total: plan?.total ?? 0,
    rescan,
  })

  if (accounts) {
    if (!access.ready) return <div className="min-h-full bg-surface" />
    const signedIn = async () => {
      setLoginOpen(false)
      await access.refresh()
    }
    // The session ran out: back to the gate. Only the session is gone; the profile on this device is untouched.
    if (access.session === 'expired') return <PanelLoginGate variant="expired" onSignedIn={signedIn} />
    if (access.mode === 'locked') {
      return loginOpen ? <PanelLoginGate variant="new" onSignedIn={signedIn} /> : <PanelPreview onSignIn={() => setLoginOpen(true)} />
    }
  }

  return (
    <div className="flex min-h-full flex-col bg-surface">
      <header className="flex items-center gap-2 px-4 py-3">
        <Logo size={24} />
        <h1 className="text-[17px] font-bold text-text-primary">job-kit</h1>
      </header>
      <Tabs current={tab} onSelect={setTab} />

      {tab === 'profile' && (
        <main id="panel-profile" role="tabpanel" aria-labelledby="tab-profile" className="p-4">
          <ProfileTab profile={profile} />
        </main>
      )}

      {tab === 'autofill' && (
        <main id="panel-autofill" role="tabpanel" aria-labelledby="tab-autofill" className="flex flex-col gap-5 p-4 pb-24">
          {state.status === 'ready' && <FromFeed tab={panelTab} />}
          {state.status === 'ready' && state.domain && (
            <div className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-neutral-100 text-text-secondary"
              >
                <Globe size={16} strokeWidth={2} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[12px] text-text-secondary">{state.domain}</p>
                {state.tab?.title && <p className="truncate text-[13px] font-bold text-text-primary">{state.tab.title}</p>}
              </div>
            </div>
          )}

          {plan && !frameLocked && profileEmpty && <EmptyProfile />}

          {plan && !frameLocked && !profileEmpty && (
            <>
              <div className="rounded-lg bg-accent-wash px-3 py-2.5">
                <p className="flex items-baseline justify-between text-[13px] font-semibold text-text-primary">
                  <span>
                    {plan.matched} dari {plan.total} field cocok
                  </span>
                  <span className="text-[12px] text-text-secondary">{matchPercent(plan.matched, plan.total)}%</span>
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-blue-200" aria-hidden="true">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${matchPercent(plan.matched, plan.total)}%` }} />
                </div>
              </div>

              {phase === 'filled' && summary && (
                <section className="flex items-center gap-3 rounded-xl border border-border bg-green-50 p-3">
                  <Mascot state="success" size={48} />
                  <div>
                    <p className="text-[13px] font-bold text-green-700">{formatFillSummary(summary.filled, summary.skipped)}</p>
                    <p className="mt-1 text-text-secondary">Cek sekali lagi sebelum submit, ya.</p>
                    {formatMarkedNotice(summary.marked) && <p className="mt-1 text-amber-700">{formatMarkedNotice(summary.marked)}</p>}
                  </div>
                </section>
              )}

              {phase === 'filled' && <FillNotice record={record} onOpen={(id) => void openApplicationPage(id)} />}

              {undoLost && (
                <section className="rounded-xl border border-border bg-amber-50 p-3">
                  <p className="text-[13px] font-semibold text-amber-700">
                    Nilai awal sudah tidak tersimpan, jadi Undo tidak tersedia.
                  </p>
                </section>
              )}

              {plan.items.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-400">Akan diisi</h2>
                    {phase === 'preview' && <p className="text-[12px] text-text-secondary">Matikan yang tidak perlu</p>}
                  </div>
                  <ul className="flex flex-col gap-4">
                    {plan.items.map((item) => (
                      <li key={item.fieldId}>
                        {phase === 'preview' ? (
                          <PlanRow
                            item={item}
                            enabled={!disabled.has(item.fieldId)}
                            overwrite={overwrite.has(item.fieldId)}
                            onToggle={() => setDisabled((current) => toggled(current, item.fieldId, !current.has(item.fieldId)))}
                            onOverwrite={(on) => setOverwrite((current) => toggled(current, item.fieldId, on))}
                          />
                        ) : (
                          <span className="flex flex-col">
                            <span className="text-[12px] text-text-secondary">{item.label}</span>
                            <span className="line-clamp-3 break-words text-[13px] text-text-primary">{item.value}</span>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {scan?.ok && <UploadRows uploads={scan.uploads} context={panelTab?.context} />}

              {plan.skipped.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-400">Dilewati</h2>
                  <ul className="flex flex-col gap-1">
                    {plan.skipped.map((field) => (
                      <li key={field.fieldId} className="flex items-center gap-2 text-[13px] text-text-secondary">
                        {field.label}
                        {field.required && <RequiredBadge />}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {plan.missing.length > 0 && (
                <section className="flex flex-col gap-2">
                  <h2 className="text-[11px] font-bold uppercase tracking-[0.08em] text-neutral-400">Profil belum punya</h2>
                  <ul className="flex flex-col gap-1">
                    {plan.missing.map((field) => (
                      <li key={field.fieldId} className="flex items-center justify-between gap-3">
                        <span className="flex items-center gap-2 text-[13px] text-text-primary">
                          {field.label}
                          {field.required && <RequiredBadge />}
                        </span>
                        <button
                          type="button"
                          onClick={() => void openEditProfile(sectionForKey(field.key))}
                          className={
                            'rounded-sm px-1 text-[13px] font-semibold text-accent hover:underline ' +
                            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring'
                          }
                        >
                          Isi →
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}

          {state.status === 'ready' && !state.scan.ok && state.scan.reason === 'no-form' && (
            <section className="flex flex-col items-start gap-2 rounded-xl border border-border bg-surface p-4">
              <Mascot state="neutral" />
              <h2 className="text-[13px] font-bold text-text-primary">Tidak ada form di halaman ini</h2>
              <p className="mt-1 text-text-secondary">
                Buka halaman lamaran kerja, lalu panel ini akan mendeteksi field-nya sendiri.
              </p>
            </section>
          )}

          {state.status === 'ready' && !state.scan.ok && state.scan.reason === 'no-permission' && (
            <section className="rounded-xl border border-border bg-surface p-4">
              <h2 className="text-[13px] font-bold text-text-primary">Butuh izin untuk situs ini</h2>
              <p className="mt-1 text-text-secondary">job-kit perlu izin untuk membaca field di {state.domain}.</p>
              <Button
                className="mt-3"
                onClick={() => {
                  void requestSiteAccess(state.tab?.url).then((granted) => granted && rescan())
                }}
              >
                Beri izin untuk situs ini
              </Button>
            </section>
          )}

          {state.status === 'ready' && !state.scan.ok && state.scan.reason === 'unreachable-page' && (
            <section className="flex flex-col items-start gap-2 rounded-xl border border-border bg-surface p-4">
              <Mascot state="error" />
              <h2 className="text-[13px] font-bold text-text-primary">Tidak bisa dibaca</h2>
              <p className="mt-1 text-text-secondary">
                {state.domain
                  ? 'Browser tidak mengizinkan ekstensi membaca halaman ini, misalnya PDF atau halaman yang dibatasi.'
                  : 'Ini halaman bawaan browser, dan browser tidak mengizinkan ekstensi membacanya.'}
              </p>
              <p className="mt-1 text-text-secondary">Buka halaman lamaran kerja di tab lain.</p>
            </section>
          )}

          {((state.status === 'ready' && !state.scan.ok && state.scan.reason === 'locked-frame') || frameLocked) && (
            <section className="flex flex-col items-start gap-2 rounded-xl border border-border bg-surface p-4">
              <Mascot state="error" />
              <h2 className="text-[13px] font-bold text-text-primary">Tidak bisa dibaca</h2>
              <p className="mt-1 text-text-secondary">
                Form ada di dalam frame yang terkunci, jadi job-kit tidak bisa mengisinya.
              </p>
              <p className="mt-1 text-text-secondary">Kalau situs menyediakan tautan form lamaran langsung, buka tautan itu di tab baru.</p>
            </section>
          )}
        </main>
      )}

      {tab === 'autofill' && plan && !frameLocked && (
        <footer className="fixed inset-x-0 bottom-0 flex flex-col gap-2 border-t border-border bg-surface p-3">
          {phase === 'preview' && profileEmpty && (
            <p className="text-[12px] text-text-secondary">Profil masih kosong — isi dulu</p>
          )}
          {phase === 'preview' ? (
            <Button className="w-full" disabled={profileEmpty || selected.length === 0} onClick={() => void fill()}>
              Fill
            </Button>
          ) : (
            <Button className="w-full" onClick={() => void undo()}>
              Undo
            </Button>
          )}
        </footer>
      )}
    </div>
  )
}
