import { connect } from 'amqplib'

export const EXCHANGE = 'gamehost.saga'

export async function createSagaMessaging({
  url,
  username = 'tp',
  password,
  onReconnect,
}) {
  const ackDelayMs = Number(process.env.RABBITMQ_ACK_DELAY_MS || 0)
  if (!Number.isSafeInteger(ackDelayMs) || ackDelayMs < 0 || ackDelayMs > 60000)
    throw new Error('RABBITMQ_ACK_DELAY_MS doit être compris entre 0 et 60000.')

  let connection
  let channel
  let reconnectTimer
  let connecting = false
  let stopping = false
  const api = { publish, consume, close }

  function scheduleReconnect() {
    if (stopping || reconnectTimer) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined
      connectAndSetup()
    }, 2000)
    reconnectTimer.unref()
  }

  async function connectAndSetup() {
    if (stopping || connecting) return
    connecting = true
    let nextConnection
    try {
      nextConnection = await connect(
        url || {
          hostname: 'rabbitmq',
          username,
          password,
        },
      )
      if (stopping) {
        await nextConnection.close()
        return
      }

      connection = nextConnection
      nextConnection.on('error', (error) => {
        console.error('Erreur de connexion RabbitMQ:', error.message)
      })
      nextConnection.on('close', () => {
        if (connection !== nextConnection) return
        connection = undefined
        channel = undefined
        scheduleReconnect()
      })

      const nextChannel = await nextConnection.createConfirmChannel()
      if (connection !== nextConnection) {
        await nextChannel.close()
        return
      }
      channel = nextChannel
      nextChannel.on('close', () => {
        if (channel !== nextChannel || connection !== nextConnection) return
        channel = undefined
        nextConnection.close().catch((error) => {
          console.error('Fermeture de connexion RabbitMQ après perte du canal:', error.message)
        })
      })
      await nextChannel.assertExchange(EXCHANGE, 'topic', { durable: true })
      await onReconnect?.(api)
    } catch (error) {
      console.error('Connexion RabbitMQ impossible; nouvelle tentative prévue:', error.message)
      if (connection === nextConnection) {
        connection = undefined
        channel = undefined
      }
      if (nextConnection) {
        try {
          await nextConnection.close()
        } catch (closeError) {
          console.error('Fermeture de la connexion RabbitMQ échouée:', closeError.message)
        }
      }
      scheduleReconnect()
    } finally {
      connecting = false
    }
  }

  async function publish(routeKey, payload, messageId) {
    const activeChannel = channel
    if (!activeChannel) {
      throw Object.assign(new Error('RabbitMQ est temporairement indisponible.'), {
        code: 'messaging_unavailable',
      })
    }
    await activeChannel.assertExchange(EXCHANGE, 'topic', { durable: true })
    activeChannel.publish(
      EXCHANGE,
      routeKey,
      Buffer.from(JSON.stringify(payload)),
      { persistent: true, messageId, contentType: 'application/json' },
    )
    await activeChannel.waitForConfirms()
  }

  async function consume(queue, routeKeys, handler) {
    const consumerChannel = channel
    if (!consumerChannel)
      throw Object.assign(new Error('RabbitMQ est temporairement indisponible.'), {
        code: 'messaging_unavailable',
      })
    await consumerChannel.assertQueue(queue, { durable: true })
    for (const routeKey of routeKeys)
      await consumerChannel.bindQueue(queue, EXCHANGE, routeKey)
    await consumerChannel.prefetch(10)
    await consumerChannel.consume(queue, async (delivery) => {
      if (!delivery) return
      try {
        const payload = JSON.parse(delivery.content.toString())
        await handler(payload, delivery)
        if (ackDelayMs > 0) {
          console.log(`Délai de test avant ACK: ${ackDelayMs} ms (${queue})`)
          await new Promise((resolve) => setTimeout(resolve, ackDelayMs))
        }
        consumerChannel.ack(delivery)
      } catch (error) {
        console.error(`Échec du message ${queue}:`, error.message)
        try {
          consumerChannel.nack(delivery, false, true)
        } catch (nackError) {
          console.error(`Impossible de remettre le message ${queue} en file:`, nackError.message)
        }
      }
    })
  }

  async function close() {
    stopping = true
    if (reconnectTimer) clearTimeout(reconnectTimer)
    const activeConnection = connection
    connection = undefined
    channel = undefined
    if (activeConnection) await activeConnection.close()
  }

  await connectAndSetup()
  return api
}
