/** Small formatters the digest designs share. */

export const digestHost = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

export const digestDate = (iso: string | null | undefined, locale: string, options: Intl.DateTimeFormatOptions = { dateStyle: 'full' }): string => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, options)
}

/** `3 h ago`, in the reader's language, from an ISO time. */
export const digestAgo = (iso: string | null | undefined, locale: string): string => {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  if (Number.isNaN(diff)) return ''
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' })
  const minutes = Math.round(diff / 60000)
  if (minutes < 60) return rtf.format(-Math.max(1, minutes), 'minute')
  const hours = Math.round(minutes / 60)
  if (hours < 48) return rtf.format(-hours, 'hour')
  return rtf.format(-Math.round(hours / 24), 'day')
}

/** The sections' items flattened in reading order, each with its section. */
export const digestFlatItems = (payload: { sections: Array<{ heading: string; items: any[] }> }) =>
  payload.sections.flatMap((s, si) => s.items.map((item, ii) => ({ item, section: s, sectionIndex: si, itemIndex: ii })))

/** A stable hue from a string, for gradient covers when an article has no image. */
export const digestHue = (seed: string): number => {
  let h = 0
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360
  return h
}
