import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { creerPartie } from '../../../duo/jeu.mjs'

const rooms = new Map()
const identifiantValide = (value) =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)

function erreur(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function etat(roomId, room) {
  return {
    roomId,
    status: Date.now() >= room.readyAt ? 'ready' : 'preparing',
    readyAt: room.readyAt,
    url: '/rooms/' + roomId + '/',
  }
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

export function createHostingServer() {
  return createServer(async (req, res) => {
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
        const existing = rooms.get(roomPath[1])
        if (existing) return json(res, 200, etat(roomPath[1], existing))
        const room = { readyAt: Date.now() + delayMs, game: creerPartie(Date.now() + delayMs) }
        rooms.set(roomPath[1], room)
        return json(res, 201, etat(roomPath[1], room))
      }
      if (roomPath && req.method === 'GET') {
        const room = rooms.get(roomPath[1])
        if (!room) throw erreur('room_not_found', 'Salle introuvable.', 404)
        return json(res, 200, etat(roomPath[1], room))
      }
      if (roomPath && req.method === 'DELETE') {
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
      console.error('Erreur Hébergement:', e.message)
      return json(res, 500, {
        error: { code: 'internal_error', message: 'Erreur interne du service Hébergement.' },
      })
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8083)
  const server = createHostingServer()
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Hébergement prêt sur le port ${server.address().port}`)
  })
}
