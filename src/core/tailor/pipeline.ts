import type { Application, TailoredCv } from '../applications/types'
import { AiError, aiErrorMessage, type AiFailure } from '../ai/errors'
import { RemoteRefusal, type GenerateError, type RemoteDocument } from '../generate/protocol'
import type { AiUsage, ScoringClient } from '../ai/score'
import type { Profile } from '../profile/types'
import { coverage } from './coverage'
import { assemble, validateGrounded, violationMessage } from './grounded'
import { profileHash } from './hash'
import { parseOutput } from './parse'
import { pseudonymize } from './privacy'
import { cvSystem, cvUserPrompt } from './prompt'
import { CV_LANG, type Lang } from './language'
import type { TailorOutput, Violation } from './types'

export type TailorInput = {
  profile: Profile
  application: Application
  now: Date
  newId: () => string
  maxTokens?: number
  // The CV's language, picked on the CV tab. English when left out.
  lang?: Lang
} & AiSource

// Where the AI answer comes from: the person's own provider, or the server (`remote`), which holds the key and the model.
export type AiSource =
  | { client: ScoringClient; key: string; model: string; remote?: RemoteDocument }
  | { remote: RemoteDocument; client?: ScoringClient; key?: string; model?: string }

// One call for a CV or letter. A refusal from the server is not an error to throw: it comes back as `refused`.
export async function askForDocument(
  source: AiSource,
  local: { system: string; user: string; maxTokens: number },
  remoteRequest: Parameters<RemoteDocument>[0],
): Promise<{ ok: true; text: string; usage: AiUsage; remote: { fallback: boolean } | null } | { ok: false; failure: TailorFailure }> {
  try {
    if (source.remote) {
      const reply = await source.remote(remoteRequest)
      return { ok: true, text: reply.text, usage: reply.usage, remote: { fallback: reply.fallback === true } }
    }
    // The union guarantees these three when there is no remote.
    const { client, key, model } = source as { client: ScoringClient; key: string; model: string }
    const reply = await client.complete({ key, model, ...local })
    return { ok: true, text: reply.text, usage: reply.usage, remote: null }
  } catch (error) {
    if (error instanceof RemoteRefusal) {
      return { ok: false, failure: { ok: false, reason: 'refused', refused: error.code, message: error.message, usage: NO_TOKENS, violations: error.violations } }
    }
    const ai = error instanceof AiError ? error.reason : 'network'
    return { ok: false, failure: { ok: false, reason: 'ai', ai, message: aiErrorMessage(ai), usage: NO_TOKENS } }
  }
}

// What the AI left empty is filled from the Profile as written (T45), and the server does not charge for it (spec §6).
export const usesFallback = (output: TailorOutput): boolean => output.experience.length === 0 || output.experience.some((e) => e.bullets.every((b) => b.trim() === ''))

// The server refunds only when the AI wrote no bullet at all. One blank experience among written ones (an empty description,
// or one sent on purpose to get a free CV) still leaves a CV the AI wrote, so it keeps the charge.
export const nothingWritten = (output: TailorOutput): boolean => output.experience.every((e) => e.bullets.every((b) => b.trim() === ''))

// The server answered and took the credit (it does not for a fallback answer), and then the check on this device turned the
// answer down. Nothing is refunded from here, so the message says so plainly instead of promising it back.
export const CHARGED_NOTE = '1 kredit sudah terpakai.'
export const chargedNote = (remote: { fallback: boolean } | null): string => (remote !== null && !remote.fallback ? ` ${CHARGED_NOTE}` : '')

export const NO_TOKENS: AiUsage = { inputTokens: 0, outputTokens: 0 }
const MAX_SHOWN = 3

// What the person reads when a CV or letter is refused: the first few reasons, and how many more there were.
export function ungroundedMessage(violations: Violation[]): string {
  const shown = violations.slice(0, MAX_SHOWN).map(violationMessage).join(' ')
  const more = violations.length > MAX_SHOWN ? ` Dan ${violations.length - MAX_SHOWN} lainnya.` : ''
  return `Hasil AI ditolak karena memuat hal yang tidak ada di profilmu. ${shown}${more}`
}

// A failure leaves no CV behind (PRD §8): the caller keeps the earlier one and shows `message`.
export type TailorFailure = {
  ok: false
  reason: 'no-text' | 'ai' | 'unreadable' | 'ungrounded' | 'refused'
  message: string
  usage: AiUsage
  ai?: AiFailure
  // Set with reason 'refused': the server said no (no credit, over budget, facts not in the Profile, ...).
  refused?: GenerateError
  violations?: Violation[]
}
export type TailorSuccess = { ok: true; cv: TailoredCv; usage: AiUsage; fallback: boolean }

// Buat CV (RFC §3.3c): payload without identity → one AI call → read the shape → put the real names back →
// reject what the Profile does not support → coverage → CV. Only the AI's wording is kept; titles, companies, schools
// and dates come from the Profile.
export async function tailorCv(input: TailorInput): Promise<TailorSuccess | TailorFailure> {
  const { profile, application, now, newId, maxTokens = 3000, lang = CV_LANG } = input
  const { title, description } = application.job
  if (description.trim() === '') return { ok: false, reason: 'no-text', message: 'Tempel teks lowongan dulu.', usage: NO_TOKENS }

  const hidden = pseudonymize(profile)
  const reply = await askForDocument(
    input,
    { system: cvSystem(lang), user: cvUserPrompt({ title, description }, hidden.payload), maxTokens },
    { kind: 'cv', job: { title, description }, payload: hidden.payload, lang },
  )
  if (!reply.ok) return reply.failure
  const usage = reply.usage

  const parsed = parseOutput(reply.text)
  if (!parsed.ok) return { ok: false, reason: 'unreadable', message: parsed.reason + chargedNote(reply.remote), usage }

  const output = hidden.restoreOutput(parsed.output)
  const grounding = validateGrounded(output, profile)
  if (!grounding.ok) {
    return { ok: false, reason: 'ungrounded', message: ungroundedMessage(grounding.violations) + chargedNote(reply.remote), usage, violations: grounding.violations }
  }

  // What the AI left empty is filled from the Profile as written, so a weak answer never gives an empty CV (T45).
  const doc = assemble(profile, output)
  const parts = { skills: doc.skills, experience: doc.experience.map((e) => ({ sourceId: e.sourceId, bullets: e.bullets })), education: doc.education.map((e) => e.id) }
  // A credit claim follows the server's flag; the own-key build, which has no credit, keeps its own count of an empty answer.
  const fallback = reply.remote ? reply.remote.fallback : usesFallback(output)
  const cv: TailoredCv = {
    id: newId(),
    applicationId: application.id,
    createdAt: now.toISOString(),
    profileHash: profileHash(profile),
    coverage: coverage(parsed.requirements, doc, parsed.claimed),
    edited: false,
    ...parts,
    aiVersion: structuredClone(parts),
    ...(lang === 'id' && { lang: 'id' as const }),
  }
  return { ok: true, cv, usage, fallback }
}
