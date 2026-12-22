import { connect } from 'amqplib'
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api'
import { performance } from 'node:perf_hooks'
import { logEvent, recordMessageDuration } from './observability/signals.mjs'

export const EXCHANGE = 'gamehost.saga'
const tracer = trace.getTracer('gamehost.messaging')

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
        logEvent('messaging', 'error', 'rabbitmq.connection_error', {
          error: error.message,
        })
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
          logEvent('messaging', 'error', 'rabbitmq.channel_close_failed', {
            error: error.message,
          })
        })
      })
      await nextChannel.assertExchange(EXCHANGE, 'topic', { durable: true })
      await onReconnect?.(api)
    } catch (error) {
      logEvent('messaging', 'warn', 'rabbitmq.reconnect_scheduled', {
        error: error.message,
      })
      if (connection === nextConnection) {
        connection = undefined
        channel = undefined
      }
      if (nextConnection) {
        try {
          await nextConnection.close()
        } catch (closeError) {
          logEvent('messaging', 'error', 'rabbitmq.connection_close_failed', {
            error: closeError.message,
          })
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
    const span = tracer.startSpan('rabbitmq.publish', {
      kind: SpanKind.PRODUCER,
      attributes: {
        'messaging.system': 'rabbitmq',
        'messaging.destination.name': routeKey,
        'messaging.message.id': messageId,
        ...(payload.reservationId
          ? { 'reservation.id': payload.reservationId }
          : {}),
      },
    })
    const activeContext = trace.setSpan(context.active(), span)
    try {
      await context.with(activeContext, async () => {
        const headers = {}
        propagation.inject(context.active(), headers)
        activeChannel.publish(
          EXCHANGE,
          routeKey,
          Buffer.from(JSON.stringify(payload)),
          {
            persistent: true,
            messageId,
            contentType: 'application/json',
            headers,
          },
        )
        await activeChannel.waitForConfirms()
      })
    } catch (error) {
      span.recordException(error)
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
      throw error
    } finally {
      span.end()
    }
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
      const extractedContext = propagation.extract(
        context.active(),
        delivery.properties.headers || {},
      )
      const span = tracer.startSpan(
        'rabbitmq.process',
        {
          kind: SpanKind.CONSUMER,
          attributes: {
            'messaging.system': 'rabbitmq',
            'messaging.destination.name': queue,
            'messaging.rabbitmq.routing_key': delivery.fields.routingKey,
            'messaging.message.id': delivery.properties.messageId,
          },
        },
        extractedContext,
      )
      const activeContext = trace.setSpan(extractedContext, span)
      const startedAt = performance.now()
      let outcome = 'processed'
      let payload
      await context.with(activeContext, async () => {
        try {
          payload = JSON.parse(delivery.content.toString())
          if (payload.reservationId)
            span.setAttribute('reservation.id', payload.reservationId)
          await handler(payload, delivery)
          if (ackDelayMs > 0) {
            logEvent('messaging', 'warn', 'rabbitmq.test_ack_delay', {
              queue,
              delayMs: ackDelayMs,
              reservationId: payload.reservationId,
            })
            await new Promise((resolve) => setTimeout(resolve, ackDelayMs))
          }
          consumerChannel.ack(delivery)
        } catch (error) {
          outcome = 'failed'
          span.recordException(error)
          span.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
          logEvent('messaging', 'error', 'rabbitmq.message_processing_failed', {
            queue,
            messageId: delivery.properties.messageId,
            reservationId: payload?.reservationId,
            error: error.message,
          })
          try {
            consumerChannel.nack(delivery, false, true)
          } catch (nackError) {
            logEvent('messaging', 'error', 'rabbitmq.message_requeue_failed', {
              queue,
              messageId: delivery.properties.messageId,
              error: nackError.message,
            })
          }
        } finally {
          recordMessageDuration(queue, outcome, performance.now() - startedAt)
          span.end()
        }
      })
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
