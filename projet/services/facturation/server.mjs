import { DatabaseSync } from 'node:sqlite'
import { dirname, resolve } from 'node:path'
import { mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { createSagaMessaging } from '../../messaging.mjs'
import { createObservedServer, logEvent } from '../../observability/signals.mjs'

const identifiantValide = (valeur) =>
  typeof valeur === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(valeur)

function erreur(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

export function createBillingServer({
  databasePath = process.env.DATABASE_PATH || './data/facturation.sqlite',
  initialBalances = JSON.parse(
    process.env.INITIAL_BALANCES || '{"Sam":1000,"Lou":1000,"Alex":250}',
  ),
} = {}) {
  mkdirSync(dirname(resolve(databasePath)), { recursive: true })
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS accounts (
      customer_id TEXT PRIMARY KEY,
      balance INTEGER NOT NULL CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS operations (
      operation_id TEXT PRIMARY KEY,
      kind TEXT NOT NULL CHECK (kind IN ('charge', 'refund')),
      reservation_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      status TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_operation_per_reservation_kind
      ON operations(reservation_id, kind);
  `)
  const insertAccount = db.prepare(
    'INSERT OR IGNORE INTO accounts(customer_id, balance) VALUES (?, ?)',
  )
  for (const [customerId, balance] of Object.entries(initialBalances)) {
    if (!identifiantValide(customerId) || !Number.isSafeInteger(balance) || balance < 0) {
      db.close()
      throw new Error('Soldes initiaux invalides.')
    }
    insertAccount.run(customerId, balance)
  }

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

  function sameOperation(existing, { kind, reservationId, customerId, amount }) {
    return (
      existing.kind === kind &&
      existing.reservation_id === reservationId &&
      existing.customer_id === customerId &&
      existing.amount === amount
    )
  }

  function replay(operationId, demande) {
    const existing = db.prepare('SELECT * FROM operations WHERE operation_id = ?').get(operationId)
    if (!existing) return null
    if (!sameOperation(existing, demande))
      throw erreur('idempotency_conflict', 'Cette clé désigne déjà une autre opération.', 409)
    return { status: existing.status === 'charged' || existing.status === 'refunded' ? 200 : 409,
      body: JSON.parse(existing.response_json) }
  }

  function effectuerDebit(demande) {
    const cached = replay(demande.operationId, { ...demande, kind: 'charge' })
    if (cached) return cached
    const prior = db
      .prepare("SELECT * FROM operations WHERE reservation_id = ? AND kind = 'charge'")
      .get(demande.reservationId)
    if (prior)
      throw erreur('reservation_already_charged', 'Cette réservation possède déjà une opération de débit.', 409)

    const result = transact(() => {
      const account = db
        .prepare('SELECT balance FROM accounts WHERE customer_id = ?')
        .get(demande.customerId)
      if (!account) throw erreur('account_not_found', 'Compte introuvable.', 404)
      const charged = account.balance >= demande.amount
      const balance = charged ? account.balance - demande.amount : account.balance
      if (charged)
        db.prepare('UPDATE accounts SET balance = ? WHERE customer_id = ?').run(
          balance,
          demande.customerId,
        )
      const body = charged
        ? {
            operationId: demande.operationId,
            reservationId: demande.reservationId,
            status: 'charged',
            amount: demande.amount,
            balance,
          }
        : {
            error: {
              code: 'insufficient_funds',
              message: 'Solde insuffisant pour cette location.',
            },
          }
      db.prepare(`
        INSERT INTO operations
          (operation_id, kind, reservation_id, customer_id, amount, status, response_json, created_at)
        VALUES (?, 'charge', ?, ?, ?, ?, ?, ?)
      `).run(
        demande.operationId,
        demande.reservationId,
        demande.customerId,
        demande.amount,
        charged ? 'charged' : 'declined',
        JSON.stringify(body),
        Date.now(),
      )
      return { status: charged ? 201 : 409, body }
    })
    logEvent(
      'facturation',
      result.body.status === 'charged' ? 'info' : 'warn',
      'billing.charge_decided',
      {
        reservationId: demande.reservationId,
        customerId: demande.customerId,
        amount: demande.amount,
        decision: result.body.status === 'charged' ? 'charged' : 'declined',
        reason: result.body.error?.code,
      },
    )
    return result
  }

  function effectuerRemboursement(demande) {
    const cached = replay(demande.operationId, { ...demande, kind: 'refund' })
    if (cached) return cached
    const charge = db
      .prepare("SELECT * FROM operations WHERE reservation_id = ? AND kind = 'charge'")
      .get(demande.reservationId)
    if (!charge || charge.status !== 'charged')
      throw erreur('charge_not_found', 'Aucun débit confirmé à rembourser.', 409)
    if (charge.customer_id !== demande.customerId || charge.amount !== demande.amount)
      throw erreur('refund_mismatch', 'Le remboursement doit correspondre au débit confirmé.', 409)
    const prior = db
      .prepare("SELECT * FROM operations WHERE reservation_id = ? AND kind = 'refund'")
      .get(demande.reservationId)
    if (prior)
      throw erreur('already_refunded', 'Cette réservation a déjà été remboursée.', 409)

    const result = transact(() => {
      const account = db
        .prepare('SELECT balance FROM accounts WHERE customer_id = ?')
        .get(demande.customerId)
      if (!account) throw erreur('account_not_found', 'Compte introuvable.', 404)
      const balance = account.balance + demande.amount
      db.prepare('UPDATE accounts SET balance = ? WHERE customer_id = ?').run(
        balance,
        demande.customerId,
      )
      const body = {
        operationId: demande.operationId,
        reservationId: demande.reservationId,
        status: 'refunded',
        amount: demande.amount,
        balance,
      }
      db.prepare(`
        INSERT INTO operations
          (operation_id, kind, reservation_id, customer_id, amount, status, response_json, created_at)
        VALUES (?, 'refund', ?, ?, ?, 'refunded', ?, ?)
      `).run(
        demande.operationId,
        demande.reservationId,
        demande.customerId,
        demande.amount,
        JSON.stringify(body),
        Date.now(),
      )
      return { status: 201, body }
    })
    logEvent('facturation', 'info', 'billing.refund_completed', {
      reservationId: demande.reservationId,
      customerId: demande.customerId,
      amount: demande.amount,
    })
    return result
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

  const server = createObservedServer('facturation', async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname
      if (req.method === 'GET' && path === '/health')
        return json(res, 200, { ready: true, service: 'facturation' })
      const accountPath = path.match(/^\/accounts\/([^/]+)$/)
      if (req.method === 'GET' && accountPath) {
        const customerId = decodeURIComponent(accountPath[1])
        const account = db
          .prepare('SELECT customer_id AS customerId, balance FROM accounts WHERE customer_id = ?')
          .get(customerId)
        if (!account) throw erreur('account_not_found', 'Compte introuvable.', 404)
        return json(res, 200, account)
      }
      if (req.method === 'POST' && (path === '/charges' || path === '/refunds')) {
        const body = await lireDemande(req)
        const demande = {
          operationId: body?.operationId,
          reservationId: body?.reservationId,
          customerId: body?.customerId,
          amount: body?.amount,
        }
        if (
          Object.keys(body || {}).some(
            (key) => !['operationId', 'reservationId', 'customerId', 'amount'].includes(key),
          ) ||
          !identifiantValide(demande.operationId) ||
          !identifiantValide(demande.reservationId) ||
          !identifiantValide(demande.customerId) ||
          !Number.isSafeInteger(demande.amount) ||
          demande.amount <= 0
        )
          throw erreur('invalid_request', 'Vérifiez les identifiants et le montant en crédits.')
        const resultat =
          path === '/charges' ? effectuerDebit(demande) : effectuerRemboursement(demande)
        return json(res, resultat.status, resultat.body)
      }
      throw erreur('not_found', 'Route introuvable.', 404)
    } catch (e) {
      if (e.status) return json(res, e.status, { error: { code: e.code, message: e.message } })
      logEvent('facturation', 'error', 'billing.internal_error', { error: e.message })
      return json(res, 500, {
        error: { code: 'internal_error', message: 'Erreur interne du service Facturation.' },
      })
    }
  })

  let messaging
  async function setupMessaging(instance) {
    messaging = instance
    await messaging.consume(
      'billing.charge.commands',
      ['billing.charge'],
      async (command) => {
        try {
          const result = effectuerDebit({
            operationId: command.operationId,
            reservationId: command.reservationId,
            customerId: command.customerId,
            amount: command.amount,
          })
          if (result.body.status === 'charged') {
            await messaging.publish(
              'billing.charged',
              {
                type: 'billing.charged',
                reservationId: command.reservationId,
                operationId: command.operationId,
                amount: command.amount,
              },
              command.reservationId + '-charged',
            )
          } else {
            await messaging.publish(
              'billing.charge_declined',
              {
                type: 'billing.charge_declined',
                reservationId: command.reservationId,
                operationId: command.operationId,
                error: result.body.error,
              },
              command.reservationId + '-charge-declined',
            )
          }
        } catch (error) {
          if (error.status === 409) throw error
          throw error
        }
      },
    )
    await messaging.consume(
      'billing.refund.commands',
      ['billing.refund'],
      async (command) => {
        const result = effectuerRemboursement({
          operationId: command.operationId,
          reservationId: command.reservationId,
          customerId: command.customerId,
          amount: command.amount,
        })
        await messaging.publish(
          'billing.refunded',
          {
            type: 'billing.refunded',
            reservationId: command.reservationId,
            operationId: command.operationId,
            amount: command.amount,
          },
          command.reservationId + '-refunded',
        )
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
      logEvent('facturation', 'info', 'rabbitmq.connected')
    }).catch((error) => {
      logEvent('facturation', 'warn', 'rabbitmq.connection_unavailable', {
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
  const port = Number(process.env.PORT || 8081)
  const server = createBillingServer()
  server.listen(port, process.env.HOST || '0.0.0.0', () => {
    console.log(`Facturation prête sur le port ${server.address().port}`)
  })
}
