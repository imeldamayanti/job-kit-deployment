// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(join(__dirname, '../../../supabase', rel), 'utf8')
const authStub = read('test/auth-stub.sql')
const docsSql = read('docs.sql')

type PutResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'conflict'; version: number; data: unknown }
  | { ok: false; reason: 'too-large' }

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(authStub)
  // Supabase lets API roles resolve auth.uid(); the stub does not grant it.
  await db.exec('grant usage on schema auth to anon, authenticated')
  await db.exec(docsSql)
}, 60_000)

afterEach(async () => {
  await db.close()
})

async function addUser(): Promise<string> {
  const id = randomUUID()
  await db.query('insert into auth.users (id) values ($1)', [id])
  return id
}

// Runs fn the way PostgREST would: as the authenticated role with the user's JWT subject.
async function asUser<T>(user: string, fn: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user])
  await db.exec('set role authenticated')
  try {
    return await fn()
  } finally {
    await db.exec('reset role')
  }
}

async function put(user: string, kind: string, data: unknown, expected: number): Promise<PutResult> {
  return asUser(user, async () => {
    const { rows } = await db.query<{ r: PutResult }>('select public.put_user_doc($1, $2::jsonb, $3) as r', [
      kind,
      JSON.stringify(data),
      expected,
    ])
    const row = rows[0]
    if (!row) throw new Error('put_user_doc returned no row')
    return row.r
  })
}

async function rowsFor(user: string) {
  return asUser(user, async () => {
    const { rows } = await db.query<{ kind: string; data: unknown; version: number }>(
      'select kind, data, version from public.user_docs order by kind',
    )
    return rows
  })
}

describe('put_user_doc', () => {
  it('creates a row at version 1 and bumps it with the right expected version', async () => {
    const a = await addUser()
    expect(await put(a, 'profile', { a: 1 }, 0)).toEqual({ ok: true, version: 1 })
    expect(await put(a, 'profile', { a: 2 }, 1)).toEqual({ ok: true, version: 2 })
    expect(await rowsFor(a)).toEqual([{ kind: 'profile', data: { a: 2 }, version: 2 }])
  })

  it('reports a conflict with the server version and data when expected is stale', async () => {
    const a = await addUser()
    await put(a, 'profile', { a: 1 }, 0)
    await put(a, 'profile', { a: 2 }, 1)
    expect(await put(a, 'profile', { a: 3 }, 1)).toEqual({ ok: false, reason: 'conflict', version: 2, data: { a: 2 } })
    expect((await rowsFor(a))[0]).toMatchObject({ data: { a: 2 }, version: 2 })
  })

  it('reports a conflict when expected is 0 but the row already exists', async () => {
    const a = await addUser()
    await put(a, 'feed', { x: 1 }, 0)
    expect(await put(a, 'feed', { x: 2 }, 0)).toEqual({ ok: false, reason: 'conflict', version: 1, data: { x: 1 } })
  })

  it('reports a conflict when the row does not exist but expected is above 0', async () => {
    const a = await addUser()
    const res = await put(a, 'feed', { x: 1 }, 3)
    expect(res).toMatchObject({ ok: false, reason: 'conflict', version: 0 })
    expect(await rowsFor(a)).toEqual([])
  })

  it('keeps users apart: B sees nothing of A and only changes their own row', async () => {
    const a = await addUser()
    const b = await addUser()
    await put(a, 'profile', { owner: 'a' }, 0)
    expect(await rowsFor(b)).toEqual([])
    expect(await put(b, 'profile', { owner: 'b' }, 0)).toEqual({ ok: true, version: 1 })
    expect(await rowsFor(a)).toEqual([{ kind: 'profile', data: { owner: 'a' }, version: 1 }])
    expect(await rowsFor(b)).toEqual([{ kind: 'profile', data: { owner: 'b' }, version: 1 }])
  })

  it('rejects a kind outside the allowed list', async () => {
    const a = await addUser()
    await expect(put(a, 'aiKey', { k: 'secret' }, 0)).rejects.toThrow(/check constraint/i)
  })

  it('rejects data over 4000000 bytes and leaves the row unchanged', async () => {
    const a = await addUser()
    await put(a, 'applications', { ok: true }, 0)
    const big = { blob: 'x'.repeat(4_000_001) }
    expect(await put(a, 'applications', big, 1)).toEqual({ ok: false, reason: 'too-large' })
    expect(await rowsFor(a)).toEqual([{ kind: 'applications', data: { ok: true }, version: 1 }])
  })

  it('denies a direct insert or update by authenticated', async () => {
    const a = await addUser()
    await put(a, 'profile', { a: 1 }, 0)
    await expect(
      asUser(a, () => db.query(`insert into public.user_docs (kind, data, version) values ('feed', '{}', 1)`)),
    ).rejects.toThrow(/permission denied/i)
    await expect(
      asUser(a, () => db.query(`update public.user_docs set data = '{}' where kind = 'profile'`)),
    ).rejects.toThrow(/permission denied/i)
  })

  it('denies anon from calling put_user_doc', async () => {
    await db.exec('set role anon')
    try {
      await expect(db.query(`select public.put_user_doc('profile', '{}', 0)`)).rejects.toThrow(/permission denied/i)
    } finally {
      await db.exec('reset role')
    }
  })

  it('lets a user remove only their own rows', async () => {
    const a = await addUser()
    const b = await addUser()
    await put(a, 'profile', { a: 1 }, 0)
    await put(b, 'profile', { b: 1 }, 0)
    await asUser(b, () => db.query('delete from public.user_docs'))
    expect(await rowsFor(a)).toHaveLength(1)
    expect(await rowsFor(b)).toHaveLength(0)
  })

  it('removes the rows when the auth user is deleted', async () => {
    const a = await addUser()
    const b = await addUser()
    await put(a, 'profile', { a: 1 }, 0)
    await put(b, 'profile', { b: 1 }, 0)
    await db.query('delete from auth.users where id = $1', [a])
    const { rows } = await db.query<{ user_id: string }>('select user_id from public.user_docs')
    expect(rows.map((r) => r.user_id)).toEqual([b])
  })
})
