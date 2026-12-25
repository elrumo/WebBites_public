/**
 * Linked notes: how a link to another bookmark is written and read back.
 *
 * A linked note is stored as an ordinary link —
 *
 *   <a href="https://webbites.io/app?bookmarkId=ID" data-note-id="ID" data-note-style="mention">Title</a>
 *
 * — wrapped in its own `<p>` when it is shown as a card. That is deliberate:
 * the native apps' note parser keeps `<a href>` and drops any element it does
 * not know, so a link round-trips through an iPhone edit where a custom block
 * would be lost. If the `data-*` attributes don't survive, the web still
 * recognises the href and the link still opens the note — it just shows as a
 * plain link until someone picks a style again.
 *
 * The href is a real URL on purpose: opened from anywhere else (a browser,
 * the native apps, an email), it lands on the web app with that note open.
 */

export const NOTE_LINK_ORIGIN = 'https://webbites.io'

/** How a linked note can look, in the order the style picker shows them. */
export const NOTE_LINK_STYLES = ['link', 'mention', 'card', 'preview']

/** Styles that take a line of their own. */
export const BLOCK_NOTE_LINK_STYLES = ['card', 'preview']

export const DEFAULT_NOTE_LINK_STYLE = 'mention'

const ID_PATTERN = /^[A-Za-z0-9]{6,32}$/

export function isNoteLinkStyle(value) {
  return NOTE_LINK_STYLES.includes(value)
}

/**
 * Where a new link points: webbites.io when the page is on webbites.io (or on no page at all),
 * otherwise the page's own origin, so a link made on a self-hosted copy opens that copy.
 */
export function linkOrigin() {
  if (typeof window === 'undefined') return NOTE_LINK_ORIGIN
  const { hostname, origin } = window.location
  return hostname === 'webbites.io' || hostname === 'www.webbites.io' ? NOTE_LINK_ORIGIN : origin
}

export function noteLinkHref(id) {
  return `${linkOrigin()}/app?bookmarkId=${encodeURIComponent(id)}`
}

/**
 * The bookmark id a link points at, or null when it isn't a linked note.
 * Accepts WebBites' own origin, and — for links made in development or on a
 * self-hosted copy — the page's own origin.
 */
export function noteIdFromHref(href, currentOrigin) {
  if (!href || typeof href !== 'string') return null
  let url
  try {
    url = new URL(href, currentOrigin || NOTE_LINK_ORIGIN)
  } catch {
    return null
  }
  const ours = url.hostname === 'webbites.io' || url.hostname === 'www.webbites.io'
    || (currentOrigin && url.origin === currentOrigin)
  if (!ours) return null
  const id = url.searchParams.get('bookmarkId')
  return id && ID_PATTERN.test(id) ? id : null
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/h[1-6]|\/li|\/blockquote|\/pre)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** A bookmark's display title. Notes are titled by their first line. */
export function bookmarkTitle(bookmark) {
  if (!bookmark) return ''
  const title = String(bookmark.siteTitle || bookmark.title || '').trim()
  if (title) return title
  if (bookmark.textNote) {
    const firstLine = stripHtml(bookmark.textNote).split('\n').map((line) => line.trim()).find(Boolean)
    if (firstLine) return firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine
  }
  return hostOf(bookmark.url) || ''
}

/** A few lines of what a bookmark says, for the preview card. */
export function bookmarkExcerpt(bookmark, max = 220) {
  if (!bookmark) return ''
  let text = ''
  if (bookmark.textNote) {
    const lines = stripHtml(bookmark.textNote).split('\n').map((line) => line.trim()).filter(Boolean)
    // The first line is the title already.
    text = (bookmark.siteTitle ? lines : lines.slice(1)).join(' ')
  } else {
    text = String(bookmark.siteDescription || bookmark.description || '')
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** An icon for a bookmark's kind, for cards and the picker. */
export function bookmarkIcon(type) {
  switch (type) {
    case 'textNote': return 'i-lucide-file-text'
    case 'drawing': return 'i-lucide-pen-tool'
    case 'image': return 'i-lucide-image'
    case 'pdf': return 'i-lucide-file'
    case 'recipe': return 'i-lucide-chef-hat'
    case 'movie': return 'i-lucide-clapperboard'
    case 'game': return 'i-lucide-gamepad-2'
    case 'music':
    case 'spotify':
    case 'audio': return 'i-lucide-music'
    case 'youtube': return 'i-lucide-youtube'
    default: return 'i-lucide-globe'
  }
}

/** The second line under a title: a site's host, or nothing for notes. */
export function bookmarkSubtitle(bookmark) {
  if (!bookmark) return ''
  if (bookmark.type === 'textNote' || bookmark.type === 'drawing') return ''
  return hostOf(bookmark.url)
}
