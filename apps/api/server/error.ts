import { defineErrorHandler } from 'nitro'
import { HTTPError, getRequestURL } from 'nitro/h3'

/**
 * Error responses, kept as Nitro 2 sent them.
 *
 * The apps, the browser extensions and the website read `statusCode`,
 * `statusMessage`, `message` and `data` off our error bodies. Nitro 3's
 * built-in handler answers `{ error, status, message }` instead, so this one
 * writes the old body (plus `status`, the new name).
 *
 * It also keeps the headers a handler set before it threw. h3 v2 drops them
 * from error responses, which lost `Retry-After` and the `X-RateLimit-*`
 * headers on a 429 and `WWW-Authenticate` on the MCP endpoint's 401 (the
 * header MCP clients read to find our authorization server).
 */
export default defineErrorHandler((error, event) => {
  const httpError = HTTPError.isError(error) ? error : new HTTPError(error as any)
  // Anything that was not thrown as an HTTP error is a bug: don't echo it.
  const sensitive = !!(httpError.unhandled || (error as any)?.fatal || !HTTPError.isError(error))
  const statusCode = httpError.status || 500
  let message = httpError.message
  let statusMessage = httpError.statusText || 'Server Error'
  // h3 v2's "no route" error, worded as h3 v1 worded it.
  if (statusCode === 404 && !httpError.statusText && message.startsWith('Cannot find any route matching [')) {
    message = statusMessage = `Cannot find any route matching ${event.url.pathname}.`
  }

  let url: URL
  try {
    url = getRequestURL(event, { xForwardedHost: true, xForwardedProto: true })
  } catch {
    url = new URL(event.req.url)
  }

  // h3 has already logged the stack; this adds the request it came from.
  if (sensitive) {
    console.error(`[request error] [unhandled] [${event.req.method}] ${url}: ${(error as any)?.message}`)
  }

  const headers = new Headers(event.res.headers)
  for (const [name, value] of event.res.errHeaders) headers.set(name, value)
  if (httpError.headers) for (const [name, value] of httpError.headers) headers.set(name, value)
  headers.set('content-type', 'application/json')
  headers.set('x-content-type-options', 'nosniff')
  headers.set('x-frame-options', 'DENY')
  headers.set('referrer-policy', 'no-referrer')
  headers.set('content-security-policy', "script-src 'none'; frame-ancestors 'none';")
  if (statusCode === 404 || !headers.has('cache-control')) headers.set('cache-control', 'no-cache')

  const body = {
    error: true,
    url: url.href,
    status: statusCode,
    statusCode,
    statusMessage,
    message: sensitive ? 'Server Error' : message,
    data: sensitive ? undefined : httpError.data,
  }

  return new Response(JSON.stringify(body, null, 2), { status: statusCode, statusText: statusMessage, headers })
})
