import { Info } from 'lucide-react'
import { useEffect, useState } from 'react'
import { addDocNotice, docNoticeText, type DocNotice as Notice } from '../../core/docs/notice'
import { clearDocNotices, watchDocNotices } from '../../platform/docs'

const SHOWN_MS = 8000

// A short toast about the account copy: an edit here lost to a newer one from another device, a kind too large for the
// account, or a sign-in that could not read it (spec: "Konflik suntingan"). Notices raised in the background or the side
// panel wait in storage until a page shows them; once shown here they are cleared. Several at once are shown together.
export function DocNotice({
  watch = watchDocNotices,
  clear = clearDocNotices,
}: {
  watch?: (cb: (notice: Notice, id: string) => void) => () => void
  clear?: (ids: string[]) => Promise<void>
}) {
  const [notices, setNotices] = useState<Notice[]>([])

  useEffect(
    () =>
      watch((notice, id) => {
        setNotices((shown) => addDocNotice(shown, notice))
        void clear([id]).catch(() => undefined)
      }),
    [watch, clear],
  )
  useEffect(() => {
    if (notices.length === 0) return
    const timer = setTimeout(() => setNotices([]), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [notices])

  if (notices.length === 0) return null
  return (
    <div role="status" className="fixed bottom-6 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-start gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-text-primary shadow-lg">
      <Info size={16} strokeWidth={2} aria-hidden="true" className="mt-[2px] shrink-0" />
      <div className="flex flex-col gap-1">
        {notices.map((notice) => (
          <p key={notice.type === 'conflict' ? 'conflict' : docNoticeText(notice)} className="text-[13px] font-semibold">
            {docNoticeText(notice)}
          </p>
        ))}
      </div>
    </div>
  )
}
