import { joinURL } from 'ufo'

/**
 * Streams the note editor's AI answers from the backend's `POST /v1/ai/write`.
 *
 * The catch-all `/api/v1/[...path]` proxy reads a whole JSON reply before
 * answering, which would hold every word of an answer back until the last
 * one. This route passes the backend's NDJSON stream straight through, the
 * way `audio/streamAudio` does for audio. Credentials are picked as the
 * catch-all picks them: the API key cookie, falling back to the Parse session
 * when the key is refused.
 *
 * Errors raised before streaming starts (a spent allowance above all) keep
 * the backend's `data` — `errorType: 'UsageError'` drives the upgrade prompt.
 */
export default defineEventHandler(async (event) => {
  const apiKey = getCookie(event, 'wb_api_key')
  const session = getHeader(event, 'x-parse-session-token') || getCookie(event, 'parse.session')
  if (!apiKey && !session) {
    throw createError({ statusCode: 401, statusMessage: 'Not authenticated. Please login.' })
  }

  const body = await readBody(event)
  const target = joinURL(useRuntimeConfig().public.backendUrl as string, 'v1/ai/write')

  // The reader going away (Stop, closing the panel) cancels the upstream
  // request, and with it the model call behind it. This listens on the
  // *response*: Node closes the request as soon as its body has been read,
  // which would cut every answer off after its first words.
  const abort = new AbortController()
  const res = event.node.res
  res.on('close', () => {
    if (!res.writableFinished) abort.abort()
  })

  const call = (token: string) => fetch(target, {
    method: 'POST',
    redirect: 'manual',
    signal: abort.signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson, application/json',
      Authorization: `Bearer ${token}`,
      ...(getHeader(event, 'accept-language') ? { 'Accept-Language': getHeader(event, 'accept-language') as string } : {}),
    },
    body: JSON.stringify(body ?? {}),
  })

  let upstream = await call((apiKey || session) as string)
  if (upstream.status === 401 && apiKey && session && session !== apiKey) {
    upstream = await call(session)
  }

  if (!upstream.ok) {
    const data: any = await upstream.json().catch(() => null)
    throw createError({
      statusCode: upstream.status,
      statusMessage: data?.statusMessage || data?.message || upstream.statusText || 'AI request failed',
      data: data?.data,
    })
  }

  const type = upstream.headers.get('Content-Type') || ''
  if (!type.includes('ndjson')) {
    // A non-streaming reply (an older backend): hand the JSON on as-is.
    return await upstream.json()
  }

  setResponseHeaders(event, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
    'X-Content-Type-Options': 'nosniff',
  })
  return sendStream(event, upstream.body as any)
})
