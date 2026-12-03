/**
 * Browsers only define `crypto.randomUUID` in a secure context (HTTPS or localhost), and the Parse
 * SDK calls it on every sign-in and sign-up. A self-hosted install opened over plain HTTP (a LAN
 * address such as http://192.168.1.10:3000) failed with "crypto.randomUUID is not a function".
 * `getRandomValues` exists in every context, so build a v4 UUID from it. Runs before every other
 * plugin and route middleware, which may already talk to Parse.
 */
export default defineNuxtPlugin(() => {
  const c = globalThis.crypto
  if (!c || typeof c.randomUUID === 'function') return

  c.randomUUID = () => {
    const b = c.getRandomValues(new Uint8Array(16))
    b[6] = (b[6]! & 0x0f) | 0x40 // version 4
    b[8] = (b[8]! & 0x3f) | 0x80 // RFC 4122 variant
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`
  }
})
