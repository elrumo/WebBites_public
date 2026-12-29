/**
 * Links that came from somebody else (a shared board, a feed) and end up in an `href` or `window.open`.
 * A page or an app follows whatever scheme is there, so the ones that carry content or script instead of
 * an address are left out. Addresses without a scheme are kept: old bookmarks have them.
 */

// Browsers skip control characters and spaces before the scheme, and tabs and line breaks inside it.
const IGNORED = /[\u0000-\u0020\u007f-\u009f]/g
const UNSAFE_SCHEME = /^(?:javascript|vbscript|data|blob|file|filesystem|view-source):/i
const PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|avif);/i

/** Whether following `url` could run or show something other than a web page. */
export function isUnsafeLink(url: unknown): boolean {
  return typeof url === 'string' && UNSAFE_SCHEME.test(url.replace(IGNORED, ''))
}

/** `url`, or null when it must not be followed (or is not a string). */
export function safeLink(url: unknown): string | null {
  return typeof url === 'string' && !isUnsafeLink(url) ? url : null
}

/** `url` when it is an http(s) address, else null. For places that only ever link to web pages. */
export function webLink(url: unknown): string | null {
  if (typeof url !== 'string') return null
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** A stored JSON value (a product or book card) with every unsafe link in it replaced by null. */
export function withSafeLinks<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return (isUnsafeLink(value) && !PICTURE.test(value) ? null : value) as T
  if (!value || typeof value !== 'object' || value instanceof Date || depth > 8) return value
  if (Array.isArray(value)) return value.map((entry) => withSafeLinks(entry, depth + 1)) as T
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, withSafeLinks(entry, depth + 1)])) as T
}
