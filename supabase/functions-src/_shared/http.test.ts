// @vitest-environment node
// (happy-dom drops forbidden request headers such as Origin; the Edge runtime does not.)
import { afterEach, describe, expect, it, vi } from 'vitest'
import { corsHeaders, logFailure, parseOrigins, reply, requireNumber } from './http'

const request = (origin: string | null) => new Request('https://f.test/generate', { method: 'OPTIONS', headers: origin === null ? {} : { origin } })

afterEach(() => vi.restoreAllMocks())

describe('corsHeaders', () => {
  it('reflects only the extension origin built from EXTENSION_ID', () => {
    const headers = corsHeaders(request('chrome-extension://abc'), 'abc')
    expect(headers['Access-Control-Allow-Origin']).toBe('chrome-extension://abc')
    expect(headers['Access-Control-Allow-Headers']).toBe('authorization, apikey, content-type, x-client-info')
    expect(headers['Access-Control-Allow-Methods']).toBe('POST, OPTIONS')
  })

  it('omits Allow-Origin for any other origin, a missing origin or an unset id', () => {
    expect(corsHeaders(request('chrome-extension://other'), 'abc')['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request('https://evil.test'), 'abc')['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request(null), 'abc')['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request('chrome-extension://undefined'), undefined)['Access-Control-Allow-Origin']).toBeUndefined()
  })
})

describe('corsHeaders with site origins', () => {
  const SITE = 'https://job-kit-3rr.pages.dev'

  it('reflects an origin from the site allow list, exactly as sent', () => {
    const headers = corsHeaders(request(SITE), 'abc', [SITE])
    expect(headers['Access-Control-Allow-Origin']).toBe(SITE)
    expect(headers['Vary']).toBe('Origin')
  })

  it('still reflects the extension origin when site origins are also set', () => {
    expect(corsHeaders(request('chrome-extension://abc'), 'abc', [SITE])['Access-Control-Allow-Origin']).toBe('chrome-extension://abc')
  })

  it('omits Allow-Origin for an origin that is not on the list, a prefix of it, or a subdomain of it', () => {
    expect(corsHeaders(request('https://evil.test'), 'abc', [SITE])['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request('https://job-kit-3rr.pages.dev.evil.test'), 'abc', [SITE])['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request('https://x.job-kit-3rr.pages.dev'), 'abc', [SITE])['Access-Control-Allow-Origin']).toBeUndefined()
    expect(corsHeaders(request('http://job-kit-3rr.pages.dev'), 'abc', [SITE])['Access-Control-Allow-Origin']).toBeUndefined()
  })

  it('never answers with a wildcard, and defaults to no site origins', () => {
    expect(corsHeaders(request('https://evil.test'), 'abc', [SITE])['Access-Control-Allow-Origin']).not.toBe('*')
    expect(corsHeaders(request(SITE), 'abc')['Access-Control-Allow-Origin']).toBeUndefined()
  })
})

describe('parseOrigins', () => {
  it('splits on commas, trims, drops blanks, and keeps only https origins', () => {
    expect(parseOrigins('https://job-kit-3rr.pages.dev, https://example.test:8443 ,, ')).toEqual([
      'https://job-kit-3rr.pages.dev',
      'https://example.test:8443',
    ])
  })

  it('drops http, paths, wildcards and anything that is not an exact origin', () => {
    expect(parseOrigins('http://job-kit-3rr.pages.dev')).toEqual([])
    expect(parseOrigins('https://job-kit-3rr.pages.dev/app/')).toEqual([])
    expect(parseOrigins('*')).toEqual([])
    expect(parseOrigins('job-kit-3rr.pages.dev')).toEqual([])
  })

  it('returns an empty list for an unset or blank value', () => {
    expect(parseOrigins(undefined)).toEqual([])
    expect(parseOrigins('')).toEqual([])
    expect(parseOrigins('  ')).toEqual([])
  })
})

describe('reply', () => {
  it('answers JSON with the given status and headers', async () => {
    const response = reply(402, { ok: false }, { 'Access-Control-Allow-Origin': 'chrome-extension://abc' })
    expect(response.status).toBe(402)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('chrome-extension://abc')
    expect(await response.json()).toEqual({ ok: false })
  })
})

describe('logFailure', () => {
  it('logs the stage and the error message or code, and nothing else', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    logFailure('settle', new Error('settle_generation failed (500): boom'))
    logFailure('model', Object.assign(new Error('server'), { reason: 'server' }))
    logFailure('apply', 'a string that could be a body')
    expect(spy.mock.calls).toEqual([
      ['[settle] settle_generation failed (500): boom'],
      ['[model] server: server'],
      ['[apply] unknown error'],
    ])
  })
})

describe('requireNumber', () => {
  const stub = (values: Record<string, string>) => vi.stubGlobal('Deno', { env: { get: (name: string) => values[name] } })
  afterEach(() => vi.unstubAllGlobals())

  it('reads a positive number, ignoring surrounding whitespace', () => {
    stub({ A: '1.5', B: ' 0.28 ', C: '3' })
    expect(requireNumber('A')).toBe(1.5)
    expect(requireNumber('B')).toBe(0.28)
    expect(requireNumber('C')).toBe(3)
  })

  it('names the secret, never its value, when it is missing or not a positive number', () => {
    stub({ B: 'x' })
    expect(() => requireNumber('B')).toThrow('secret B is not a number')
    expect(() => requireNumber('C')).toThrow('missing secret C')
  })

  it.each([['0'], [' '], ['\t'], ['abc'], ['-1'], ['Infinity'], ['NaN'], ['0x'], ['1e999']])('refuses %j (it would switch a limit off)', (value) => {
    stub({ P: value })
    expect(() => requireNumber('P')).toThrow('secret P is not a number')
  })

  it('refuses a fraction when an integer is required, as for the rate limit', () => {
    stub({ RATE_LIMIT_PER_HOUR: '1.5' })
    expect(() => requireNumber('RATE_LIMIT_PER_HOUR', { integer: true })).toThrow('secret RATE_LIMIT_PER_HOUR is not a number')
    for (const value of ['0', ' ', 'abc', '-1']) {
      stub({ RATE_LIMIT_PER_HOUR: value })
      expect(() => requireNumber('RATE_LIMIT_PER_HOUR', { integer: true }), value).toThrow()
    }
    stub({ RATE_LIMIT_PER_HOUR: ' 30 ' })
    expect(requireNumber('RATE_LIMIT_PER_HOUR', { integer: true })).toBe(30)
  })
})
