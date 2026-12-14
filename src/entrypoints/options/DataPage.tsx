import { Download, Trash2, Upload } from 'lucide-react'
import { useReducer, useRef, type ChangeEvent, type ReactNode } from 'react'
import { applyApplicationData, countAddedApplications } from '../../core/applications/data'
import { buildExport, exportFileName } from '../../core/data/export'
import { applyCvSelection, summarizeCvImport } from '../../core/cv/apply'
import { applyImport, summarizeImport } from '../../core/data/import'
import { previewStateFromHash } from '../../core/data/preview-states'
import { describeUsage } from '../../core/data/storage-usage'
import { initialDataState, reduceData } from '../../core/data/state'
import type { SaveOutcome } from '../../core/profile/autosave'
import { createEmptyProfile } from '../../core/profile/profile'
import { clearApplicationData, loadApplicationData, saveApplicationData } from '../../platform/application-storage'
import { syncFeedWithApplications } from '../../platform/applications'
import { clearFeedData, loadFeed } from '../../platform/feed-storage'
import type { Profile } from '../../core/profile/types'
import { downloadText } from '../../platform/download'
import { useImportFile } from '../../ui/hooks/useImportFile'
import { capabilities } from '../../platform/capabilities'
import { useStorageUsage } from '../../ui/hooks/useStorageUsage'
import { Button } from '../../ui/primitives/Button'
import { CvPreview, ImportParsing } from './CvStates'
import { dataNote } from './dataNote'
import { ConfirmDelete, Done, ImportError, ImportPreview } from './DataStates'

function startState() {
  // The D2-D5 samples exist only to be looked at in a dev build.
  return (import.meta.env.DEV ? previewStateFromHash(location.hash) : undefined) ?? initialDataState
}

function ActionCard({
  icon,
  tone = 'accent',
  title,
  body,
  note,
  children,
}: {
  icon: ReactNode
  tone?: 'accent' | 'danger'
  title: string
  body: string
  note?: string
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-5 shadow-md">
      <span
        aria-hidden="true"
        className={
          'flex h-9 w-9 items-center justify-center rounded-lg ' +
          (tone === 'danger' ? 'bg-rose-50 text-rose-700' : 'bg-accent-wash text-accent')
        }
      >
        {icon}
      </span>
      <div>
        <h2 className="text-[14px] font-bold text-text-primary">{title}</h2>
        <p className="mt-1 text-[13px] text-text-secondary">{body}</p>
      </div>
      <div className="mt-auto flex flex-col gap-2 pt-1">
        {children}
        {note && <p className="text-[12px] text-text-secondary">{note}</p>}
      </div>
    </section>
  )
}

