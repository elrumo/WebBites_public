/**
 * Headers every answer of this server carries. A route's own `routeRules` in nuxt.config.ts are
 * applied afterwards, so a page can be stricter (`/oauth`, `/cli`).
 *
 * There is no script policy here: the pages rely on inline scripts Nuxt writes, and on Stripe,
 * Clarity and the support chat, which differ per install.
 */
const HEADERS = {
  // Another site may not show these pages inside its own.
  'content-security-policy': "frame-ancestors 'self'",
  'x-frame-options': 'SAMEORIGIN',
  // A file is what its content type says, never what it looks like.
  'x-content-type-options': 'nosniff',
  // Addresses in the app hold ids and codes; other sites learn the domain only.
  'referrer-policy': 'strict-origin-when-cross-origin',
}

const HSTS = `max-age=${180 * 24 * 60 * 60}`

/**
 * `appUrl` is the public address this install was set up with. Browsers apply HSTS to a whole host
 * name, every port of it, so it is only sent when the app has the name to itself: https and no port
 * of its own. `isHttps` is how this request came in.
 */
export function securityHeaders({ appUrl, isHttps }) {
  return isHttps && ownsItsHost(appUrl) ? { ...HEADERS, 'strict-transport-security': HSTS } : HEADERS
}

function ownsItsHost(appUrl) {
  try {
    const { protocol, port } = new URL(appUrl)
    return protocol === 'https:' && !port
  } catch {
    return false
  }
}
