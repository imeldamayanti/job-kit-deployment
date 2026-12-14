import { capabilities } from '../../platform/capabilities'

// The web build has no extension, so no autofill and no daily feed. This says so and points to the install page of the
// website (/pasang, beside /app/). Nothing in the extension build.
export function InstallPrompt({ variant }: { variant: 'sidebar' | 'note' }) {
  if (capabilities.extension) return null
  const link = (
    <a href="/pasang" className="font-semibold text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring">
      Pasang extension
    </a>
  )
  if (variant === 'sidebar') {
    return (
      <p className="mt-3 rounded-lg bg-accent-wash p-3 text-[12px] text-text-primary">
        {link} untuk autofill dan ambil lowongan otomatis.
      </p>
    )
  }
  return (
    <div role="note" className="rounded-lg bg-accent-wash px-4 py-3 text-[13px] text-text-primary">
      {link} untuk autofill dan ambil lowongan otomatis.
    </div>
  )
}
