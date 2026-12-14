import { Info } from 'lucide-react'
import { useEffect, useState } from 'react'
import { watchDocNotices } from '../../platform/docs'

const SHOWN_MS = 8000

// A short toast when an edit made here lost to a newer one from another device (spec: "Konflik suntingan").
export function DocNotice({ watch = watchDocNotices }: { watch?: (cb: (labels: string[]) => void) => () => void }) {
  const [labels, setLabels] = useState<string[]>([])

  useEffect(() => watch(setLabels), [watch])
  useEffect(() => {
    if (labels.length === 0) return
    const timer = setTimeout(() => setLabels([]), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [labels])

  if (labels.length === 0) return null
  return (
    <div role="status" className="fixed bottom-6 left-1/2 z-50 flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-text-primary shadow-lg">
      <Info size={16} strokeWidth={2} aria-hidden="true" className="shrink-0" />
      <p className="text-[13px] font-semibold">Ada perubahan dari perangkat lain. Versi terbaru dipakai untuk: {labels.join(', ')}.</p>
    </div>
  )
}
