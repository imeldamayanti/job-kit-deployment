import type * as Extension from '../../platform/navigation'

// Only the side panel opens these pages, and the website has no side panel. Kept so a shared module can still import them:
// they open the same page of the website in a new tab.
const page = (hash: string): string => `${import.meta.env.BASE_URL}${hash}`

export const openEditProfile: typeof Extension.openEditProfile = async (section) => {
  window.open(page(section ? `#${section}` : ''), '_blank', 'noopener')
}

export const openApplicationPage: typeof Extension.openApplicationPage = async (applicationId) => {
  window.open(page(`#applications/${encodeURIComponent(applicationId)}`), '_blank', 'noopener')
}
