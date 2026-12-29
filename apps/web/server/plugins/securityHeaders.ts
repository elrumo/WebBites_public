import { getRequestProtocol, setResponseHeaders } from 'h3'
import { securityHeaders } from '../utils/securityHeaders'

// The `request` hook and not a middleware: it also covers static files, and it runs before the
// headers in `routeRules`, which a middleware would overwrite.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('request', (event) => {
    if (import.meta.dev) return // the dev server's own tools show the app in a frame
    setResponseHeaders(event, securityHeaders({
      appUrl: String(useRuntimeConfig().public.appUrl || ''),
      isHttps: getRequestProtocol(event) === 'https',
    }))
  })
})
