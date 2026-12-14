import { Info } from 'lucide-react'
import { useEffect, useState } from 'react'
import { docNoticeText, type DocNotice as Notice } from '../../core/docs/notice'
import { watchDocNotices } from '../../platform/docs'

const SHOWN_MS = 8000

// A short toast about the account copy: an edit here lost to a newer one from another device, or a kind too large for
// the account (spec: "Konflik suntingan").
export function DocNotice({ watch = watchDocNotices }: { watch?: (cb: (notice: Notice) => void) => () => void }) {
  const [notice, setNotice] = useState<Notice | null>(null)

  useEffect(() => watch(setNotice), [watch])
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [notice])

  if (notice === null) return null
  return (
    <div role="status" className="fixed bottom-6 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-text-primary shadow-lg">
      <Info size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />
      <p className="text-[13px] font-semibold">{docNoticeText(notice)}</p>
    </div>
  )
}
