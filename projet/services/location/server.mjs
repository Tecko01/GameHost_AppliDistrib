import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { createSagaMessaging } from '../../messaging.mjs'
import { createObservedServer, logEvent } from '../../observability/signals.mjs'

const offres = { duo: { id: 'duo', nom: 'Duo', jeu: 'Relais', prix: 300, joueurs: 2 } }
const identifiantValide = (valeur) =>
  typeof valeur === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(valeur)

function erreur(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

export function createLocationServer({
  databasePath = process.env.DATABASE_PATH || './data/location.sqlite',
  roomDelayMs = Number(process.env.ROOM_READY_DELAY_MS || 1800),
  billingUrl = process.env.BILLING_URL || 'http://127.0.0.1:8081',
  hostingUrl = process.env.HOSTING_URL || 'http://127.0.0.1:8083',
  publicHostingUrl = process.env.PUBLIC_HOSTING_URL || 'http://127.0.0.1:3204',
} = {}) {
  if (!Number.isSafeInteger(roomDelayMs) || roomDelayMs < 0 || roomDelayMs > 60000)
    throw new Error('ROOM_READY_DELAY_MS doit être compris entre 0 et 60000.')

  mkdirSync(dirname(resolve(databasePath)), { recursive: true })
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS reservations (
      id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      request_id TEXT NOT NULL,
      offer_id TEXT NOT NULL,
      offer_name TEXT NOT NULL,
      price INTEGER NOT NULL CHECK (price > 0),
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      ready_at INTEGER,
      error_code TEXT,
      error_message TEXT,
      UNIQUE(customer_id, request_id)
    );
    CREATE INDEX IF NOT EXISTS reservations_by_customer
      ON reservations(customer_id, created_at DESC);
  `)
  db.prepare("UPDATE reservations SET status = 'pending_allocation' WHERE status = 'pending_hosting'").run()

  const json = (res, status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    res.end(JSON.stringify(body))
  }

  function transact(work) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }

  function getReservation(id) {
    const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(id)
    if (!row) throw erreur('reservation_not_found', 'Location introuvable.', 404)
    return row
  }

  function updateStatus(id, status, extra = {}) {
    transact(() => {
      db.prepare(`
        UPDATE reservations
        SET status = ?, updated_at = ?, ready_at = ?, error_code = ?, error_message = ?
        WHERE id = ?
      `).run(
        status,
        Date.now(),
        extra.readyAt ?? null,
        extra.errorCode ?? null,
        extra.errorMessage ?? null,
        id,
      )
    })
    return getReservation(id)
  }

  async function currentSnapshot(row) {
    if (row.status === 'preparing' || row.status === 'ready') {
      try {
        const response = await fetch(hostingUrl + '/rooms/' + row.id, {
          signal: AbortSignal.timeout(1200),
        })
        if (response.status === 404) {
          row = updateStatus(row.id, 'pending_allocation')
        } else if (!response.ok) {
          throw new Error('Hébergement HTTP ' + response.status)
        } else {
          const room = await response.json()
          const status = room.status === 'ready' ? 'ready' : 'preparing'
          if (status !== row.status || room.readyAt !== row.ready_at)
            row = updateStatus(row.id, status, { readyAt: room.readyAt })
          else row = getReservation(row.id)
        }
      } catch (e) {
        logEvent('location', 'warn', 'reservation.hosting_status_unavailable', {
          reservationId: row.id,
          error: e.message,
        })
        row = updateStatus(row.id, 'pending_allocation')
      }
    }
    return {
      reservationId: row.id,
      customerId: row.customer_id,
      offer: { id: row.offer_id, name: row.offer_name },
      price: row.price,
      status: row.status,
      createdAt: row.created_at,
      ...(row.error_code ? { error: { code: row.error_code, message: row.error_message } } : {}),
      ...(row.status === 'ready'
        ? { room: { url: publicHostingUrl + '/rooms/' + row.id + '/', ready: true } }
        : row.status === 'preparing'
          ? { room: { ready: false } }
          : {}),
    }
  }

  async function lireDemande(req) {
    let text = ''
    for await (const chunk of req) {
      text += chunk
      if (text.length > 4096) throw erreur('payload_too_large', 'Corps de requête trop volumineux.', 413)
    }
    try {
      return JSON.parse(text)
    } catch {
      throw erreur('invalid_json', 'JSON incorrect.')
    }
  }

  async function envoyerFacturation(row) {
    const response = await fetch(billingUrl + '/charges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operationId: row.id + '-charge',
        reservationId: row.id,
        customerId: row.customer_id,
        amount: row.price,
      }),
      signal: AbortSignal.timeout(1500),
    })
    const body = await response.json()
    if (response.status === 409 && body?.error?.code === 'insufficient_funds') {
      row = updateStatus(row.id, 'rejected', {
        errorCode: body.error.code,
        errorMessage: body.error.message,
      })
      return { row, error: body.error }
    }
    if (response.status === 404 && body?.error?.code === 'account_not_found') {
      row = updateStatus(row.id, 'rejected', {
        errorCode: body.error.code,
        errorMessage: body.error.message,
      })
      return { row, error: body.error }
    }
    if (!response.ok) throw new Error('Facturation HTTP ' + response.status)
    return { row: updateStatus(row.id, 'pending_allocation') }
  }

  async function rembourserLocation(row) {
    const response = await fetch(billingUrl + '/refunds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        operationId: row.id + '-refund',
        reservationId: row.id,
        customerId: row.customer_id,
        amount: row.price,
      }),
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) throw new Error('Remboursement Facturation HTTP ' + response.status)
    const status = row.error_code === 'provisioning_failed' ? 'pending_release' : 'rejected'
    row = updateStatus(row.id, status, {
      errorCode: row.error_code,
      errorMessage: row.error_message,
    })
    if (status === 'pending_release') return libererAllocation(row)
    return row
  }

  async function libererAllocation(row) {
    const response = await fetch(hostingUrl + '/rooms/' + row.id, {
      method: 'DELETE',
      signal: AbortSignal.timeout(1500),
    })
    if (!response.ok) throw new Error('Libération Hébergement HTTP ' + response.status)
    return updateStatus(row.id, 'rejected', {
      errorCode: row.error_code,
      errorMessage: row.error_message,
    })
  }

  async function traiterReservation(row) {
    if (row.status === 'pending_refund') {
      try {
        return currentSnapshot(await rembourserLocation(row))
      } catch (e) {
        logEvent('location', 'warn', 'reservation.refund_unavailable', {
          reservationId: row.id,
          error: e.message,
        })
        return currentSnapshot(getReservation(row.id))
      }
    }
    if (row.status === 'pending_release') {
      try {
        return currentSnapshot(await libererAllocation(row))
      } catch (e) {
        logEvent('location', 'warn', 'reservation.release_unavailable', {
          reservationId: row.id,
          error: e.message,
        })
        return currentSnapshot(getReservation(row.id))
      }
    }
    if (row.status === 'pending_billing') {
      try {
        const debit = await envoyerFacturation(row)
        row = debit.row
        if (debit.error) {
          logEvent('location', 'warn', 'reservation.refused', {
            reservationId: row.id,
            reason: debit.error.code,
          })
          return currentSnapshot(row)
        }
      } catch (e) {
        logEvent('location', 'warn', 'reservation.billing_unavailable', {
          reservationId: row.id,
          error: e.message,
        })
        return currentSnapshot(getReservation(row.id))
      }
    }
    if (row.status === 'pending_allocation') {
      try {
        const response = await fetch(hostingUrl + '/rooms/' + row.id, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ delayMs: roomDelayMs }),
          signal: AbortSignal.timeout(1500),
        })
        const body = await response.json()
        if (response.status === 409 && body?.error?.code === 'capacity_unavailable') {
          row = updateStatus(row.id, 'pending_refund', {
            errorCode: body.error.code,
            errorMessage: body.error.message,
          })
          try {
            return currentSnapshot(await rembourserLocation(row))
          } catch (e) {
            logEvent('location', 'warn', 'reservation.refund_unavailable', {
              reservationId: row.id,
              error: e.message,
            })
            return currentSnapshot(getReservation(row.id))
          }
        }
        if (
          (response.status === 409 && body?.error?.code === 'allocation_closed') ||
          (response.status === 422 && body?.error?.code === 'provisioning_failed')
        ) {
          row = updateStatus(row.id, 'pending_refund', {
            errorCode: 'provisioning_failed',
            errorMessage: body.error.message,
          })
          try {
            return currentSnapshot(await rembourserLocation(row))
          } catch (e) {
            logEvent('location', 'warn', 'reservation.refund_unavailable', {
              reservationId: row.id,
              error: e.message,
            })
            return currentSnapshot(getReservation(row.id))
          }
        }
        if (!response.ok) throw new Error('Hébergement HTTP ' + response.status)
        row = updateStatus(row.id, body.status === 'ready' ? 'ready' : 'preparing', {
          readyAt: body.readyAt,
        })
      } catch (e) {
        logEvent('location', 'warn', 'reservation.hosting_unavailable', {
          reservationId: row.id,
          error: e.message,
        })
        return currentSnapshot(getReservation(row.id))
      }
    }
    return currentSnapshot(getReservation(row.id))
  }

  const server = createObservedServer('location', async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      if (req.method === 'GET' && path === '/health')
        return json(res, 200, { ready: true, service: 'location' })
      if (req.method === 'GET' && path === '/offers')
        return json(res, 200, { items: Object.values(offres) })

      if (req.method === 'POST' && path === '/reservations') {
        const body = await lireDemande(req)
        if (
          Object.keys(body || {}).some(
            (key) => !['customerId', 'offerId', 'requestId'].includes(key),
          ) ||
          !identifiantValide(body?.customerId) ||
          !identifiantValide(body?.offerId) ||
          !identifiantValide(body?.requestId)
        )
          throw erreur('invalid_request', 'Vérifiez customerId, offerId et requestId.')
        const offer = offres[body.offerId]
        if (!offer) throw erreur('offer_not_found', 'Offre introuvable.', 404)

        const row = transact(() => {
          const duplicate = db
            .prepare('SELECT * FROM reservations WHERE customer_id = ? AND request_id = ?')
            .get(body.customerId, body.requestId)
          if (duplicate) {
            if (duplicate.offer_id !== body.offerId)
              throw erreur('idempotency_conflict', 'Cette demande existe déjà pour une autre offre.', 409)
            return duplicate
          }
          const now = Date.now()
          const reservation = {
            id: randomUUID(),
            customer_id: body.customerId,
            request_id: body.requestId,
            offer_id: offer.id,
            offer_name: offer.nom,
            price: offer.prix,
            status: 'pending_billing',
            created_at: now,
            updated_at: now,
          }
          db.prepare(`
            INSERT INTO reservations
              (id, customer_id, request_id, offer_id, offer_name, price, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            reservation.id,
            reservation.customer_id,
            reservation.request_id,
            reservation.offer_id,
            reservation.offer_name,
            reservation.price,
            reservation.status,
            reservation.created_at,
            reservation.updated_at,
          )
          return reservation
        })
        let result
        if (messaging) {
          try {
            await messaging.publish(
              'billing.charge',
              {
                operationId: row.id + '-charge',
                reservationId: row.id,
                customerId: row.customer_id,
                amount: row.price,
              },
              row.id + '-charge',
            )
          } catch (error) {
            logEvent('location', 'warn', 'reservation.charge_queued_for_retry', {
              reservationId: row.id,
              error: error.message,
            })
          }
          result = await currentSnapshot(getReservation(row.id))
        } else if (process.env.RABBITMQ_ENABLED === 'true') {
          result = await currentSnapshot(row)
        } else {
          result = await traiterReservation(row)
        }
        let status = 202
        if (result.status === 'rejected') {
          status =
            result.error?.code === 'insufficient_funds'
              ? 402
              : result.error?.code === 'account_not_found'
                ? 404
                : result.error?.code === 'capacity_unavailable'
                  ? 409
                  : 502
        } else if (result.status === 'ready') status = 201
        else if (result.status === 'closed') status = 200
        logEvent(
          'location',
          result.status === 'rejected' ? 'warn' : 'info',
          result.status === 'rejected'
            ? 'reservation.refused'
            : result.status === 'ready'
              ? 'reservation.ready'
              : 'reservation.pending',
          {
            reservationId: row.id,
            customerId: row.customer_id,
            offerId: row.offer_id,
            reservationStatus: result.status,
            decision: result.status === 'rejected' ? 'refused' : 'accepted',
            reason: result.error?.code,
          },
        )
        return json(res, status, result)
      }

      const byId = path.match(/^\/reservations\/([A-Za-z0-9_-]{1,64})$/)
      if (req.method === 'GET' && byId)
        return json(res, 200, await currentSnapshot(getReservation(byId[1])))

      const close = path.match(/^\/reservations\/([A-Za-z0-9_-]{1,64})\/close$/)
      if (req.method === 'POST' && close) {
        const body = await lireDemande(req)
        const row = getReservation(close[1])
        if (body?.customerId !== row.customer_id)
          throw erreur('forbidden', 'Seul le propriétaire peut fermer cette location.', 403)
        if (row.status === 'closed') return json(res, 200, await currentSnapshot(row))
        if (!['preparing', 'ready'].includes(row.status))
          throw erreur('reservation_not_ready', 'La location ne peut pas encore être fermée.', 409)
        let response
        try {
          response = await fetch(hostingUrl + '/rooms/' + row.id, {
            method: 'DELETE',
            signal: AbortSignal.timeout(1500),
          })
        } catch {
          throw erreur('hosting_unavailable', 'Arrêt de la salle non confirmé.', 503)
        }
        if (!response.ok) throw erreur('hosting_unavailable', 'Arrêt de la salle non confirmé.', 503)
        const closed = updateStatus(row.id, 'closed')
        logEvent('location', 'info', 'reservation.closed', {
          reservationId: row.id,
          customerId: row.customer_id,
        })
        return json(res, 200, await currentSnapshot(closed))
      }

      const history = path.match(/^\/customers\/([A-Za-z0-9_-]{1,64})\/reservations$/)
      if (req.method === 'GET' && history) {
        const limit = Number(url.searchParams.get('limit') || 20)
        const cursor = Number(url.searchParams.get('cursor') || 0)
        if (
          !Number.isSafeInteger(limit) ||
          limit < 1 ||
          limit > 100 ||
          !Number.isSafeInteger(cursor) ||
          cursor < 0
        )
          throw erreur('invalid_pagination', 'limit doit être entre 1 et 100 et cursor un entier positif.')
        const rows = db
          .prepare(`
            SELECT * FROM reservations WHERE customer_id = ?
            ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?
          `)
          .all(history[1], limit + 1, cursor)
        const hasMore = rows.length > limit
        if (hasMore) rows.pop()
        const items = await Promise.all(rows.map(currentSnapshot))
        return json(res, 200, {
          items,
          nextCursor: hasMore ? String(cursor + limit) : null,
        })
      }

      throw erreur('not_found', 'Route introuvable.', 404)
    } catch (e) {
      if (e.status) return json(res, e.status, { error: { code: e.code, message: e.message } })
      logEvent('location', 'error', 'location.internal_error', { error: e.message })
      return json(res, 500, {
        error: { code: 'internal_error', message: 'Erreur interne du service Location.' },
      })
    }
  })

  let messaging
  async function setupMessaging(channel) {
    messaging = channel
    await messaging.consume(
      'location.billing.events',
      ['billing.charged', 'billing.charge_declined', 'billing.refunded'],
      async (event) => {
        const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(event.reservationId)
        if (!row) return

        if (event.type === 'billing.charged' && row.status === 'pending_billing') {
          updateStatus(row.id, 'pending_allocation')
          logEvent('location', 'info', 'reservation.charge_confirmed', {
            reservationId: row.id,
          })
          await messaging.publish(
            'hosting.allocate',
            { reservationId: row.id, delayMs: roomDelayMs },
            row.id + '-allocate',
          )
        } else if (event.type === 'billing.charge_declined' && row.status === 'pending_billing') {
          updateStatus(row.id, 'rejected', {
            errorCode: event.error?.code || 'insufficient_funds',
            errorMessage: event.error?.message || 'Solde insuffisant pour cette location.',
          })
          logEvent('location', 'warn', 'reservation.refused', {
            reservationId: row.id,
            reason: event.error?.code || 'insufficient_funds',
          })
        } else if (event.type === 'billing.refunded') {
          updateStatus(row.id, 'rejected', {
            errorCode: row.error_code,
            errorMessage: row.error_message,
          })
          logEvent('location', 'info', 'reservation.refunded', {
            reservationId: row.id,
            reason: row.error_code,
          })
        }
      },
    )
    await messaging.consume(
      'location.hosting.events',
      ['hosting.allocated', 'hosting.capacity_refused', 'hosting.provisioning_failed'],
      async (event) => {
        const row = db.prepare('SELECT * FROM reservations WHERE id = ?').get(event.reservationId)
        if (!row) return

        if (event.type === 'hosting.allocated') {
          updateStatus(row.id, event.status === 'ready' ? 'ready' : 'preparing', {
            readyAt: event.readyAt,
          })
          logEvent('location', 'info', 'reservation.hosting_allocated', {
            reservationId: row.id,
            roomStatus: event.status,
          })
        } else if (row.status === 'pending_allocation') {
          updateStatus(row.id, 'pending_refund', {
            errorCode: event.error?.code || event.type,
            errorMessage: event.error?.message || event.type,
          })
          logEvent('location', 'warn', 'reservation.compensation_started', {
            reservationId: row.id,
            reason: event.error?.code || event.type,
          })
          await messaging.publish(
            'billing.refund',
            {
              operationId: row.id + '-refund',
              reservationId: row.id,
              customerId: row.customer_id,
              amount: row.price,
            },
            row.id + '-refund',
          )
        }
      },
    )
    const pending = db.prepare(`
      SELECT * FROM reservations
      WHERE status IN ('pending_billing', 'pending_allocation', 'pending_refund')
      ORDER BY created_at LIMIT 20
    `).all()
    for (const row of pending) {
      if (row.status === 'pending_billing') {
        await messaging.publish(
          'billing.charge',
          {
            operationId: row.id + '-charge',
            reservationId: row.id,
            customerId: row.customer_id,
            amount: row.price,
          },
          row.id + '-charge',
        )
      } else if (row.status === 'pending_allocation') {
        await messaging.publish(
          'hosting.allocate',
          { reservationId: row.id, delayMs: roomDelayMs },
          row.id + '-allocate',
        )
      } else if (row.status === 'pending_refund') {
        await messaging.publish(
          'billing.refund',
          {
            operationId: row.id + '-refund',
            reservationId: row.id,
            customerId: row.customer_id,
            amount: row.price,
          },
          row.id + '-refund',
        )
      }
    }
  }

  if (process.env.RABBITMQ_ENABLED === 'true') {
    createSagaMessaging({
      url: process.env.RABBITMQ_URL,
      password: process.env.RABBIT_PASSWORD,
      onReconnect: setupMessaging,
    }).then((instance) => {
      messaging = instance
      logEvent('location', 'info', 'rabbitmq.connected')
    }).catch((error) => {
      logEvent('location', 'warn', 'rabbitmq.connection_unavailable', {
        error: error.message,
      })
    })
  }

  const retry = setInterval(() => {
    const pending = db
      .prepare(`
        SELECT * FROM reservations
        WHERE status IN ('pending_billing', 'pending_allocation', 'pending_refund', 'pending_release')
        ORDER BY created_at LIMIT 20
      `)
      .all()
    for (const row of pending) {
      if (messaging) {
        if (row.status === 'pending_billing') {
          messaging.publish(
            'billing.charge',
            {
              operationId: row.id + '-charge',
              reservationId: row.id,
              customerId: row.customer_id,
              amount: row.price,
            },
            row.id + '-charge',
          ).catch((e) => logEvent('location', 'warn', 'reservation.charge_retry_failed', {
            reservationId: row.id,
            error: e.message,
          }))
        } else if (row.status === 'pending_allocation') {
          messaging.publish(
            'hosting.allocate',
            { reservationId: row.id, delayMs: roomDelayMs },
            row.id + '-allocate',
          ).catch((e) => logEvent('location', 'warn', 'reservation.allocation_retry_failed', {
            reservationId: row.id,
            error: e.message,
          }))
        } else if (row.status === 'pending_refund') {
          messaging.publish(
            'billing.refund',
            {
              operationId: row.id + '-refund',
              reservationId: row.id,
              customerId: row.customer_id,
              amount: row.price,
            },
            row.id + '-refund',
          ).catch((e) => logEvent('location', 'warn', 'reservation.refund_retry_failed', {
            reservationId: row.id,
            error: e.message,
          }))
        }
      } else {
        traiterReservation(row).catch((e) => {
          logEvent('location', 'warn', 'reservation.retry_failed', {
            reservationId: row.id,
            error: e.message,
          })
        })
      }
    }
  }, 2000)
  retry.unref()
  server.on('close', () => {
    clearInterval(retry)
    db.close()
    messaging?.close().catch(() => {})
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8080)
  const server = createLocationServer()
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Location prête sur le port ${server.address().port}`)
  })
}
