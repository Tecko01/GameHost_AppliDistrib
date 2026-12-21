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

  async function open() {
    connection = await connect(
      url || {
        hostname: 'rabbitmq',
        username,
        password,
      },
    )
    connection.on('error', () => {})
    connection.on('close', () => {
      channel = undefined
      setTimeout(() => open().then(() => onReconnect?.(api)).catch(retry), 2000)
    })
    channel = await connection.createConfirmChannel()
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true })
  }

  function retry() {
    setTimeout(() => open().then(() => onReconnect?.(api)).catch(retry), 2000)
  }

  async function publish(routeKey, payload, messageId) {
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true })
    channel.publish(
      EXCHANGE,
      routeKey,
      Buffer.from(JSON.stringify(payload)),
      { persistent: true, messageId, contentType: 'application/json' },
    )
    await channel.waitForConfirms()
  }

  async function consume(queue, routeKeys, handler) {
    await channel.assertQueue(queue, { durable: true })
    for (const routeKey of routeKeys)
      await channel.bindQueue(queue, EXCHANGE, routeKey)
    await channel.prefetch(10)
    await channel.consume(queue, async (delivery) => {
      if (!delivery) return
      try {
        const payload = JSON.parse(delivery.content.toString())
        await handler(payload, delivery)
        if (ackDelayMs > 0) {
          console.log(`Délai de test avant ACK: ${ackDelayMs} ms (${queue})`)
          await new Promise((resolve) => setTimeout(resolve, ackDelayMs))
        }
        channel.ack(delivery)
      } catch (error) {
        console.error(`Échec du message ${queue}:`, error.message)
        channel.nack(delivery, false, true)
      }
    })
  }

  function close() {
    return connection?.close()
  }

  const api = { publish, consume, close }
  await open()
  await onReconnect?.(api)
  return api
}
