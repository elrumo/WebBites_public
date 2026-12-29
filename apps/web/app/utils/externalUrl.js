/**
 * Links to other people's pages.
 *
 * A bookmark's address, a feed item's link and a shared board's cards are all data: any of them
 * can hold something that is not a web address. Only http and https are ever opened or linked.
 */

/** The address in its normal form when it is an http(s) one, otherwise null. */
export function httpUrl(raw) {
  try {
    const url = new URL(String(raw ?? '').trim())
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch {
    return null
  }
}

/** Opens `raw` in a new tab that cannot reach back into this one. False when it is not a web address. */
export function openExternal(raw) {
  const url = httpUrl(raw)
  if (!url) return false
  window.open(url, '_blank', 'noopener')
  return true
}
