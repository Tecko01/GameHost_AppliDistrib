import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createBillingServer } from '../facturation/server.mjs'
import { createHostingServer } from '../hebergement/server.mjs'
import { createLocationServer } from './server.mjs'

async function start(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

async function request(url, body) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: response.status, body: await response.json() }
}

async function fixture(
  t,
  { billingAvailable = true, hostingAvailable = true, provisioningFailure = false } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'gamehost-services-'))
  const hostingServer = provisioningFailure
    ? createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json')
        if (req.method === 'POST' && /^\/rooms\/[A-Za-z0-9_-]+$/.test(req.url)) {
          res.writeHead(422)
          return res.end(
            JSON.stringify({
              error: { code: 'provisioning_failed', message: 'Aucune salle ne peut être fournie.' },
            }),
          )
        }
        if (req.method === 'DELETE') {
          res.writeHead(200)
          return res.end(JSON.stringify({ status: 'stopped' }))
        }
        res.writeHead(404)
        res.end(JSON.stringify({ error: { code: 'room_not_found', message: 'Salle introuvable.' } }))
      })
    : createHostingServer()
  const hostingUrl = await start(hostingServer)
  const billingServer = createBillingServer({
    databasePath: join(directory, 'billing.sqlite'),
    initialBalances: { Sam: 1000, Lou: 1000, Alex: 250 },
  })
  const billingUrl = await start(billingServer)
  const locationServer = createLocationServer({
    databasePath: join(directory, 'location.sqlite'),
    capacity: 1,
    roomDelayMs: 0,
    billingUrl: billingAvailable ? billingUrl : 'http://127.0.0.1:1',
    hostingUrl: hostingAvailable ? hostingUrl : 'http://127.0.0.1:1',
    publicHostingUrl: hostingUrl,
  })
  const locationUrl = await start(locationServer)
  t.after(async () => {
    for (const server of [locationServer, billingServer, hostingServer]) {
      server.close()
      await once(server, 'close')
    }
    rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 })
  })
  return { locationUrl, billingUrl, hostingUrl }
}

test('location facture une seule fois, expose la salle prête et conserve son historique', async (t) => {
  const { locationUrl, billingUrl, hostingUrl } = await fixture(t)
  const demande = { customerId: 'Sam', offerId: 'duo', requestId: 'sam-location-1' }
  const [first, repeated] = await Promise.all([
    request(locationUrl + '/reservations', demande),
    request(locationUrl + '/reservations', demande),
  ])
  assert.ok([201, 202].includes(first.status))
  assert.equal(first.body.reservationId, repeated.body.reservationId)
  assert.equal((await request(billingUrl + '/accounts/Sam')).body.balance, 700)

  const id = first.body.reservationId
  const reservation = await request(locationUrl + '/reservations/' + id)
  assert.equal(reservation.body.status, 'ready')
  assert.equal((await request(reservation.body.room.url + 'health')).status, 200)

  const history = await request(locationUrl + '/customers/Sam/reservations')
  assert.equal(history.body.items.length, 1)
  assert.equal(history.body.items[0].price, 300)
  assert.equal(history.body.items[0].status, 'ready')

  const closed = await request(locationUrl + '/reservations/' + id + '/close', {
    customerId: 'Sam',
  })
  assert.equal(closed.body.status, 'closed')
  assert.equal((await request(billingUrl + '/accounts/Sam')).body.balance, 700)
  assert.equal((await request(reservation.body.room.url + 'health')).status, 410)
  assert.equal(
    (await request(locationUrl + '/customers/Sam/reservations')).body.items[0].status,
    'closed',
  )
  assert.equal((await request(hostingUrl + '/rooms/' + id)).status, 404)
})

test('solde insuffisant refuse la location et conserve le solde', async (t) => {
  const { locationUrl, billingUrl } = await fixture(t)
  const result = await request(locationUrl + '/reservations', {
    customerId: 'Alex',
    offerId: 'duo',
    requestId: 'alex-location-1',
  })
  assert.equal(result.status, 402)
  assert.equal(result.body.status, 'rejected')
  assert.equal((await request(billingUrl + '/accounts/Alex')).body.balance, 250)
})

test('deux demandes concurrentes ne peuvent pas obtenir la dernière salle', async (t) => {
  const { locationUrl, billingUrl } = await fixture(t)
  const results = await Promise.all(
    ['Sam', 'Lou'].map((customerId) =>
      request(locationUrl + '/reservations', {
        customerId,
        offerId: 'duo',
        requestId: customerId + '-concurrent',
      }),
    ),
  )
  assert.equal(results.filter((result) => [201, 202].includes(result.status)).length, 1)
  assert.equal(results.filter((result) => result.status === 409).length, 1)
  const balances = await Promise.all(
    ['Sam', 'Lou'].map(async (customerId) =>
      (await request(billingUrl + '/accounts/' + customerId)).body.balance,
    ),
  )
  assert.equal(balances.reduce((sum, value) => sum + value, 0), 1700)
})

test('Facturation indisponible laisse la location en attente et retient la capacité', async (t) => {
  const { locationUrl } = await fixture(t, { billingAvailable: false })
  const pending = await request(locationUrl + '/reservations', {
    customerId: 'Sam',
    offerId: 'duo',
    requestId: 'sam-pending',
  })
  assert.equal(pending.status, 202)
  assert.equal(pending.body.status, 'pending_billing')
  const blocked = await request(locationUrl + '/reservations', {
    customerId: 'Lou',
    offerId: 'duo',
    requestId: 'lou-pending',
  })
  assert.equal(blocked.status, 409)
})

test('Hébergement indisponible conserve la réservation après le débit', async (t) => {
  const { locationUrl, billingUrl } = await fixture(t, { hostingAvailable: false })
  const pending = await request(locationUrl + '/reservations', {
    customerId: 'Sam',
    offerId: 'duo',
    requestId: 'sam-host-pending',
  })
  assert.equal(pending.status, 202)
  assert.equal(pending.body.status, 'pending_hosting')
  assert.equal((await request(billingUrl + '/accounts/Sam')).body.balance, 700)
  const blocked = await request(locationUrl + '/reservations', {
    customerId: 'Lou',
    offerId: 'duo',
    requestId: 'lou-host-pending',
  })
  assert.equal(blocked.status, 409)
})

test('échec définitif d’hébergement déclenche un remboursement avant de libérer la capacité', async (t) => {
  const { locationUrl, billingUrl } = await fixture(t, { provisioningFailure: true })
  const failed = await request(locationUrl + '/reservations', {
    customerId: 'Sam',
    offerId: 'duo',
    requestId: 'sam-provisioning-failure',
  })
  assert.equal(failed.status, 502)
  assert.equal(failed.body.error.code, 'provisioning_failed')
  assert.equal(failed.body.status, 'rejected')
  assert.equal((await request(billingUrl + '/accounts/Sam')).body.balance, 1000)

  const next = await request(locationUrl + '/reservations', {
    customerId: 'Lou',
    offerId: 'duo',
    requestId: 'lou-after-failure',
  })
  assert.equal(next.status, 502)
  assert.equal((await request(billingUrl + '/accounts/Lou')).body.balance, 1000)
})
