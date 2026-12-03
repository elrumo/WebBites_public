/**
 * Whether a cookie this API sets should carry `Secure`.
 *
 * The address people use (SITE_URL, from PUBLIC_URL in a self-hosted install) decides, not
 * NODE_ENV: behind a reverse proxy that ends HTTPS the API itself only sees http, and on a plain-http
 * local-network install a Secure cookie would be dropped by the browser, so API-key sign-in would
 * silently stop working. `http://localhost` and `http://127.0.0.1` count as secure contexts, so they
 * keep the flag, as the web app does (apps/web/server/utils/cookies.ts).
 */
export function cookieSecure(siteUrl: string | undefined = process.env.SITE_URL || process.env.VITE_WEBSITE_URL): boolean {
  if (!siteUrl) return process.env.NODE_ENV === 'production' || process.env.DEV_HTTPS === 'true'
  return !/^http:\/\/(?!localhost(?::|\/|$)|127\.0\.0\.1(?::|\/|$)|\[::1\])/i.test(siteUrl)
}
