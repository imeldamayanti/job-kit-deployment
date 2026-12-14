// What the three entrypoints share: CORS for the extension, JSON answers, and a logger that cannot leak a request.

const ALLOWED_HEADERS = 'authorization, apikey, content-type, x-client-info'

// Only the extension's origin and the listed website origins get an Allow-Origin header; any other origin is simply not answered with one.
// Origins match exactly (scheme, host and port), and the answer never uses a wildcard.
export function corsHeaders(req: Request, extensionId: string | undefined, siteOrigins: string[] = []): Record<string, string> {
  const headers: Record<string, string> = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': ALLOWED_HEADERS,
  }
  const origin = req.headers.get('origin')
  if (origin && ((extensionId && origin === `chrome-extension://${extensionId}`) || siteOrigins.includes(origin))) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

// SITE_ORIGINS: comma-separated https origins of the website, e.g. https://job-kit-3rr.pages.dev. Anything that is not a bare https origin is dropped.
export function parseOrigins(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => {
      if (!item.startsWith('https://')) return false
      try {
        return new URL(item).origin === item
      } catch {
        return false
      }
    })
}

export function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'content-type': 'application/json' } })
}

// The stage and the error's message or code, nothing else: never a body, a payload, a token or a key.
export function logFailure(stage: string, error: unknown): void {
  let detail = 'unknown error'
  if (error instanceof Error) {
    const code = (error as { code?: unknown; reason?: unknown }).code ?? (error as { reason?: unknown }).reason
    detail = typeof code === 'string' || typeof code === 'number' ? `${code}: ${error.message}` : error.message
  }
  console.error(`[${stage}] ${detail.slice(0, 300)}`)
}

// Reads a secret, failing with its NAME only.
export function requireEnv(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`missing secret ${name}`)
  return value
}

// A secret that must be a number above zero (a price, a budget, a limit): 0, blank or junk would switch the guard off, so it fails loudly.
export function requireNumber(name: string, options: { integer?: boolean } = {}): number {
  const text = requireEnv(name).trim()
  const value = text === '' ? Number.NaN : Number(text)
  if (!Number.isFinite(value) || value <= 0 || (options.integer && !Number.isInteger(value))) throw new Error(`secret ${name} is not a number`)
  return value
}
