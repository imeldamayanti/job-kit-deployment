// What the page around the UI can do. The extension build has everything below; the web build swaps this file for
// src/web/platform/capabilities.ts (see src/web/platform-swap.ts). Features that need the browser extension (opening a job with
// the side panel, fetching the feed, host permissions, the key of an own AI provider) check `extension`.
export const capabilities: { extension: boolean } = { extension: true }
