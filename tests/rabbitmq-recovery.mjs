import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
const [gatewayPort, grafanaPort, managementPort] =
  await Promise.all(Array.from({ length: 3 }, unusedPort))
const temporaryDirectory = mkdtempSync(join(tmpdir(), 'gamehost-gateway-test-'))
const authFile = join(temporaryDirectory, 'users')
const testPassword = 'temporary-gateway-test-password'
const testPasswordHash = createHash('sha1').update(testPassword).digest('base64')
writeFileSync(authFile, `gateway-test:{SHA}${testPasswordHash}\n`, { mode: 0o600 })
const authHeader =
  'Basic ' + Buffer.from(`gateway-test:${testPassword}`).toString('base64')
const grafanaAuthorization =
  'Basic ' + Buffer.from('admin:admin').toString('base64')
const environment = {
  ...process.env,
  GATEWAY_HTTP_PORT: gatewayPort,
  GRAFANA_PORT: grafanaPort,
  TRAEFIK_USERS_FILE: authFile.replaceAll('\\', '/'),
  TP_GUI_PORT: managementPort,
  RABBIT_PASSWORD: 'recovery-test-password',
  ROOM_READY_DELAY_MS: '0',
  RABBITMQ_ACK_DELAY_MS: '300',
  CAPACITY: '1',
  RABBITMQ_ENABLED: 'true',
}

