import { defineMiddleware } from 'nitro'

/**
 * Lets a request body be read more than once, as it could in Nitro 2.
 *
 * h3 v1 kept the raw body on the event, so a middleware (stripe-webhook.ts
 * verifies the raw payload), a helper and the handler could each call
 * `readBody` / `readRawBody`. h3 v2 reads the web `Request` directly, and the
 * second read throws "Body already used".
 *
 * The first read buffers the body; every body method then answers from that
 * buffer. Nothing is read until someone asks, so a handler that streams
 * `event.req.body` itself is untouched.
 */
const BODY_METHODS = ['arrayBuffer', 'bytes', 'text', 'json', 'blob', 'formData'] as const

export default defineMiddleware((event) => {
  const req = event.req as Request & Record<string, any>
  if (req.method === 'GET' || req.method === 'HEAD' || !req.body) return

  const readOnce = req.arrayBuffer.bind(req)
  let buffered: Promise<ArrayBuffer> | undefined
  const load = () => (buffered ??= readOnce())
  // Read now: Bun can stop reporting a generated content type once the body is consumed.
  const type = req.headers.get('content-type') || ''
  const contentType = () => type

  const cached: Record<(typeof BODY_METHODS)[number], () => Promise<any>> = {
    arrayBuffer: () => load().then((b) => b.slice(0)),
    bytes: () => load().then((b) => new Uint8Array(b.slice(0))),
    text: () => load().then((b) => new TextDecoder().decode(b)),
    json: () => load().then((b) => JSON.parse(new TextDecoder().decode(b))),
    // A copy each time: handing the buffer itself to a Response detaches it.
    blob: () => load().then((b) => new Blob([b.slice(0)], { type: contentType() })),
    formData: () => load().then((b) => new Response(b.slice(0), { headers: { 'content-type': contentType() } }).formData()),
  }
  for (const name of BODY_METHODS) {
    Object.defineProperty(req, name, { value: cached[name], configurable: true, writable: true })
  }
})
