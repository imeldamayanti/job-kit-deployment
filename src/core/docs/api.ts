import { base, request, userHeaders, type ApiFailure, type FetchFn, type Session, type SupabaseConfig } from '../sync/api'
import type { DocKind } from './types'

type Failed = { ok: false; reason: ApiFailure }

// RLS returns only the caller's rows.
export async function listDocs(
  config: SupabaseConfig,
  session: Session,
  fetchFn: FetchFn = fetch,
): Promise<{ ok: true; rows: { kind: DocKind; data: unknown; version: number }[] } | Failed> {
  const result = await request(fetchFn, `${base(config)}/rest/v1/user_docs?select=kind,data,version`, { method: 'GET', headers: userHeaders(config, session) })
  if (!result.ok) return result
  const rows = (Array.isArray(result.body) ? result.body : []) as { kind: DocKind; data: unknown; version: number }[]
  return { ok: true, rows: rows.map((row) => ({ kind: row.kind, data: row.data, version: row.version })) }
}

// `expected` is the version we last read (0 when we believe no row exists). The function answers with one of
// { ok: true, version }, { ok: false, reason: 'conflict', version, data } (the server copy to merge with) or { ok: false, reason: 'too-large' }.
export async function putDoc(
  config: SupabaseConfig,
  session: Session,
  kind: DocKind,
  data: unknown,
  expected: number,
  fetchFn: FetchFn = fetch,
): Promise<{ ok: true; version: number } | { ok: false; reason: 'conflict'; version: number; data: unknown } | { ok: false; reason: 'too-large' | ApiFailure }> {
  const result = await request(fetchFn, `${base(config)}/rest/v1/rpc/put_user_doc`, {
    method: 'POST',
    headers: userHeaders(config, session),
    body: JSON.stringify({ p_kind: kind, p_data: data, p_expected: expected }),
  })
  if (!result.ok) return result
  const answer = result.body as { ok?: boolean; reason?: string; version?: number; data?: unknown } | null
  if (answer?.ok === true && typeof answer.version === 'number') return { ok: true, version: answer.version }
  if (answer?.ok === false && answer.reason === 'conflict' && typeof answer.version === 'number') return { ok: false, reason: 'conflict', version: answer.version, data: answer.data ?? null }
  if (answer?.ok === false && answer.reason === 'too-large') return { ok: false, reason: 'too-large' }
  return { ok: false, reason: 'server' }
}
