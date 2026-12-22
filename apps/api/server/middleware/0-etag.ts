import { defineMiddleware } from 'nitro'
import { getHeader } from 'nitro/h3'
import { createHash } from 'node:crypto'

/**
 * Every JSON answer to a signed-in GET carries an ETag, and a client that sends it back
 * (`If-None-Match`) gets an empty 304 when nothing has changed.
 *
 * The handler, with its permission checks, always runs first: this saves the transfer and the client's
 * work, never a check, and the answer is as current as without it. `private` keeps these per-user
 * answers out of the CDN, `no-cache` makes a client ask each time before it reuses its copy.
 */
export default defineMiddleware(async (event, next) => {
  const result = await next()

  if (event.req.method !== 'GET' || !(event.context.apiKey || event.context.session)) return result
  if (!result || typeof result !== 'object') return result
  if (!Array.isArray(result) && Object.getPrototypeOf(result) !== Object.prototype) return result
  if ((event.res.status ?? 200) !== 200 || event.res.headers.has('cache-control')) return result

  const body = JSON.stringify(result)
  const etag = `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`
  event.res.headers.set('cache-control', 'private, no-cache')
  event.res.headers.set('etag', etag)

  // Weak comparison (RFC 9110 §13.1.2): a proxy that compresses may add or drop the `W/`.
  const bare = (tag: string) => tag.trim().replace(/^W\//, '')
  if (getHeader(event, 'if-none-match')?.split(',').some((tag) => bare(tag) === bare(etag))) {
    return new Response(null, { status: 304 })
  }

  event.res.headers.set('content-type', 'application/json;charset=UTF-8')
  return body
})
