import { joinURL } from 'ufo'

// Endpoints that authenticate via Parse session token instead of API key
const PARSE_SESSION_PATHS = ['boards', 'public/boards', 'bookmarks', 'tags', 'automations', 'backups', 'reading']

/**
 * Headers worth passing through to the backend.
 *
 * This list is deliberately an allow-list. Forwarding the incoming request
 * headers wholesale sent the browser's `host: webbites.io` along to
 * api.webbites.io, and the reverse proxy in front of the backend routes by
 * Host — so every proxied call landed on the *website* container and came back
 * `404 Page not found: /v1/boards`. `content-length`, `connection` and
 * `accept-encoding` are equally unsafe to copy onto a re-encoded request body.
 */
const FORWARDED_HEADERS = ['accept-language', 'user-agent', 'x-request-id', 'bypass-tunnel-reminder', 'x-board-unlock', 'if-none-match']

/** An error's JSON body. The answer is read as bytes, so `data` is not parsed yet. */
const errorBody = (error: any) => {
  try { return JSON.parse(new TextDecoder().decode(error.data)) } catch { return undefined }
}

export default defineEventHandler(async (event) => {
  const apiKeyCookie = getCookie(event, 'wb_api_key')
  const parseSessionCookie = getHeader(event, 'x-parse-session-token') || getCookie(event, 'parse.session')

  // Get the path from the URL
  const path = getRouterParam(event, 'path') || ''

  // `public/*` is what a logged-out visitor's shared-board page reads, and
  // where a wishlist's "I'll get this" goes. The backend serves it without
  // credentials; a session, when there is one, is passed along only so a
  // wishlist can keep its gifts from its own owner, and the public routes
  // ignore a stale one rather than answer 401. No `..` that could climb out of
  // `public/` once the URL is resolved.
  const publicMethod = getMethod(event)
  if (path.startsWith('public/') && ['GET', 'POST', 'DELETE'].includes(publicMethod) && !path.split('/').includes('..')) {
    try {
      // A shared board's link preview is a JPEG, not JSON: pass its bytes and
      // its caching through, so the CDN keeps it for the next link unfurl.
      if (publicMethod === 'GET' && /^public\/boards\/[^/]+\/preview\.jpg$/.test(path)) {
        const image = await $fetch.raw(joinURL(backendBaseUrl(), 'v1', path), { query: getQuery(event), responseType: 'arrayBuffer' })
        setResponseHeaders(event, {
          'content-type': 'image/jpeg',
          'cache-control': image.headers.get('cache-control') || 'public, max-age=600'
        })
        return Buffer.from(image._data as ArrayBuffer)
      }
      // With a session the answer can be the visitor's own (their gifts on a wishlist).
      if (parseSessionCookie) setResponseHeader(event, 'cache-control', 'private, no-cache')
      return await $fetch(joinURL(backendBaseUrl(), 'v1', path), {
        method: publicMethod as 'GET' | 'POST' | 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(parseSessionCookie ? { Authorization: `Bearer ${parseSessionCookie}` } : {})
        },
        query: getQuery(event),
        body: publicMethod === 'GET' ? undefined : await readBody(event)
      })
    } catch (error: any) {
      throw createError({
        statusCode: error.status || error.statusCode || 500,
        statusMessage: error.data?.message || error.data?.statusMessage || error.message || 'Internal server error',
        data: error.data
      })
    }
  }

  if (!apiKeyCookie && !parseSessionCookie) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Not authenticated. Please login.'
    })
  }

  // Pick the right token: Parse session for boards, API key for everything else
  const usesParseSession = PARSE_SESSION_PATHS.some(p => path === p || path.startsWith(`${p}/`))
  const primaryToken = usesParseSession
    ? (parseSessionCookie || apiKeyCookie)
    : (apiKeyCookie || parseSessionCookie)
  const fallbackToken = usesParseSession
    ? apiKeyCookie
    : parseSessionCookie

  // Forward request to backend
  const config = useRuntimeConfig()
  const backendPath = joinURL(backendBaseUrl(), 'v1', path)

  const incoming = getHeaders(event)
  const passThrough: Record<string, string> = {}
  for (const name of FORWARDED_HEADERS) {
    const value = incoming[name]
    if (value) passThrough[name] = value
  }

  const method = getMethod(event)
  const query = getQuery(event)
  const body = method !== 'GET' && method !== 'HEAD' ? await readBody(event) : undefined

  // The body goes through as the bytes it came in, so an ETag from the backend
  // still describes it.
  const requestWith = async (token: string) => {
    const answer = await $fetch.raw(backendPath, {
      method,
      responseType: 'arrayBuffer',
      headers: {
        ...passThrough,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body,
      query
    })
    // One user's data: no CDN may keep it, and a browser only to ask with its
    // ETag whether it still holds. `Vary` keeps the next user to sign in from
    // asking with this one's copy. What an unlock opened is not kept at all.
    setResponseHeaders(event, {
      'cache-control': passThrough['x-board-unlock'] ? 'private, no-store' : 'private, no-cache',
      vary: 'x-parse-session-token'
    })
    for (const name of ['content-type', 'etag']) {
      const value = answer.headers.get(name)
      if (value) setResponseHeader(event, name, value)
    }
    setResponseStatus(event, answer.status)
    return answer._data ? Buffer.from(answer._data as ArrayBuffer) : null
  }

  try {
    return await requestWith(primaryToken as string)
  } catch (error: any) {
    // If the primary token failed with 401 and we have a fallback, retry with it
    if ((error.status === 401 || error.statusCode === 401) && fallbackToken && fallbackToken !== primaryToken) {
      try {
        return await requestWith(fallbackToken)
      } catch (retryError: any) {
        console.error(`Proxy error (fallback also failed) ${method} ${backendPath}:`, retryError.status || retryError.statusCode, retryError.message)
      }
    }

    console.error(`Proxy error ${method} ${backendPath}:`, error.status || error.statusCode, error.message)

    if (error.status === 401 || error.statusCode === 401) {
      deleteCookie(event, 'wb_api_key')
      throw createError({
        statusCode: 401,
        statusMessage: 'Session expired. Please login again.'
      })
    }

    // Forward the upstream body, not just the status. The backend answers a
    // spent quota or a plan gate with `{errorType: 'UsageError', quotaKind}`,
    // and the client decides which upgrade prompt to show from those fields —
    // dropping them here turns every one of them into a generic failure.
    const data = errorBody(error)
    throw createError({
      statusCode: error.status || error.statusCode || 500,
      statusMessage: data?.message
        || data?.statusMessage
        || (typeof data?.error === 'string' ? data.error : undefined)
        || error.message
        || 'Internal server error',
      data
    })
  }
})
