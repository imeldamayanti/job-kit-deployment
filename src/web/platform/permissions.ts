import type * as Extension from '../../platform/permissions'

// A website asks nobody for host permissions: it reaches Supabase from its own page, and job pages are opened by the person
// in their own tab. Every question is already answered yes. `type`-only imports keep these in step with the extension's file.
export const requestSiteAccess: typeof Extension.requestSiteAccess = async () => true
export const hasSiteAccess: typeof Extension.hasSiteAccess = async () => true
export const requestOrigins: typeof Extension.requestOrigins = async () => true
export const hasOrigins: typeof Extension.hasOrigins = async () => true
