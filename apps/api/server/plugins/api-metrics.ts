import { recordApiMetric } from '../utils/apiMetrics'
import { definePlugin } from 'nitro'

/**
 * Times every public developer API request (/v1/api/*) and records it in the
 * hourly Redis buckets read by /v1/admin/api-metrics. Fire-and-forget: a Redis
 * outage never slows or fails the request.
 */
export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    if (event.url.pathname.startsWith('/v1/api/')) event.context.apiMetricsStart = performance.now()
  })

  // Nitro 3: `response` (the finished Response, thrown errors included)
  // replaces Nitro 2's `afterResponse`.
  nitroApp.hooks.hook('response', (res, event) => {
    const start = event.context.apiMetricsStart
    if (start === undefined) return

    // Auth failures never reach the router, so they have no matched route.
    const route = `${event.req.method} ${event.context.matchedRoute?.route || '(unmatched)'}`
    recordApiMetric(route, res.status, performance.now() - start, event.context.apiKey?.userId)
      .catch(() => {})
  })
})
