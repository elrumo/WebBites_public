import { defineMiddleware } from 'nitro'

/**
 * Runs before every other middleware (they run in file-name order) and keeps
 * two things the way Nitro 2 did them.
 *
 * 1. The CORS headers the `cors: true` route rule used to put on every
 *    response. They are defaults: a handler or middleware that sets its own
 *    (cors-mcp.ts) overrides them.
 *
 * 2. Headers a handler sets with `setResponseHeader(s)` and friends still
 *    reach the response when the handler then returns a `Response` of its own.
 *    h3 v2 drops them from a returned 4xx/5xx `Response`, and lets them
 *    overwrite the returned `Response`'s headers otherwise. In Nitro 2 the
 *    returned response's own headers won, and the rest were kept. Thrown
 *    errors are handled in server/error.ts.
 *
 * 3. A string answer with no content type is sent as text/html, as h3 v1 did
 *    (v2 says text/plain, which would show a page's markup as text).
 */
const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': '*',
  'access-control-allow-headers': '*',
  'access-control-max-age': '0',
}

export default defineMiddleware(async (event, next) => {
  for (const [name, value] of Object.entries(CORS_HEADERS)) event.res.headers.set(name, value)

  const result = await next()

  if (typeof result === 'string' && !event.res.headers.has('content-type')) {
    event.res.headers.set('content-type', 'text/html')
  }

  if (result instanceof Response) {
    const own = result.headers
    if (result.status >= 400) {
      for (const [name, value] of event.res.headers) {
        if (name !== 'set-cookie' && !own.has(name)) event.res.errHeaders.set(name, value)
      }
      for (const cookie of event.res.headers.getSetCookie()) event.res.errHeaders.append('set-cookie', cookie)
    } else {
      for (const name of [...event.res.headers.keys()]) {
        if (name !== 'set-cookie' && own.has(name)) event.res.headers.delete(name)
      }
    }
  }

  return result
})
