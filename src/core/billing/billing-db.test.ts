// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const read = (rel: string) => readFileSync(join(__dirname, '../../../supabase', rel), 'utf8')
const authStub = read('test/auth-stub.sql')
const billingSql = read('billing.sql')

type Account = {
  user_id: string
  credits: number
  unlocked_at: Date | null
  trial_granted_at: Date | null
  credits_expire_at: Date | null
}

// Trial credits per new email (billing.sql, ensure_account).
const TRIAL = 20
// Sign-ups that get the trial, in total (billing.sql, ensure_account).
const TRIAL_QUOTA = 20

let db: PGlite

beforeEach(async () => {
  db = new PGlite()
  await db.exec(authStub)
  await db.exec(billingSql)
}, 60_000)

// The ledger is the audit trail: its sum must equal the balance after every scenario.
afterEach(async () => {
  const { rows } = await db.query<{ user_id: string; credits: number; ledger: number }>(`
    select a.user_id, a.credits, coalesce(sum(l.delta), 0)::int as ledger
    from public.accounts a left join public.credit_ledger l on l.user_id = a.user_id
    group by a.user_id, a.credits`)
  for (const r of rows) expect(r.ledger, `ledger vs balance for ${r.user_id}`).toBe(r.credits)
  await db.close()
})

async function addUser(email?: string | null): Promise<string> {
  const id = randomUUID()
  await db.query('insert into auth.users (id, email) values ($1, $2)', [id, email === undefined ? `u${id.replaceAll('-', '')}@gmail.com` : email])
  return id
}

async function ensureAccount(user: string): Promise<Account> {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user])
  const { rows } = await db.query<Account>('select * from public.ensure_account()')
  return one(rows)
}

async function account(user: string): Promise<Account> {
  const { rows } = await db.query<Account>('select * from public.accounts where user_id = $1', [user])
  return one(rows)
}

// Moves a balance the way an operator would, keeping the ledger in step.
async function adjust(user: string, delta: number) {
  await db.query('update public.accounts set credits = credits + $2 where user_id = $1', [user, delta])
  await db.query(`insert into public.credit_ledger (user_id, delta, reason) values ($1, $2, 'admin_grant')`, [user, delta])
}

async function reserve(user: string, kind = 'cv', cost = 1): Promise<string> {
  const { rows } = await db.query<{ id: string }>('select public.reserve_credits($1, $2, $3) as id', [user, kind, cost])
  return one(rows).id
}

async function settle(id: string, ok: boolean, reason: string | null = null, cost = 0.001) {
  const { rows } = await db.query<{ balance: number }>(
    'select public.settle_generation($1, $2, $3, $4, $5, $6, $7) as balance',
    [id, ok, reason, 'deepseek-flash', 100, 50, cost],
  )
  return one(rows).balance
}

async function ledgerRows(user: string) {
  const { rows } = await db.query<{ delta: number; reason: string }>(
    'select delta, reason from public.credit_ledger where user_id = $1 order by id',
    [user],
  )
  return rows
}

async function newPurchase(user: string) {
  const { rows } = await db.query<{ id: string; status: string; amount_idr: number; credits: number; expires_at: Date }>(
    `select * from public.create_purchase($1, 'basic')`,
    [user],
  )
  return one(rows)
}

async function pay(purchase: string, status = 'PAID', amount = 20000, reference = 'T123') {
  const { rows } = await db.query<{ s: string }>('select public.apply_payment($1, $2, $3, $4) as s', [
    purchase,
    reference,
    status,
    amount,
  ])
  return one(rows).s
}

function one<T>(rows: T[]): T {
  const row = rows[0]
  if (!row) throw new Error('expected one row')
  return row
}

const daysFromNow = (d: Date) => (d.getTime() - Date.now()) / 86_400_000

