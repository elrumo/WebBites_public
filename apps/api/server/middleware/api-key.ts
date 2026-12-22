import { defineMiddleware } from 'nitro'
import { getHeader, HTTPError, getCookie, getRequestURL, getRequestIP, setResponseStatus } from 'nitro/h3'
import { validateParseToken } from '../utils/raycast-auth.js'
import { sessionOwner } from '../utils/sessionCache.js'
import { validateApiKey, validateInternalApiKey } from '../utils/api-keys'
import { routeAccess, normalisePath, startsBeforeCheck } from '../utils/apiRouteAccess'

/**
 * Authentication gate for every /v1/* route.
 *
 * - PUBLIC routes pass untouched (they authenticate themselves: Stripe/Apple
 *   signatures, OAuth `state`, signed audio tokens, or are genuinely public).
 * - The internal key (CUSTOM_API_KEY, raw or Bearer, or the legacy Basic
 *   credential — see validateInternalApiKey) passes everywhere. That is what
 *   callBackendEndpoint (QStash pipeline) and parse-compose triggers send.
 * - INTERNAL_ONLY routes take raw savedSiteId/userId and trust them, so a user
 *   credential is not enough: they need the internal key.
 * - Everything else needs a user: Parse session (Bearer r:...), API key
 *   (Bearer wb_live_...) or the wb_api_key cookie.
 */

export default defineMiddleware(async (event, next) => {
  let path: string
  try {
    path = normalisePath(getRequestURL(event).pathname)
  } catch {
    throw new HTTPError({ statusCode: 400, message: 'Malformed path' })
  }

  const access = routeAccess(path)
  if (access === 'none' || access === 'public') return

  // A preflight carries no credential, so it cannot be asked for one, but it
  // must not reach a handler either. This used to be `return` for every
  // OPTIONS request, before the path was even looked at: a route file with no
  // method suffix answers every method, so `OPTIONS /setACL` (or any other
  // suffix-less route that does not read a body) ran with no credential at
  // all. The `cors` route rule only adds headers, it never ends the request.
  // Answer here instead; those headers are already on the response.
  if (event.req.method === 'OPTIONS') {
    setResponseStatus(event, 204)
    return ''
  }

  if (validateInternalApiKey(event)) {
    event.context.internal = true
    return
  }

  if (access === 'internal') {
    throw new HTTPError({ statusCode: 401, message: 'Internal route: missing or invalid internal API key' })
  }

  const authHeader = getHeader(event, 'authorization')

  if (authHeader?.startsWith('Bearer r:')) {
    const token = authHeader.substring(7)
    // Throws 401 itself on a bad/expired session, 503 when the check fails.
    const checked = validateParseToken(event)

    const owner = startsBeforeCheck(event.req.method, path) ? sessionOwner(token) : undefined
    if (!owner) await checked
    // For the rate limiter: this token is a real session, so it may name a
    // bucket of its own (see middleware/api-rate-limit.ts).
    event.context.verifiedCredential = token
    if (!owner) return

    // A read by a session this server has seen: the route starts while the
    // check runs, and nothing leaves until it has passed. An ended session is
    // a 401 whatever the route made of it.
    event.context.sessionOwner = owner
    const answer = (async () => next())()
    answer.catch(() => {}) // not unhandled if the check throws first
    await checked
    return answer
  }

  const apiKey = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : getCookie(event, 'wb_api_key')
  if (!apiKey) throw new HTTPError({ statusCode: 401, message: 'Missing API key.' })

  let userId: string | null
  try {
    userId = await validateApiKey(apiKey)
  } catch (error: any) {
    console.error(`[AUTH:MIDDLEWARE] API key validation error: ${error.message} (IP: ${getRequestIP(event)}, Path: ${path})`)
    throw new HTTPError({ statusCode: 500, message: 'Failed to validate API key' })
  }

  if (!userId) {
    console.error(`[AUTH:MIDDLEWARE] Invalid API key attempt from ${getRequestIP(event)}`)
    throw new HTTPError({ statusCode: 401, message: 'Invalid API key' })
  }

  event.context.apiKey = { key: apiKey, userId }
  event.context.verifiedCredential = apiKey
})
