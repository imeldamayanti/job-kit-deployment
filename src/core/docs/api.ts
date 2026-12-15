import { base, request, userHeaders, type ApiFailure, type FetchFn, type Session, type SupabaseConfig } from '../sync/api'
import { DOC_LABELS, type DocKind } from './types'

type Failed = { ok: false; reason: ApiFailure }
export type DocRow = { kind: DocKind; data: unknown; version: number }

// A document can be megabytes (the feed); on a slow link its transfer needs longer than a plain request.
export const DOC_TRANSFER_TIMEOUT_MS = 60_000

const KINDS = new Set<string>(Object.keys(DOC_LABELS))
const isKind = (kind: unknown): kind is DocKind => typeof kind === 'string' && KINDS.has(kind)

// RLS returns only the caller's rows. The versions come first (small); the data only of the kinds in `since` whose server
// version is newer than the one given there (the cache's, 0 when it has none). Kinds left out of `since` are not read.
// An answer that is not a list is a server failure, never an empty account; rows of an unknown kind are dropped.
export async function listDocs(
  config: SupabaseConfig,
  session: Session,
  since: Partial<Record<DocKind, number>>,
  fetchFn: FetchFn = fetch,
): Promise<{ ok: true; rows: DocRow[] } | Failed> {
  const headers = userHeaders(config, session)
  const listed = await request(fetchFn, `${base(config)}/rest/v1/user_docs?select=kind,version`, { method: 'GET', headers })
  if (!listed.ok) return listed
  if (!Array.isArray(listed.body)) return { ok: false, reason: 'server' }
  const wanted = (listed.body as { kind?: unknown; version?: unknown }[])
    .filter((row) => isKind(row.kind) && typeof row.version === 'number' && since[row.kind] !== undefined && row.version > since[row.kind]!)
    .map((row) => row.kind as DocKind)
  if (wanted.length === 0) return { ok: true, rows: [] }
  const url = `${base(config)}/rest/v1/user_docs?select=kind,data,version&kind=in.(${wanted.join(',')})`
  const read = await request(fetchFn, url, { method: 'GET', headers }, DOC_TRANSFER_TIMEOUT_MS)
  if (!read.ok) return read
  if (!Array.isArray(read.body)) return { ok: false, reason: 'server' }
  const rows = (read.body as { kind?: unknown; data?: unknown; version?: unknown }[]).filter(
    (row): row is DocRow => isKind(row.kind) && wanted.includes(row.kind) && typeof row.version === 'number',
  )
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
  }, DOC_TRANSFER_TIMEOUT_MS)
  if (!result.ok) return result
  const answer = result.body as { ok?: boolean; reason?: string; version?: number; data?: unknown } | null
  if (answer?.ok === true && typeof answer.version === 'number') return { ok: true, version: answer.version }
  if (answer?.ok === false && answer.reason === 'conflict' && typeof answer.version === 'number') return { ok: false, reason: 'conflict', version: answer.version, data: answer.data ?? null }
  if (answer?.ok === false && answer.reason === 'too-large') return { ok: false, reason: 'too-large' }
  return { ok: false, reason: 'server' }
}
