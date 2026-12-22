import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

async function unusedPort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  await once(server, 'close')
  return String(port)
}

const project = 'gamehost-recovery-' + randomBytes(5).toString('hex')
const [locationPort, billingPort, hostingPort, amqpPort, managementPort] =
  await Promise.all(Array.from({ length: 5 }, unusedPort))
const environment = {
  ...process.env,
  LOCATION_PORT: locationPort,
  BILLING_PORT: billingPort,
  HEBERGEMENT_PORT: hostingPort,
  TP_AMQP_PORT: amqpPort,
  TP_GUI_PORT: managementPort,
  RABBIT_PASSWORD: 'recovery-test-password',
  ROOM_READY_DELAY_MS: '0',
  CAPACITY: '1',
  RABBITMQ_ENABLED: 'true',
}

function compose(...args) {
  return execFileSync('docker', ['compose', '-p', project, ...args], {
    encoding: 'utf8',
    timeout: 240000,
    windowsHide: true,
    env: environment,
    stdio: ['ignore', 'pipe', 'inherit'],
  }).trim()
}

const pause = (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs))

async function waitFor(description, check, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  let lastError
  while (Date.now() < deadline) {
    try {
      const result = await check()
      if (result) return result
    } catch (error) {
      lastError = error
    }
    await pause(500)
  }
  throw new Error(`Délai dépassé en attendant ${description}. ${lastError?.message || ''}`)
}

async function request(url, body) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  })
  return { status: response.status, body: await response.json() }
}

async function createReservation(customerId, requestId) {
  return request(`http://127.0.0.1:${locationPort}/reservations`, {
    customerId,
    offerId: 'duo',
    requestId,
  })
}

async function waitForReservation(reservationId, status) {
  return waitFor(`la réservation ${reservationId} à l’état ${status}`, async () => {
    const result = await request(
      `http://127.0.0.1:${locationPort}/reservations/${reservationId}`,
    )
    return result.body.status === status ? result.body : undefined
  })
}

let composeStarted = false
try {
  composeStarted = true
  compose('up', '--build', '-d', '--wait', '--wait-timeout', '180')

  const baseUrl = `http://127.0.0.1:${locationPort}`
  await waitFor('la santé de Location', async () => {
    const result = await request(baseUrl + '/health')
    return result.status === 200
  })

  compose('stop', 'rabbitmq')
  const interrupted = await createReservation('Sam', 'network-cut-success')
  assert.equal(interrupted.status, 202)
  assert.equal(interrupted.body.status, 'pending_billing')

  compose('restart', 'location')
  await waitFor('le redémarrage de Location', async () => {
    const result = await request(baseUrl + '/health')
    return result.status === 200
  })
  const stillPending = await request(
    `${baseUrl}/reservations/${interrupted.body.reservationId}`,
  )
  assert.equal(stillPending.body.status, 'pending_billing')

  compose('start', 'rabbitmq')
  const resumed = await waitForReservation(interrupted.body.reservationId, 'ready')
  assert.equal(resumed.status, 'ready')
  assert.equal((await request(`http://127.0.0.1:${billingPort}/accounts/Sam`)).body.balance, 700)
  assert.equal(
    (await request(`http://127.0.0.1:${hostingPort}/rooms/${interrupted.body.reservationId}`))
      .status,
    200,
  )

  const insufficient = await createReservation('Alex', 'definitive-insufficient-funds')
  assert.ok([202, 402].includes(insufficient.status))
  const refusedForFunds = await waitForReservation(
    insufficient.body.reservationId,
    'rejected',
  )
  assert.equal(refusedForFunds.error.code, 'insufficient_funds')
  assert.equal((await request(`http://127.0.0.1:${billingPort}/accounts/Alex`)).body.balance, 250)

  const capacityRequest = await createReservation('Lou', 'definitive-capacity-refusal')
  assert.ok([202, 409].includes(capacityRequest.status))
  const refusedForCapacity = await waitForReservation(
    capacityRequest.body.reservationId,
    'rejected',
  )
  assert.equal(refusedForCapacity.error.code, 'capacity_unavailable')
  assert.equal((await request(`http://127.0.0.1:${billingPort}/accounts/Lou`)).body.balance, 1000)

  const closed = await request(
    `${baseUrl}/reservations/${interrupted.body.reservationId}/close`,
    { customerId: 'Sam' },
  )
  assert.equal(closed.body.status, 'closed')
  console.log('OK · reprise après coupure RabbitMQ et redémarrage de Location')
  console.log('OK · création réussie, refus pour solde insuffisant et capacité pleine compensée')
} catch (error) {
  if (composeStarted) {
    try {
      console.error(compose('logs', '--no-color', '--tail', '80', 'rabbitmq', 'location', 'facturation', 'hebergement'))
    } catch (logError) {
      console.error('Lecture des journaux Compose impossible:', logError.message)
    }
  }
  throw error
} finally {
  if (composeStarted) {
    try {
      compose('down', '--volumes')
    } catch (error) {
      console.error('Nettoyage de la pile de test impossible:', error.message)
    }
  }
}
