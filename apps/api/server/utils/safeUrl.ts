/**
 * Guard for fetching a URL the user chose.
 *
 * `isLocalUrl` used to be the whole defence, and it only pattern-matched the
 * hostname *text* against localhost/10/172.16/192.168/.local. That left every
 * other way of naming an internal host open:
 *
 *   - 100.64.0.0/10, the CGNAT range (VPN overlays such as Tailscale use it)
 *   - 169.254.169.254 and the rest of link-local (cloud metadata)
 *   - 127.0.0.2 and the rest of 127/8, and 0.0.0.0
 *   - IPv4-mapped IPv6 (::ffff:127.0.0.1)
 *   - a public DNS name whose A record points at a private address
 *   - single-label Docker service names
 *   - any redirect, since the hop target was never re-checked
 *
 * So the check here is on the *resolved addresses*, not on the name, and
 * `safeFetch` re-runs it for every redirect hop and then connects to the very
 * address it checked: a name can give another answer the next time it is asked.
 *
 * Kept the same in apps/api/server/utils and apps/web/server/utils.
 */

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/** Private, loopback, link-local, CGNAT, multicast and reserved IPv4. */
function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true

  const [a, b, c] = parts
  if (a === 0) return true                              // 0.0.0.0/8 "this network"
  if (a === 10) return true                             // RFC1918
  if (a === 127) return true                            // loopback, all of /8
  if (a === 100 && b >= 64 && b <= 127) return true     // 100.64/10 CGNAT
  if (a === 169 && b === 254) return true               // link-local, incl. metadata
  if (a === 172 && b >= 16 && b <= 31) return true      // RFC1918
  // Only these two /24s of 192.0/16 are reserved. The rest is public: 192.0.64/18
  // is Automattic's (WordPress.com and VIP, e.g. pewresearch.org → 192.0.66.2).
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true // 192.0.0/24, TEST-NET-1
  if (a === 192 && b === 168) return true               // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return true  // benchmarking
  if (a >= 224) return true                             // multicast, reserved, broadcast
  return false
}

/** The eight 16-bit groups of an IPv6 address, however it is written. */
function ipv6Groups(ip: string): number[] {
  const text = ip.toLowerCase().split('%')[0] // drop any zone id
    // A tail in IPv4 notation is the last two groups.
    .replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, ...parts) => {
      const [a, b, c, d] = parts.slice(0, 4).map(Number)
      return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
    })
  const [head, tail] = text.split('::').map(side => (side ? side.split(':') : []).map(group => parseInt(group, 16)))
  return tail ? [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail] : head
}

function isBlockedIpv6(ip: string): boolean {
  const g = ipv6Groups(ip)
  const ipv4At = (i: number) => [g[i] >> 8, g[i] & 255, g[i + 1] >> 8, g[i + 1] & 255].join('.')
  const isZero = (from: number, to: number) => g.slice(from, to).every(group => group === 0)

  // Addresses that carry an IPv4 one are as public as the one they carry.
  if (isZero(0, 5) && g[5] === 0xffff) return isBlockedIpv4(ipv4At(6))                  // ::ffff:0:0/96 mapped
  if (isZero(0, 4) && g[4] === 0xffff && g[5] === 0) return isBlockedIpv4(ipv4At(6))    // ::ffff:0:0:0/96 translated
  if (g[0] === 0x64 && g[1] === 0xff9b && isZero(2, 6)) return isBlockedIpv4(ipv4At(6)) // 64:ff9b::/96 NAT64
  if (g[0] === 0x2002) return isBlockedIpv4(ipv4At(1))                                  // 2002::/16 6to4

  if (isZero(0, 6)) return true                         // ::, ::1 and the old ::a.b.c.d form
  if (g[0] === 0x64 && g[1] === 0xff9b) return true     // 64:ff9b:1::/48, NAT64 inside a network
  if (g[0] === 0x100 && isZero(1, 4)) return true       // 100::/64 discard
  if (g[0] === 0x2001 && g[1] === 0) return true        // 2001::/32 Teredo
  if (g[0] === 0x2001 && g[1] === 0xdb8) return true    // documentation
  if ((g[0] & 0xfe00) === 0xfc00) return true           // fc00::/7 unique-local
  if ((g[0] & 0xff80) === 0xfe80) return true           // fe80::/10 link-local, fec0::/10 site-local
  if (g[0] >= 0xff00) return true                       // multicast
  return false
}

export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip)
  if (family === 4) return isBlockedIpv4(ip)
  if (family === 6) return isBlockedIpv6(ip)
  return true // not an address we understand: refuse
}

/**
 * `{ ok: true }` when `url` is an http(s) URL whose every resolved address is
 * routable on the public internet, `{ error }` otherwise. `addresses` are the
 * ones that were checked.
 */
