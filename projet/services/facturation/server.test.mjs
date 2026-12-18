import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createBillingServer } from './server.mjs'

async function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'gamehost-billing-'))
  const server = createBillingServer({
    databasePath: join(directory, 'billing.sqlite'),
    initialBalances: { Sam: 1000, Alex: 250 },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.close()
    await once(server, 'close')
    rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 })
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function request(base, path, body) {
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: response.status, body: await response.json() }
}

const charge = {
  operationId: 'reservation-1-charge',
  reservationId: 'reservation-1',
  customerId: 'Sam',
  amount: 300,
}

test('débit idempotent et solde insuffisant sans mouvement', async (t) => {
  const base = await fixture(t)
  const [first, repeated] = await Promise.all([
    request(base, '/charges', charge),
    request(base, '/charges', charge),
  ])
  assert.equal(first.status, 201)
  assert.deepEqual(repeated.body, first.body)
  assert.equal((await request(base, '/accounts/Sam')).body.balance, 700)

  const insufficient = await request(base, '/charges', {
    ...charge,
    operationId: 'reservation-2-charge',
    reservationId: 'reservation-2',
    customerId: 'Alex',
  })
  assert.equal(insufficient.status, 409)
  assert.equal(insufficient.body.error.code, 'insufficient_funds')
  assert.equal((await request(base, '/accounts/Alex')).body.balance, 250)
})

test('remboursement complet idempotent et impossible sans débit confirmé', async (t) => {
  const base = await fixture(t)
  await request(base, '/charges', charge)
  const refund = { ...charge, operationId: 'reservation-1-refund' }
  const first = await request(base, '/refunds', refund)
  const repeated = await request(base, '/refunds', refund)
  assert.equal(first.status, 201)
  assert.deepEqual(repeated.body, first.body)
  assert.equal((await request(base, '/accounts/Sam')).body.balance, 1000)

  const secondRefund = await request(base, '/refunds', {
    ...refund,
    operationId: 'reservation-1-refund-again',
  })
  assert.equal(secondRefund.status, 409)
  assert.equal(secondRefund.body.error.code, 'already_refunded')
  assert.equal((await request(base, '/accounts/Sam')).body.balance, 1000)
})

test('valide les montants et les comptes demandés', async (t) => {
  const base = await fixture(t)
  assert.equal((await request(base, '/charges', { ...charge, amount: 0 })).status, 400)
  assert.equal((await request(base, '/accounts/inconnu')).status, 404)
})
