import { context, logs, metrics, SeverityNumber, trace } from '@opentelemetry/api'
import { performance } from 'node:perf_hooks'
import { createServer } from 'node:http'

const meter = metrics.getMeter('gamehost')
const requestDuration = meter.createHistogram('gamehost.http.server.duration', {
  description: 'Durée des requêtes HTTP métier.',
  unit: 'ms',
})
const messageDuration = meter.createHistogram('gamehost.messaging.consumer.duration', {
  description: 'Durée de traitement des messages RabbitMQ, jusqu’à leur ACK.',
  unit: 'ms',
})

const routeFor = (service, requestUrl) => {
  const path = (requestUrl || '/').split('?', 1)[0]
  if (service === 'location') {
    if (path === '/health' || path === '/offers' || path === '/reservations')
      return path
    if (/^\/reservations\/[^/]+\/close$/.test(path))
      return '/reservations/{reservationId}/close'
    if (/^\/reservations\/[^/]+$/.test(path))
      return '/reservations/{reservationId}'
    if (/^\/customers\/[^/]+\/reservations$/.test(path))
      return '/customers/{customerId}/reservations'
  } else if (service === 'facturation') {
    if (path === '/health' || path === '/charges' || path === '/refunds')
      return path
    if (/^\/accounts\/[^/]+$/.test(path)) return '/accounts/{customerId}'
  } else if (service === 'hebergement') {
    if (path === '/health') return path
    if (/^\/rooms\/[^/]+$/.test(path)) return '/rooms/{roomId}'
    if (/^\/rooms\/[^/]+\/.+$/.test(path)) return '/rooms/{roomId}/*'
  }
  return 'unmatched'
}

export function createObservedServer(service, handler) {
  return createServer((req, res) => {
    const startedAt = performance.now()
    res.once('finish', () => {
      const route = routeFor(service, req.url)
      if (route === '/health') return
      requestDuration.record(performance.now() - startedAt, {
        service,
        method: req.method || 'UNKNOWN',
        route,
        status_code: res.statusCode,
      })
    })
    return handler(req, res)
  })
}

export function recordMessageDuration(queue, outcome, durationMs) {
  messageDuration.record(durationMs, { queue, outcome })
}

const loggers = new Map()
const severityNumbers = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
}

export function logEvent(service, severity, event, fields = {}) {
  const attributes = Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined && value !== null),
  )
  const spanContext = trace.getActiveSpan()?.spanContext()
  const record = {
    timestamp: new Date().toISOString(),
    severity,
    service,
    event,
    ...attributes,
    ...(spanContext
      ? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
      : {}),
  }
  const write = severity === 'error' ? console.error : severity === 'warn' ? console.warn : console.log
  write(JSON.stringify(record))

  let logger = loggers.get(service)
  if (!logger) {
    logger = logs.getLogger(service, '1.0.0')
    loggers.set(service, logger)
  }
  logger.emit({
    context: context.active(),
    eventName: event,
    severityNumber: severityNumbers[severity] || SeverityNumber.INFO,
    severityText: severity.toUpperCase(),
    body: event,
    attributes: {
      service,
      event,
      ...attributes,
      ...(spanContext
        ? { trace_id: spanContext.traceId, span_id: spanContext.spanId }
        : {}),
    },
  })
}