export async function assertPublicUrl(url: string): Promise<{ ok: true; addresses: string[] } | { error: string }> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { error: 'Invalid URL' }
  }

  const protocol = parsed.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { error: 'Unsupported protocol' }
  }

  // Strip the brackets IPv6 literals carry in a URL.
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!hostname) return { error: 'Missing hostname' }

  // An address literal needs no lookup.
  if (isIP(hostname)) {
    return isBlockedAddress(hostname) ? { error: 'Blocked address' } : { ok: true, addresses: [hostname] }
  }

  // A name with no dot is a container/service name on our own network, never a
  // site a user meant to save.
  if (!hostname.includes('.') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { error: 'Blocked host' }
  }

  let addresses: { address: string }[]
  try {
    addresses = await Promise.race([
      lookup(hostname, { all: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS lookup timeout')), 3000)),
    ])
  } catch (e: any) {
    if (e?.code === 'ENOTFOUND') return { error: 'DNS_PROBE_FINISHED_NXDOMAIN' }
    return { error: e?.message || 'DNS lookup failed' }
  }

  if (!addresses.length) return { error: 'DNS lookup failed' }
  // Every answer has to be public: one private A record is enough to reach in.
  for (const { address } of addresses) {
    if (isBlockedAddress(address)) return { error: 'Blocked address' }
  }

  return { ok: true, addresses: addresses.map(({ address }) => address) }
}

/** With a proxy, the proxy makes the connection: there is no address of ours to choose. */
const usesProxy = () =>
  ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'].some(name => process.env[name])

const COULD_NOT_CONNECT = new Set(['ConnectionRefused', 'FailedToOpenSocket', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH'])

/**
 * fetch() that connects to `addresses` instead of asking DNS again. The site still sees its own name
 * (`Host`, and the name its certificate is checked against).
 *
 * Bun only, which is what the servers run on: Node's fetch has no way to name the certificate's host, so
 * there (tests, scripts) this is a plain fetch.
 */
export async function fetchAt(url: string, addresses: string[], options: any = {}): Promise<Response> {
  if (!process.versions.bun || usesProxy()) return fetch(url, options)

  const target = new URL(url)
  const hostname = target.hostname.replace(/^\[|\]$/g, '')
  if (isIP(hostname)) return fetch(url, options)

  const headers = new Headers(options.headers)
  headers.set('host', target.host)
  const init = { ...options, headers, ...(target.protocol === 'https:' ? { tls: { ...options.tls, serverName: hostname } } : {}) }

  // IPv4 first: many containers resolve IPv6 addresses they cannot reach.
  const candidates = [...addresses].sort((a, b) => isIP(a) - isIP(b)).slice(0, 4)
  for (const [i, address] of candidates.entries()) {
    const pinned = new URL(url)
    pinned.hostname = isIP(address) === 6 ? `[${address}]` : address
    try {
      const response = await fetch(pinned.toString(), init)
      // Callers read the page's own address off the response.
      Object.defineProperty(response, 'url', { value: url })
      return response
    } catch (error: any) {
      if (i === candidates.length - 1 || !COULD_NOT_CONNECT.has(error?.code)) throw error
    }
  }
  throw new Error(`No address to connect to for ${hostname}`)
}

/**
 * fetch() for a user-supplied URL: the target is checked before the request,
 * redirects are followed by hand, and each hop is checked the same way.
 *
 * Throws on a blocked target so callers can't accidentally ignore it.
 */
export async function safeFetch(
  url: string,
  options: any = {},
  maxRedirects = 5
): Promise<Response> {
  let current = url

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await assertPublicUrl(current)
    if ('error' in check) throw new Error(`Refusing to fetch ${current}: ${check.error}`)

    const response: Response = await fetchAt(current, check.addresses, { ...options, redirect: 'manual' })

    if (response.status < 300 || response.status > 399) return response

    const location = response.headers.get('location')
    if (!location) return response

    current = new URL(location, current).toString()

    // A cross-origin hop must not carry credentials meant for the first host.
    if (options.headers) {
      const headers = new Headers(options.headers as any)
      headers.delete('authorization')
      headers.delete('cookie')
      options = { ...options, headers }
    }
  }

  throw new Error(`Refusing to fetch ${url}: too many redirects`)
}

/**
 * The body of `response`, read at most `maxBytes` far.
 *
 * `await response.text()` / `.arrayBuffer()` on a URL a user chose reads
 * whatever the other end sends: a bookmark of a video, an archive or an
 * endless stream was buffered until the process ran out of memory, taking
 * every request and job on that replica with it. With `truncate` the first
 * `maxBytes` are returned (fine for HTML, whose metadata is at the top);
 * without it an over-size body returns null. A declared Content-Length over
 * the cap is refused before anything is read.
 */
export async function readCappedBody(
  response: Response,
  maxBytes: number,
  { truncate = false }: { truncate?: boolean } = {}
): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length') || 0)
  if (!truncate && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }

  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length <= maxBytes) return buffer
    return truncate ? buffer.subarray(0, maxBytes) : null
  }

  const reader = (response.body as ReadableStream<Uint8Array>).getReader()
  const chunks: Buffer[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    if (total + value.byteLength > maxBytes) {
      await reader.cancel().catch(() => {})
      if (!truncate) return null
      chunks.push(Buffer.from(value.subarray(0, maxBytes - total)))
      total = maxBytes
      break
    }
    chunks.push(Buffer.from(value))
    total += value.byteLength
  }
  return Buffer.concat(chunks, total)
}
