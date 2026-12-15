import type * as Extension from '../../platform/feed-control'

// Fetching the feed runs in the extension's background worker; the website has none and does not offer the button.
// The feed it shows is the one the extension saved to the account.
export const requestRefresh: typeof Extension.requestRefresh = () => Promise.reject(new Error('the feed is fetched by the extension'))