describe('trial credits (ensure_account)', () => {
  it('gives 20 trial credits once, expiring in a year', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const acct = await ensureAccount(user)
    expect(acct.credits).toBe(TRIAL)
    expect(acct.trial_granted_at).not.toBeNull()
    expect((await ledgerRows(user)).filter((r) => r.reason === 'trial')).toHaveLength(1)
    expect(daysFromNow(acct.credits_expire_at!)).toBeCloseTo(365, 0)
  })

  it('gives the trial to the first 20 sign-ups only, and the quota does not refill the next day', async () => {
    for (let i = 0; i < TRIAL_QUOTA; i++) expect((await ensureAccount(await addUser())).credits).toBe(TRIAL)
    const late = await ensureAccount(await addUser())
    expect(late.credits).toBe(0)
    expect(late.trial_granted_at).toBeNull()
    expect(late.credits_expire_at).toBeNull()
    await db.query(`update public.trial_grants set granted_at = now() - interval '3 days'`)
    expect((await ensureAccount(await addUser())).credits).toBe(0)
  }, 60_000)

  it('does not count trials given before the quota existed (in_quota false)', async () => {
    await db.query(`insert into public.trial_grants (email_key, in_quota) values ('lama', false)`)
    for (let i = 0; i < TRIAL_QUOTA; i++) expect((await ensureAccount(await addUser())).credits).toBe(TRIAL)
    expect((await ensureAccount(await addUser())).credits).toBe(0)
  }, 60_000)

  it('gives the trial once per email: deleting the account and signing up again gives nothing', async () => {
    const first = await addUser('Tes@Outlook.com')
    expect((await ensureAccount(first)).credits).toBe(TRIAL)
    await db.query('delete from auth.users where id = $1', [first])

    const again = await ensureAccount(await addUser('tes@outlook.com'))
    expect(again.credits).toBe(0)
    expect(again.trial_granted_at).toBeNull()
  })

  it('treats Gmail dots and any +tag as the same email, but not dots elsewhere', async () => {
    expect((await ensureAccount(await addUser('imelda.sari@gmail.com'))).credits).toBe(TRIAL)
    expect((await ensureAccount(await addUser('ImeldaSari+kerja@googlemail.com'))).credits).toBe(0)
    expect((await ensureAccount(await addUser('a.b@yahoo.com'))).credits).toBe(TRIAL)
    expect((await ensureAccount(await addUser('ab+x@yahoo.com'))).credits).toBe(TRIAL)
    expect((await ensureAccount(await addUser('ab@yahoo.com'))).credits).toBe(0)
  })

  it('keeps the quota used after the accounts that used it are deleted', async () => {
    const users: string[] = []
    for (let i = 0; i < TRIAL_QUOTA; i++) {
      const user = await addUser()
      await ensureAccount(user)
      users.push(user)
    }
    await db.query('delete from auth.users where id = any($1::uuid[])', [users])
    expect((await ensureAccount(await addUser())).credits).toBe(0)
  }, 60_000)

  // Security audit M2: throwaway inboxes and own domains cannot be told apart per person, so only big providers get the trial.
  it('gives the trial only to Gmail, Yahoo, Outlook/Hotmail/Live and iCloud addresses', async () => {
    for (const email of ['budi@outlook.com', 'budi@hotmail.com', 'budi@live.com', 'budi@icloud.com', 'budi@yahoo.co.id', 'budi@ymail.com']) {
      expect((await ensureAccount(await addUser(email))).credits, email).toBe(TRIAL)
    }
    for (const email of ['budi@example.com', 'budi@mailinator.com', 'budi@perusahaan.co.id', 'budi@gmail.com.evil.test']) {
      const acct = await ensureAccount(await addUser(email))
      expect(acct.credits, email).toBe(0)
      expect(acct.trial_granted_at, email).toBeNull()
    }
    const { rows } = await db.query<{ n: number }>('select count(*)::int as n from public.trial_grants')
    expect(one(rows).n).toBe(6)
  })

  it('treats a Yahoo -keyword address as the same email', async () => {
    expect((await ensureAccount(await addUser('budi@yahoo.com'))).credits).toBe(TRIAL)
    expect((await ensureAccount(await addUser('budi-kerja@yahoo.com'))).credits).toBe(0)
    expect((await ensureAccount(await addUser('budi-lain@ymail.com'))).credits).toBe(TRIAL)
  })

  it('gives no trial to a user without an email', async () => {
    const acct = await ensureAccount(await addUser(null))
    expect(acct.credits).toBe(0)
    expect(acct.trial_granted_at).toBeNull()
  })

  it('stores only a hash of the email, never the address', async () => {
    await ensureAccount(await addUser('rahasia@gmail.com'))
    const { rows } = await db.query<{ email_key: string }>('select email_key from public.trial_grants')
    expect(rows).toHaveLength(1)
    expect(one(rows).email_key).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a caller who is not signed in', async () => {
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`)
    await expect(db.query('select * from public.ensure_account()')).rejects.toThrow(/unauthenticated/)
  })
})

describe('reserve and settle', () => {
  it('reserves under a row lock: balance 1, two reserves leave one insufficient', async () => {
    const user = await addUser()
    await ensureAccount(user)
    await adjust(user, 1 - TRIAL)
    // pglite serves one connection, so the two calls run back to back; `for update` is checked in sql.test.ts.
    const results = await Promise.allSettled([reserve(user), reserve(user)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(failed.reason.message).toBe('insufficient')
    expect((await account(user)).credits).toBe(0)
  })

  it('rejects reserve when credits_expire_at has passed', async () => {
    const user = await addUser()
    await ensureAccount(user)
    await db.query(`update public.accounts set credits_expire_at = now() - interval '1 day' where user_id = $1`, [user])
    await expect(reserve(user)).rejects.toThrow(/^expired$/)
    expect((await account(user)).credits).toBe(TRIAL)
  })

  it('rejects a reserve for a user with no account', async () => {
    await expect(reserve(await addUser())).rejects.toThrow(/^insufficient$/)
  })

  it('settle ok keeps the charge; settle fail refunds once even if called twice', async () => {
    const user = await addUser()
    await ensureAccount(user)

    const kept = await reserve(user)
    expect(await settle(kept, true)).toBe(TRIAL - 1)
    expect(await settle(kept, false, 'late')).toBe(TRIAL - 1) // already done: no effect

    const failed = await reserve(user, 'letter')
    expect((await account(user)).credits).toBe(TRIAL - 2)
    expect(await settle(failed, false, 'model-error')).toBe(TRIAL - 1)
    expect(await settle(failed, false, 'model-error')).toBe(TRIAL - 1)
    expect(await settle(failed, true)).toBe(TRIAL - 1)

    const { rows } = await db.query<{ status: string; refund_reason: string | null; model: string | null; finished_at: Date | null }>(
      'select status, refund_reason, model, finished_at from public.generations where id = $1',
      [failed],
    )
    expect(one(rows)).toMatchObject({ status: 'refunded', refund_reason: 'model-error', model: 'deepseek-flash' })
    expect(one(rows).finished_at).not.toBeNull()
    expect((await ledgerRows(user)).filter((r) => r.reason === 'refund')).toHaveLength(1)
  })
})

describe('payments', () => {
  it('apply_payment PAID credits 50, sets unlocked_at and expiry, and is idempotent', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id)).toBe('paid')
    expect(await pay(p.id)).toBe('paid')
    const acct = await account(user)
    expect(acct.credits).toBe(TRIAL + 50)
    expect(acct.unlocked_at).not.toBeNull()
    expect(daysFromNow(acct.credits_expire_at!)).toBeCloseTo(365, 0)
    expect((await ledgerRows(user)).filter((r) => r.reason === 'purchase')).toEqual([{ delta: 50, reason: 'purchase' }])
    const { rows } = await db.query<{ status: string; paid_at: Date; gateway_reference: string }>(
      'select status, paid_at, gateway_reference from public.purchases where id = $1',
      [p.id],
    )
    expect(one(rows).status).toBe('paid')
    expect(one(rows).paid_at).not.toBeNull()
    expect(one(rows).gateway_reference).toBe('T123')
  })

  it('apply_payment with a different amount marks mismatch and adds nothing', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'PAID', 10000)).toBe('mismatch')
    expect(await pay(p.id, 'PAID', 20000)).toBe('mismatch') // a settled row is never reopened
    const acct = await account(user)
    expect(acct.credits).toBe(TRIAL)
    expect(acct.unlocked_at).toBeNull()
  })

  it('apply_payment PAID after expired still credits (money already received)', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'EXPIRED')).toBe('expired')
    expect(await pay(p.id, 'PAID')).toBe('paid')
    expect((await account(user)).credits).toBe(TRIAL + 50)
  })

  it('apply_payment FAILED ends a pending purchase and ignores an unknown status', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'UNPAID')).toBe('pending')
    expect(await pay(p.id, 'FAILED')).toBe('failed')
    expect((await account(user)).credits).toBe(TRIAL)
  })

  it('apply_payment rejects an unknown purchase', async () => {
    await expect(pay(randomUUID())).rejects.toThrow(/not_found/)
  })

  it('apply_payment keeps the money record when the account was already deleted', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await db.query('delete from auth.users where id = $1', [user])
    expect(await pay(p.id)).toBe('paid')
  })

  it('create_purchase returns the same pending purchase while it is still valid', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const a = await newPurchase(user)
    const b = await newPurchase(user)
    expect(b.id).toBe(a.id)
    expect(a).toMatchObject({ status: 'pending', amount_idr: 20000, credits: 50 })
    expect((a.expires_at.getTime() - Date.now()) / 60_000).toBeCloseTo(30, 0)

    await db.query(`update public.purchases set expires_at = now() - interval '1 minute' where id = $1`, [a.id])
    expect((await newPurchase(user)).id).not.toBe(a.id)
  })

  it('create_purchase rejects an unknown or inactive package', async () => {
    const user = await addUser()
    await expect(db.query(`select * from public.create_purchase($1, 'nope')`, [user])).rejects.toThrow(/unknown_package/)
    await db.query(`update public.packages set active = false where id = 'basic'`)
    await expect(newPurchase(user)).rejects.toThrow(/unknown_package/)
  })

  it('attach_gateway stores the reference and QR url on a pending purchase and returns the recorded QR', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    const { rows: attached } = await db.query<{ qr: string }>('select public.attach_gateway($1, $2, $3) as qr', [p.id, 'T999', 'https://qr.example/x.png'])
    expect(one(attached).qr).toBe('https://qr.example/x.png')
    const { rows } = await db.query<{ gateway_reference: string; qr_url: string }>(
      'select gateway_reference, qr_url from public.purchases where id = $1',
      [p.id],
    )
    expect(one(rows)).toEqual({ gateway_reference: 'T999', qr_url: 'https://qr.example/x.png' })
    await expect(
      db.query('select public.attach_gateway($1, $2, $3)', [randomUUID(), 'T1', 'u']),
    ).rejects.toThrow(/not_found/)
  })

  it('attach_gateway is first-writer-wins: a second attach changes nothing and returns the recorded QR', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await db.query('select public.attach_gateway($1, $2, $3)', [p.id, 'T-first', 'https://qr.example/first.png'])
    const { rows: second } = await db.query<{ qr: string }>('select public.attach_gateway($1, $2, $3) as qr', [p.id, 'T-second', 'https://qr.example/second.png'])
    expect(one(second).qr).toBe('https://qr.example/first.png')
    const { rows } = await db.query<{ gateway_reference: string; qr_url: string }>('select gateway_reference, qr_url from public.purchases where id = $1', [p.id])
    expect(one(rows)).toEqual({ gateway_reference: 'T-first', qr_url: 'https://qr.example/first.png' })
  })

  it('attach_gateway still returns the recorded QR once the purchase is paid, and refuses a paid purchase that never had one', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await db.query('select public.attach_gateway($1, $2, $3)', [p.id, 'T-first', 'https://qr.example/first.png'])
    expect(await pay(p.id, 'PAID', 20000, 'T-first')).toBe('paid')
    const { rows } = await db.query<{ qr: string }>('select public.attach_gateway($1, $2, $3) as qr', [p.id, 'T-second', 'https://qr.example/second.png'])
    expect(one(rows).qr).toBe('https://qr.example/first.png')

    const q = await newPurchase(await addUser())
    expect(await pay(q.id, 'PAID', 20000, 'T-early')).toBe('paid')
    await expect(db.query('select public.attach_gateway($1, $2, $3)', [q.id, 'T-late', 'https://qr.example/late.png'])).rejects.toThrow(/not_found/)
  })

  it('apply_payment tells a second payment of another transaction from a repeated callback, and credits nothing extra', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'PAID', 20000, 'T-first')).toBe('paid')
    expect(await pay(p.id, 'PAID', 20000, 'T-first')).toBe('paid') // the same callback again
    expect(await pay(p.id, 'PAID', 20000, 'T-orphan')).toBe('duplicate')
    expect(await pay(p.id, 'PAID', 20000, 'T-orphan')).toBe('duplicate')
    expect((await account(user)).credits).toBe(TRIAL + 50)
    expect((await ledgerRows(user)).filter((r) => r.reason === 'purchase')).toEqual([{ delta: 50, reason: 'purchase' }])
    const { rows } = await db.query<{ status: string; gateway_reference: string }>('select status, gateway_reference from public.purchases where id = $1', [p.id])
    expect(one(rows)).toEqual({ status: 'paid', gateway_reference: 'T-first' })
  })

  it('apply_payment does not call a non-PAID status on a paid purchase a duplicate', async () => {
    const p = await newPurchase(await addUser())
    expect(await pay(p.id, 'PAID', 20000, 'T-first')).toBe('paid')
    expect(await pay(p.id, 'EXPIRED', 20000, 'T-orphan')).toBe('paid')
    expect(await pay(p.id, 'REFUND', 20000, 'T-orphan')).toBe('paid')
  })

  it('apply_payment ignores EXPIRED and FAILED of a gateway transaction other than the recorded one (an orphan charge)', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await db.query('select public.attach_gateway($1, $2, $3)', [p.id, 'T-real', 'https://qr.example/real.png'])
    expect(await pay(p.id, 'EXPIRED', 20000, 'T-orphan')).toBe('pending')
    expect(await pay(p.id, 'FAILED', 20000, 'T-orphan')).toBe('pending')
    // The recorded transaction still ends it, and can still be paid afterwards.
    expect(await pay(p.id, 'EXPIRED', 20000, 'T-real')).toBe('expired')
    expect(await pay(p.id, 'PAID', 20000, 'T-real')).toBe('paid')
    expect((await account(user)).credits).toBe(TRIAL + 50)
  })

  it('apply_payment still credits the recorded transaction after an orphan charge was refused', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await db.query('select public.attach_gateway($1, $2, $3)', [p.id, 'T-real', 'https://qr.example/real.png'])
    expect(await pay(p.id, 'FAILED', 20000, 'T-orphan')).toBe('pending')
    expect(await pay(p.id, 'PAID', 20000, 'T-real')).toBe('paid')
    expect((await account(user)).credits).toBe(TRIAL + 50)
  })

  it('apply_payment treats PAID on a failed purchase like one on an expired purchase: credited when the amount matches', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'FAILED')).toBe('failed')
    expect(await pay(p.id, 'PAID')).toBe('paid')
    const acct = await account(user)
    expect(acct.credits).toBe(TRIAL + 50)
    expect(acct.unlocked_at).not.toBeNull()
    expect((await ledgerRows(user)).filter((r) => r.reason === 'purchase')).toEqual([{ delta: 50, reason: 'purchase' }])
    expect(await pay(p.id, 'PAID')).toBe('paid') // still idempotent
    expect((await account(user)).credits).toBe(TRIAL + 50)
  })

  it('apply_payment marks a PAID with another amount on a failed purchase mismatch', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    expect(await pay(p.id, 'FAILED')).toBe('failed')
    expect(await pay(p.id, 'PAID', 1)).toBe('mismatch')
    expect((await account(user)).credits).toBe(TRIAL)
  })

  it('a purchase zeroes an expired balance that was not swept yet, with an expire ledger row, before adding the credits', async () => {
    const user = await addUser()
    await ensureAccount(user)
    await db.query(`update public.accounts set credits_expire_at = now() - interval '1 day' where user_id = $1`, [user])
    const p = await newPurchase(user)
    expect(await pay(p.id)).toBe('paid')
    const acct = await account(user)
    expect(acct.credits).toBe(50)
    expect(daysFromNow(acct.credits_expire_at!)).toBeCloseTo(365, 0)
    expect((await ledgerRows(user)).slice(-2)).toEqual([{ delta: -TRIAL, reason: 'expire' }, { delta: 50, reason: 'purchase' }])
  })

  it('a purchase adds an empty or still valid balance to nothing extra: no expire row', async () => {
    const empty = await addUser()
    await ensureAccount(empty)
    await adjust(empty, -TRIAL)
    await db.query(`update public.accounts set credits_expire_at = now() - interval '1 day' where user_id = $1`, [empty])
    await pay((await newPurchase(empty)).id)
    expect((await account(empty)).credits).toBe(50)
    expect((await ledgerRows(empty)).filter((r) => r.reason === 'expire')).toHaveLength(0)

    const valid = await addUser()
    await ensureAccount(valid)
    await pay((await newPurchase(valid)).id, 'PAID', 20000, 'T-valid')
    expect((await account(valid)).credits).toBe(TRIAL + 50)
    expect((await ledgerRows(valid)).filter((r) => r.reason === 'expire')).toHaveLength(0)
  })

  it('a purchase extends the expiry of the whole balance to now + 1 year', async () => {
    const user = await addUser()
    await ensureAccount(user)
    await db.query(`update public.accounts set credits_expire_at = now() + interval '10 days' where user_id = $1`, [user])
    const p = await newPurchase(user)
    await pay(p.id)
    const acct = await account(user)
    expect(acct.credits).toBe(TRIAL + 50)
    expect(daysFromNow(acct.credits_expire_at!)).toBeCloseTo(365, 0)
  })
})

describe('expiry and reaping', () => {
  it('expire_credits zeroes overdue balances with an expire ledger row', async () => {
    const overdue = await addUser()
    const fresh = await addUser()
    const empty = await addUser()
    await ensureAccount(overdue)
    await ensureAccount(fresh)
    await ensureAccount(empty)
    await adjust(empty, -TRIAL)
    await db.query(
      `update public.accounts set credits_expire_at = now() - interval '1 day' where user_id in ($1, $2)`,
      [overdue, empty],
    )
    const { rows } = await db.query<{ n: number }>('select public.expire_credits() as n')
    expect(one(rows).n).toBe(1)
    expect((await account(overdue)).credits).toBe(0)
    expect((await account(fresh)).credits).toBe(TRIAL)
    expect((await ledgerRows(overdue)).at(-1)).toEqual({ delta: -TRIAL, reason: 'expire' })
    expect((await ledgerRows(empty)).filter((r) => r.reason === 'expire')).toHaveLength(0)
    expect(one((await db.query<{ n: number }>('select public.expire_credits() as n')).rows).n).toBe(0)
  })

  it('reap_reserved refunds generations reserved more than 10 minutes ago', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const stale = await reserve(user)
    const recent = await reserve(user)
    await db.query(`update public.generations set created_at = now() - interval '11 minutes' where id = $1`, [stale])
    const { rows } = await db.query<{ n: number }>('select public.reap_reserved() as n')
    expect(one(rows).n).toBe(1)
    const statuses = await db.query<{ id: string; status: string; refund_reason: string | null }>(
      'select id, status, refund_reason from public.generations',
    )
    expect(statuses.rows.find((r) => r.id === stale)).toMatchObject({ status: 'refunded', refund_reason: 'reaped' })
    expect(statuses.rows.find((r) => r.id === recent)?.status).toBe('reserved')
    expect((await account(user)).credits).toBe(TRIAL - 1)
    expect(one((await db.query<{ n: number }>('select public.reap_reserved() as n')).rows).n).toBe(0)
  })
})

describe('ai_guard', () => {
  const guard = async (user: string, budget: number, rate: number) =>
    one((await db.query<{ g: string }>('select public.ai_guard($1, $2, $3) as g', [user, budget, rate])).rows).g

  it('returns budget when month cost_usd >= budget, rate-limit at 30 in the last hour', async () => {
    const user = await addUser()
    const other = await addUser()
    expect(await guard(user, 5, 30)).toBe('ok')

    await db.query(
      `insert into public.generations (user_id, kind, credits, status, cost_usd)
       select $1, 'cv', 1, 'done', 0.01 from generate_series(1, 29)`,
      [user],
    )
    expect(await guard(user, 5, 30)).toBe('ok')
    await db.query(`insert into public.generations (user_id, kind, credits, status, cost_usd) values ($1, 'cv', 1, 'done', 0.01)`, [user])
    expect(await guard(user, 5, 30)).toBe('rate-limit')
    expect(await guard(other, 5, 30)).toBe('ok') // the rate limit is per user

    // Older than an hour no longer counts toward the rate, but still counts toward the month.
    await db.query(`update public.generations set created_at = now() - interval '2 hours' where user_id = $1`, [user])
    expect(await guard(user, 5, 30)).toBe('ok')
    expect(await guard(other, 0.3, 30)).toBe('budget') // the budget is global: 30 x 0.01 = 0.30
    expect(await guard(other, 1.01, 30)).toBe('ok') // free spend 0.30 is under 30% of 1.01
  })

  it('stops accounts that never paid at 30% of the budget, while a paying account goes on', async () => {
    const free = await addUser()
    const paying = await addUser()
    await ensureAccount(paying)
    await pay((await newPurchase(paying)).id)
    await db.query(`insert into public.generations (user_id, kind, credits, status, cost_usd) values ($1, 'cv', 1, 'done', 1.5)`, [free])

    expect(await guard(free, 5, 30)).toBe('budget-free') // 1.5 >= 30% of 5
    expect(await guard(paying, 5, 30)).toBe('ok')
    expect(await guard(free, 5.01, 30)).toBe('ok')
  })

  it('counts what paying accounts spend against the whole budget only', async () => {
    const free = await addUser()
    const paying = await addUser()
    await ensureAccount(paying)
    await pay((await newPurchase(paying)).id)
    await db.query(`insert into public.generations (user_id, kind, credits, status, cost_usd) values ($1, 'cv', 1, 'done', 3)`, [paying])

    expect(await guard(free, 5, 30)).toBe('ok')
    expect(await guard(paying, 3, 30)).toBe('budget')
  })

  it('returns refund-limit after 3 refunded calls in the last hour, per user', async () => {
    const user = await addUser()
    const other = await addUser()
    await db.query(
      `insert into public.generations (user_id, kind, credits, status, refund_reason, cost_usd)
       select $1, 'letter', 1, 'refunded', 'ungrounded', 0.002 from generate_series(1, 2)`,
      [user],
    )
    expect(await guard(user, 5, 30)).toBe('ok')
    await db.query(`insert into public.generations (user_id, kind, credits, status, refund_reason, cost_usd) values ($1, 'letter', 1, 'refunded', 'ai', 0)`, [user])
    expect(await guard(user, 5, 30)).toBe('refund-limit')
    expect(await guard(other, 5, 30)).toBe('ok')

    await db.query(`update public.generations set created_at = now() - interval '2 hours' where user_id = $1`, [user])
    expect(await guard(user, 5, 30)).toBe('ok')
  })

  it('ignores spend from earlier months', async () => {
    const user = await addUser()
    await db.query(
      `insert into public.generations (user_id, kind, credits, status, cost_usd, created_at)
       values ($1, 'cv', 1, 'done', 99, now() - interval '40 days')`,
      [user],
    )
    expect(await guard(user, 5, 30)).toBe('ok')
  })
})

describe('service_role', () => {
  // generate reads the balance straight from accounts when a reserve is refused. Supabase no longer grants tables to
  // service_role by default, so without this the answer carries credits: null and the screen keeps a stale balance.
  it('can read accounts (the balance after a refused reserve), and nothing else is granted to it on the billing tables', async () => {
    const can = async (table: string, privilege: string) =>
      one((await db.query<{ ok: boolean }>(`select has_table_privilege('service_role', $1, $2) as ok`, [`public.${table}`, privilege])).rows).ok
    expect(await can('accounts', 'select')).toBe(true)
    expect(await can('accounts', 'update')).toBe(false)
    expect(await can('trial_grants', 'select')).toBe(false)
  })
})

describe('account deletion', () => {
  it('deleting the auth user removes accounts and nulls user_id elsewhere', async () => {
    const user = await addUser()
    await ensureAccount(user)
    const p = await newPurchase(user)
    await pay(p.id)
    await settle(await reserve(user), true)

    await db.query('delete from auth.users where id = $1', [user])

    expect((await db.query('select 1 from public.accounts where user_id = $1', [user])).rows).toHaveLength(0)
    for (const table of ['purchases', 'generations', 'credit_ledger']) {
      const { rows } = await db.query<{ total: number; orphaned: number }>(
        `select count(*)::int as total, count(*) filter (where user_id is null)::int as orphaned from public.${table}`,
      )
      expect(one(rows).total).toBeGreaterThan(0)
      expect(one(rows).orphaned).toBe(one(rows).total)
    }
  })
})
