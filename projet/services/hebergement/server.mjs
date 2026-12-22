import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { creerPartie } from '../../../duo/jeu.mjs'
import { createSagaMessaging } from '../../messaging.mjs'
import { createObservedServer, logEvent } from '../../observability/signals.mjs'

function erreur(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function json(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

async function lireDemande(req) {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 2048) throw erreur('payload_too_large', 'Corps de requête trop volumineux.', 413)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw erreur('invalid_json', 'JSON incorrect.')
  }
}

export function createHostingServer({
  databasePath = process.env.DATABASE_PATH || './data/hebergement.sqlite',
  capacity = Number(process.env.CAPACITY || 1),
} = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1)
    throw new Error('CAPACITY doit être un entier positif.')

  mkdirSync(dirname(resolve(databasePath)), { recursive: true })
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS allocations (
      room_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK (status IN ('preparing', 'ready', 'failed', 'released')),
      ready_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS allocations_by_status ON allocations(status);
  `)
  const rooms = new Map()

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

  function addRoom(roomId, readyAt) {
    const room = { readyAt, game: creerPartie(readyAt) }
    rooms.set(roomId, room)
    return room
  }

  for (const allocation of db
    .prepare("SELECT room_id, ready_at FROM allocations WHERE status IN ('preparing', 'ready')")
    .all()) {
    addRoom(allocation.room_id, allocation.ready_at)
  }

  function roomState(roomId, room) {
    const status = Date.now() >= room.readyAt ? 'ready' : 'preparing'
    if (status === 'ready') {
      db.prepare("UPDATE allocations SET status = 'ready' WHERE room_id = ? AND status = 'preparing'")
        .run(roomId)
    }
    return {
      roomId,
      status,
      readyAt: room.readyAt,
      url: '/rooms/' + roomId + '/',
    }
  }

  function allocate(roomId, delayMs) {
    let result
    try {
      result = transact(() => {
        const existing = db.prepare('SELECT * FROM allocations WHERE room_id = ?').get(roomId)
        if (existing) {
          if (existing.status === 'released')
            throw erreur('allocation_closed', 'Cette allocation a déjà été libérée.', 409)
          if (existing.status === 'failed')
            throw erreur('provisioning_failed', 'La salle n’a pas pu être fournie.', 422)
          return { allocation: existing, created: false }
        }

        const active = db
          .prepare("SELECT COUNT(*) AS count FROM allocations WHERE status IN ('preparing', 'ready', 'failed')")
          .get().count
        if (active >= capacity)
          throw erreur('capacity_unavailable', 'Toutes les salles sont occupées.', 409)

        const readyAt = Date.now() + delayMs
        db.prepare('INSERT INTO allocations (room_id, status, ready_at) VALUES (?, ?, ?)')
          .run(roomId, 'preparing', readyAt)
        return {
          allocation: { room_id: roomId, status: 'preparing', ready_at: readyAt },
          created: true,
        }
      })
    } catch (error) {
      if (error.code === 'capacity_unavailable')
        logEvent('hebergement', 'warn', 'hosting.allocation_refused', {
          reservationId: roomId,
          reason: error.code,
          capacity,
        })
      throw error
    }

    let room = rooms.get(roomId)
    try {
      room = room || addRoom(roomId, result.allocation.ready_at)
    } catch {
      db.prepare("UPDATE allocations SET status = 'failed' WHERE room_id = ?").run(roomId)
      throw erreur('provisioning_failed', 'La salle n’a pas pu être fournie.', 422)
    }
    const state = roomState(roomId, room)
    logEvent('hebergement', 'info', 'hosting.allocation_decided', {
      reservationId: roomId,
      decision: 'allocated',
      status: state.status,
      delayMs,
      created: result.created,
    })
    return { state, created: result.created }
  }

  const server = createObservedServer('hebergement', async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      if (req.method === 'GET' && path === '/health')
        return json(res, 200, { ready: true, service: 'hebergement' })

      const roomPath = path.match(/^\/rooms\/([A-Za-z0-9_-]{1,64})$/)
      if (roomPath && req.method === 'POST') {
        const body = await lireDemande(req)
        const delayMs = body?.delayMs ?? 0
        if (
          Object.keys(body || {}).some((key) => key !== 'delayMs') ||
          !Number.isSafeInteger(delayMs) ||
          delayMs < 0 ||
          delayMs > 60000
        )
          throw erreur('invalid_request', 'delayMs doit être un entier entre 0 et 60000.')
        const allocation = allocate(roomPath[1], delayMs)
        return json(res, allocation.created ? 201 : 200, allocation.state)
      }
      if (roomPath && req.method === 'GET') {
        const room = rooms.get(roomPath[1])
        const allocation = db.prepare('SELECT status FROM allocations WHERE room_id = ?').get(roomPath[1])
        if (!room || !allocation || allocation.status === 'released' || allocation.status === 'failed')
          throw erreur('room_not_found', 'Salle introuvable.', 404)
        return json(res, 200, roomState(roomPath[1], room))
      }
      if (roomPath && req.method === 'DELETE') {
        transact(() => {
          db.prepare("UPDATE allocations SET status = 'released' WHERE room_id = ? AND status != 'released'")
            .run(roomPath[1])
        })
        rooms.delete(roomPath[1])
        return json(res, 200, { roomId: roomPath[1], status: 'stopped' })
      }

      const gamePath = path.match(/^\/rooms\/([A-Za-z0-9_-]{1,64})(\/.*)$/)
      if (gamePath && ['GET', 'POST'].includes(req.method)) {
        const room = rooms.get(gamePath[1])
        if (!room) throw erreur('room_not_found', 'Cette salle est arrêtée.', 410)
        return room.game(req, res, gamePath[2])
      }
      throw erreur('not_found', 'Route introuvable.', 404)
    } catch (e) {
      if (e.status) return json(res, e.status, { error: { code: e.code, message: e.message } })
      logEvent('hebergement', 'error', 'hosting.internal_error', { error: e.message })
      return json(res, 500, {
        error: { code: 'internal_error', message: 'Erreur interne du service Hébergement.' },
      })
    }
  })

  let messaging
  async function setupMessaging(instance) {
    messaging = instance
    await messaging.consume(
      'hosting.allocate.commands',
      ['hosting.allocate'],
      async (command) => {
        try {
          const allocation = allocate(command.reservationId, command.delayMs ?? 0)
          await messaging.publish(
            'hosting.allocated',
            {
              type: 'hosting.allocated',
              reservationId: command.reservationId,
              status: allocation.state.status,
              readyAt: allocation.state.readyAt,
            },
            command.reservationId + '-allocated',
          )
        } catch (error) {
          if (error.code === 'capacity_unavailable') {
            await messaging.publish(
              'hosting.capacity_refused',
              {
                type: 'hosting.capacity_refused',
                reservationId: command.reservationId,
                error: { code: error.code, message: error.message },
              },
              command.reservationId + '-capacity-refused',
            )
          } else if (error.code === 'allocation_closed' || error.code === 'provisioning_failed') {
            await messaging.publish(
              'hosting.provisioning_failed',
              {
                type: 'hosting.provisioning_failed',
                reservationId: command.reservationId,
                error: { code: error.code, message: error.message },
              },
              command.reservationId + '-provisioning-failed',
            )
          } else {
            throw error
          }
        }
      },
    )
  }

  if (process.env.RABBITMQ_ENABLED === 'true') {
    createSagaMessaging({
      url: process.env.RABBITMQ_URL,
      password: process.env.RABBIT_PASSWORD,
      onReconnect: setupMessaging,
    }).then((instance) => {
      messaging = instance
      logEvent('hebergement', 'info', 'rabbitmq.connected')
    }).catch((error) => {
      logEvent('hebergement', 'warn', 'rabbitmq.connection_unavailable', {
        error: error.message,
      })
    })
  }

  server.on('close', () => {
    db.close()
    messaging?.close().catch(() => {})
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8083)
  const server = createHostingServer()
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Hébergement prêt sur le port ${server.address().port}`)
  })
}