function compose(...args) {
  return execFileSync('docker', ['compose', '-p', project, ...args], {
    encoding: 'utf8',
    timeout: 600000,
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

async function request(url, body, authorized = true) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(authorized ? { Authorization: authHeader } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  })
  const contentType = response.headers.get('content-type') || ''
  return {
    status: response.status,
    body: contentType.includes('application/json')
      ? await response.json()
      : await response.text(),
  }
}

async function grafanaRequest(path) {
  return fetch(`http://127.0.0.1:${grafanaPort}${path}`, {
    headers: { Authorization: grafanaAuthorization },
    signal: AbortSignal.timeout(5000),
  })
}

function internalGet(service, url) {
  const script = `fetch(${JSON.stringify(url)}).then(async response => console.log(JSON.stringify({ status: response.status, body: await response.json() })))`
  return JSON.parse(compose('exec', '-T', service, 'node', '-e', script))
}

async function createReservation(customerId, requestId) {
  return request(`http://127.0.0.1:${gatewayPort}/api/reservations`, {
    customerId,
    offerId: 'duo',
    requestId,
  })
}

async function waitForReservation(reservationId, status) {
  return waitFor(`la réservation ${reservationId} à l’état ${status}`, async () => {
    const result = await request(
      `http://127.0.0.1:${gatewayPort}/api/reservations/${reservationId}`,
    )
    return result.body.status === status ? result.body : undefined
  })
}

let composeStarted = false
try {
  composeStarted = true
  compose('up', '--build', '-d', '--wait', '--wait-timeout', '180')

  const baseUrl = `http://127.0.0.1:${gatewayPort}`
  await waitFor('la passerelle et la santé de Location', async () => {
    const result = await request(baseUrl + '/api/health')
    return result.status === 200
  })
  assert.equal((await request(baseUrl + '/api/offers', undefined, false)).status, 401)
  const offers = await request(baseUrl + '/api/offers')
  assert.equal(offers.status, 200)
  assert.ok(Array.isArray(offers.body.items))

  compose('stop', 'rabbitmq')
  const interrupted = await createReservation('Sam', 'network-cut-success')
  assert.equal(interrupted.status, 202)
  assert.equal(interrupted.body.status, 'pending_billing')

  compose('restart', 'location')
  await waitFor('le redémarrage de Location', async () => {
    const result = await request(baseUrl + '/api/health')
    return result.status === 200
  })
  const stillPending = await request(
    `${baseUrl}/api/reservations/${interrupted.body.reservationId}`,
  )
  assert.equal(stillPending.body.status, 'pending_billing')

  compose('start', 'rabbitmq')
  const resumed = await waitForReservation(interrupted.body.reservationId, 'ready')
  assert.equal(resumed.status, 'ready')
  assert.equal(resumed.room.url, `${baseUrl}/rooms/${interrupted.body.reservationId}/`)
  assert.equal(
    (await internalGet('facturation', 'http://127.0.0.1:8081/accounts/Sam')).body.balance,
    700,
  )
  assert.equal(
    (await request(`${baseUrl}/rooms/${interrupted.body.reservationId}/`)).status,
    200,
  )
  assert.equal(
    (await request(`${baseUrl}/rooms/${interrupted.body.reservationId}/`, undefined, false))
      .status,
    401,
  )

  const insufficient = await createReservation('Alex', 'definitive-insufficient-funds')
  assert.ok([202, 402].includes(insufficient.status))
  const refusedForFunds = await waitForReservation(
    insufficient.body.reservationId,
    'rejected',
  )
  assert.equal(refusedForFunds.error.code, 'insufficient_funds')
  assert.equal(
    (await internalGet('facturation', 'http://127.0.0.1:8081/accounts/Alex')).body.balance,
    250,
  )

  const capacityRequest = await createReservation('Lou', 'definitive-capacity-refusal')
  assert.ok([202, 409].includes(capacityRequest.status))
  const refusedForCapacity = await waitForReservation(
    capacityRequest.body.reservationId,
    'rejected',
  )
  assert.equal(refusedForCapacity.error.code, 'capacity_unavailable')
  assert.equal(
    (await internalGet('facturation', 'http://127.0.0.1:8081/accounts/Lou')).body.balance,
    1000,
  )

  const closed = await request(
    `${baseUrl}/api/reservations/${interrupted.body.reservationId}/close`,
    { customerId: 'Sam' },
  )
  assert.equal(closed.body.status, 'closed')
  let observedSignals
  await waitFor('l’ingestion des métriques, traces et journaux dans Grafana', async () => {
    const metricResponse = await grafanaRequest(
      '/api/datasources/proxy/uid/prometheus/api/v1/label/__name__/values',
    )
    const traceResponse = await grafanaRequest(
      '/api/datasources/proxy/uid/tempo/api/search?limit=20&tags=service.name%3Dlocation',
    )
    const logStart = String(BigInt(Date.now() - 10 * 60 * 1000) * 1_000_000n)
    const logEnd = String(BigInt(Date.now()) * 1_000_000n)
    const logQuery = new URLSearchParams({
      query: '{service_name=~".+"} |= "reservation"',
      limit: '20',
      start: logStart,
      end: logEnd,
    })
    const logResponse = await grafanaRequest(
      '/api/datasources/proxy/uid/loki/loki/api/v1/query_range?' + logQuery,
    )
    if (!metricResponse.ok || !traceResponse.ok || !logResponse.ok)
      throw new Error(
        `Grafana API HTTP ${metricResponse.status}/${traceResponse.status}/${logResponse.status}`,
      )
    const metricNames = (await metricResponse.json()).data || []
    const traces = (await traceResponse.json()).traces || []
    const logs = (await logResponse.json()).data?.result || []
    observedSignals = {
      metric: metricNames.some((name) => name.includes('gamehost_messaging_consumer_duration')),
      traces: traces.length > 0,
      logs: logs.length > 0,
    }
    if (observedSignals.metric && observedSignals.traces && observedSignals.logs)
      return observedSignals
    throw new Error('Signaux incomplets : ' + JSON.stringify(observedSignals))
  }, 60000)
  const burst = await Promise.all(
    Array.from({ length: 100 }, () =>
      fetch(baseUrl + '/api/offers', {
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(5000),
      }),
    ),
  )
  assert.ok(burst.some((response) => response.status === 429))
  const gameBurst = await Promise.all(
    Array.from({ length: 100 }, () =>
      fetch(`${baseUrl}/rooms/${interrupted.body.reservationId}/`, {
        headers: { Authorization: authHeader },
        signal: AbortSignal.timeout(5000),
      }),
    ),
  )
  assert.ok(gameBurst.some((response) => response.status === 429))
  console.log('OK · reprise après coupure RabbitMQ et redémarrage de Location')
  console.log('OK · création réussie, refus pour solde insuffisant et capacité pleine compensée')
  console.log('OK · Basic Auth, routes Location/Hébergement et limites de débit API/jeu')
  console.log('OK · métriques, traces et journaux de décision visibles dans Grafana')
} catch (error) {
  if (composeStarted) {
    try {
      console.error(compose('logs', '--no-color', '--tail', '80', 'rabbitmq', 'location', 'facturation', 'hebergement', 'traefik', 'otel-lgtm'))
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
  rmSync(temporaryDirectory, { recursive: true, force: true })
}
