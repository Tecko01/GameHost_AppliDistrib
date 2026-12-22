import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createHostingServer } from './server.mjs'

async function start(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

async function postRoom(baseUrl, roomId) {
  const response = await fetch(baseUrl + '/rooms/' + roomId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ delayMs: 0 }),
  })
  return { status: response.status, body: await response.json() }
}

test('Hébergement arbitre la dernière salle simultanément et persiste son allocation', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gamehost-hebergement-'))
  const databasePath = join(directory, 'hosting.sqlite')
  let server = createHostingServer({ databasePath, capacity: 1 })
  let baseUrl = await start(server)
  t.after(async () => {
    if (server.listening) {
      server.close()
      await once(server, 'close')
    }
    rmSync(directory, { recursive: true, maxRetries: 5, retryDelay: 100 })
  })

  const competing = await Promise.all([
    postRoom(baseUrl, 'room-sam'),
    postRoom(baseUrl, 'room-lou'),
  ])
  assert.equal(competing.filter((result) => result.status === 201).length, 1)
  assert.equal(competing.filter((result) => result.status === 409).length, 1)
  const allocatedRoom = competing.find((result) => result.status === 201).body.roomId

  server.close()
  await once(server, 'close')
  server = createHostingServer({ databasePath, capacity: 1 })
  baseUrl = await start(server)

  assert.equal((await postRoom(baseUrl, 'room-third')).status, 409)
  assert.equal((await fetch(baseUrl + '/rooms/' + allocatedRoom)).status, 200)

  assert.equal(
    (await fetch(baseUrl + '/rooms/' + allocatedRoom, { method: 'DELETE' })).status,
    200,
  )
  assert.equal((await postRoom(baseUrl, 'room-third')).status, 201)
})