function StorageCard() {
  const usage = useStorageUsage()
  const { text, ratio } = usage ? describeUsage(usage.used, usage.quota) : { text: '', ratio: 0 }
  const note = dataNote('Data disimpan tanpa enkripsi di chrome.storage.local. Siapa pun dengan akses ke profil Chrome ini bisa membacanya.')
  // On the website the data lives in the account and the browser's quota is not the person's concern: the note, no meter.
  if (!capabilities.extension) {
    return (
      <section className="rounded-xl border border-border bg-surface p-5 shadow-md">
        <p className="text-[13px] text-text-secondary">{note}</p>
      </section>
    )
  }
  return (
    <section className="rounded-xl border border-border bg-surface p-5 shadow-md">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[14px] font-bold text-text-primary">Pemakaian storage</h2>
        <p className="text-[13px] text-text-secondary">{text}</p>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-neutral-200" aria-hidden="true">
        <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(ratio * 100, usage ? 2 : 0)}%` }} />
      </div>
      <p className="mt-3 text-[13px] text-text-secondary">{note}</p>
    </section>
  )
}

// Every change below is shown as done only once the write has landed. When storage refuses it,
// the screen stays where it is and the page-level notice explains; the old data is untouched.
export function DataPage({
  profile,
  commit,
}: {
  profile: Profile | null
  commit: (next: Profile) => Promise<SaveOutcome>
}) {
  const [state, dispatch] = useReducer(reduceData, undefined, startState)
  const fileInput = useRef<HTMLInputElement>(null)

  const applyPreview = async () => {
    if (!profile || state.kind !== 'import-preview') return
    const next = applyImport(profile, state.profile, state.mode)
    if (!(await commit(next)).ok) return
    // Applications come with the file only from version 3 on; an older file leaves them as they are.
    const current = await loadApplicationData()
    const nextApplications = applyApplicationData(current, state.applications, state.mode)
    const added = countAddedApplications(current, nextApplications)
    if (nextApplications !== current && !(await saveApplicationData(nextApplications)).ok) {
      dispatch({
        type: 'finish',
        title: 'Profil diimpor, lamaran belum',
        detail: 'Penyimpanan penuh, jadi lamaran dari berkas tidak tersimpan. Lamaran yang sudah ada tidak berubah.',
      })
      return
    }
    await syncFeedWithApplications()
    dispatch({ type: 'finish', ...summarizeImport(profile, next, added) })
  }

  const applyCv = async () => {
    if (!profile || state.kind !== 'import-cv-preview') return
    const result = applyCvSelection(profile, state.draft, state.selected, () => crypto.randomUUID())
    if ((await commit(result.profile)).ok) dispatch({ type: 'finish', ...summarizeCvImport(result) })
  }

  const confirmDelete = async () => {
    if ((await commit(createEmptyProfile())).ok) {
      await clearFeedData()
      await clearApplicationData()
      dispatch({ type: 'finish', title: 'Semua data dihapus', detail: 'Profil, lowongan, dan lamaran di browser ini sekarang kosong.' })
    }
  }

  const importFile = useImportFile(profile, dispatch)
  const readFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void importFile(file)
  }

  if (state.kind === 'parsing') return <ImportParsing state={state} />
  if (state.kind === 'import-cv-preview') return <CvPreview state={state} dispatch={dispatch} onApply={applyCv} />
  if (state.kind === 'import-preview') return <ImportPreview state={state} dispatch={dispatch} onApply={applyPreview} />
  if (state.kind === 'import-error') return <ImportError state={state} dispatch={dispatch} />
  if (state.kind === 'confirm-delete') return <ConfirmDelete state={state} dispatch={dispatch} onConfirm={confirmDelete} />
  if (state.kind === 'done') return <Done state={state} dispatch={dispatch} />

  const exportProfile = async () => {
    if (!profile) return
    const now = new Date()
    downloadText(exportFileName(now), buildExport(profile, now, await loadFeed(), await loadApplicationData()))
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <ActionCard
          icon={<Download size={18} strokeWidth={2} />}
          title="Export"
          body="Profil, lowongan tersimpan, dan lamaran beserta CV dan suratnya ke satu file JSON berversi."
        >
          <Button disabled={!profile} onClick={() => void exportProfile()}>
            Export JSON
          </Button>
        </ActionCard>
        <ActionCard
          icon={<Upload size={18} strokeWidth={2} />}
          title="Import"
          body="Baca file export JSON atau CV berformat PDF. Kamu melihat pratinjau dulu sebelum ada yang tersimpan."
        >
          <input
            ref={fileInput}
            type="file"
            accept=".json,.pdf,application/json,application/pdf"
            className="hidden"
            onChange={readFile}
          />
          <Button variant="secondary" disabled={!profile} onClick={() => fileInput.current?.click()}>
            Pilih file
          </Button>
        </ActionCard>
        <ActionCard
          icon={<Trash2 size={18} strokeWidth={2} />}
          tone="danger"
          title="Hapus semua"
          body="Menghapus profil, lowongan, dan lamaran beserta CV dan suratnya dari storage browser ini. Tidak ada backup di server."
        >
          <Button variant="danger" disabled={!profile} onClick={() => dispatch({ type: 'ask-delete' })}>
            Hapus semua
          </Button>
        </ActionCard>
      </div>
      <StorageCard />
    </div>
  )
}
