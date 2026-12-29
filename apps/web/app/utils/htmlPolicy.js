/**
 * What HTML from outside (a saved page, a feed, a tweet, a note) may contain when a page shows it.
 *
 * `safeHtml.ts` applies this in the browser through DOMPurify. The server has no DOM, so
 * `sanitizeMarkup` below does it there: nothing is copied over as it was. It writes out only the
 * tags and attributes named here, quoted and closed, and escapes everything else.
 */
import { httpUrl } from './externalUrl.js'

/** Players a saved page or an article may embed, by host. Any other `<iframe>` is dropped. */
const EMBED_HOSTS = new Set([
  'www.youtube.com', 'youtube.com', 'www.youtube-nocookie.com',
  'player.vimeo.com',
  'www.dailymotion.com', 'geo.dailymotion.com',
  'open.spotify.com',
  'embed.music.apple.com', 'embed.podcasts.apple.com',
  'w.soundcloud.com',
  'bandcamp.com',
  'player.twitch.tv', 'clips.twitch.tv',
  'www.tiktok.com',
  'archive.org',
  'v.qq.com',
])

export function isEmbedUrl(src) {
  const value = String(src ?? '').trim()
  const url = httpUrl(value.startsWith('//') ? `https:${value}` : value)
  if (!url) return false
  const { protocol, host } = new URL(url)
  return protocol === 'https:' && EMBED_HOSTS.has(host)
}

// This app's own utility classes can lay an element over the whole page, so of the classes in
// outside HTML only the ones that mean something in a tweet, a note or a code sample are kept.
const KNOWN_CLASS = /^(?:tweet[\w-]*|language-[\w+#.-]+|hljs[\w-]*|tiptap-image|big|medium|small)$/

export function keepKnownClasses(value) {
  return String(value ?? '').split(/\s+/).filter(name => KNOWN_CLASS.test(name)).join(' ')
}

// ─── Without a DOM ───────────────────────────────────────────────────────────

const words = text => new Set(text.split(' '))
// What DOMPurify also lets through in the browser: a card drawn on the server is not drawn again there.
const TAGS = words(
  'a abbr address article aside audio b bdi bdo blockquote br caption center cite code col colgroup dd del '
  + 'details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label li '
  + 'mark ol p picture pre q s samp section small source span strike strong sub summary sup table tbody td '
  + 'tfoot th thead time tr track tt u ul var video wbr'
)
const VOID_TAGS = words('br col hr img input source track wbr')
// No `id`: this HTML is part of the page Nuxt starts from, which finds its own data by id.
const ATTRIBUTES = words(
  'align alt checked cite colspan controls datetime dir disabled height href lang loading loop muted open '
  + 'playsinline poster preload reversed role rowspan scope sizes src srcset start tabindex title type value width '
  // The editor's own, which the note styles go by.
  + 'data-type data-checked data-color data-size data-tag data-board-id data-note-id data-note-style data-note-card'
)
const URL_ATTRIBUTES = words('cite href poster src')
/** These go with everything inside them. Any other tag not in TAGS goes and its text stays. */
const DROPPED_WHOLE = /<(iframe|math|noscript|object|script|select|style|svg|template|textarea|title)\b[\s\S]*?(?:<\/\1\s*>|$)/gi
// Tested on the value as written, entities and all: it has to start with one of these literally.
const SAFE_URL = /^(?:https?:\/\/|mailto:|tel:|\/(?!\/)|#|\?)/i
const SAFE_IMAGE_DATA = /^data:image\/(?:avif|gif|jpe?g|png|webp);base64,[a-z0-9+/=\s]*$/i

const ATTRIBUTE = /([a-z][a-z0-9-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gi

const escapeText = value => value.replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttribute = value => escapeText(value).replace(/"/g, '&quot;')

/** Where the tag opened at `start` ends (its `>`), or -1. A `>` inside quotes does not count. */
function tagEnd(html, start) {
  let quote = ''
  for (let i = start; i < html.length; i++) {
    const char = html[i]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return i
    }
  }
  return -1
}

function readAttributes(tag, source, inertLinks) {
  const kept = new Map()
  for (const [, rawName, double, single, bare] of source.matchAll(ATTRIBUTE)) {
    const name = rawName.toLowerCase()
    const value = (double ?? single ?? bare ?? '')
    if (kept.has(name)) continue
    if (name === 'class') {
      const known = keepKnownClasses(value)
      if (known) kept.set(name, known)
      continue
    }
    if (!ATTRIBUTES.has(name) && !name.startsWith('aria-')) continue
    if (URL_ATTRIBUTES.has(name)) {
      const url = value.trim()
      if (!SAFE_URL.test(url) && !(tag === 'img' && name === 'src' && SAFE_IMAGE_DATA.test(url))) continue
    }
    kept.set(name, value)
  }
  if (tag === 'a') {
    if (inertLinks) {
      kept.delete('href')
      kept.set('class', 'disabled-link')
    } else if (kept.has('href') && !kept.get('href').trim().startsWith('#')) {
      kept.set('target', '_blank')
      kept.set('rel', 'noopener noreferrer')
    }
  }
  return kept
}

/** The server's sanitiser. `inertLinks`: links keep their text and lose their address. */
export function sanitizeMarkup(html, { inertLinks = false } = {}) {
  const source = String(html ?? '').replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(DROPPED_WHOLE, '')
  const open = []
  let out = ''
  let position = 0

  while (position < source.length) {
    const start = source.indexOf('<', position)
    const name = start < 0 ? null : /^<(\/?)([a-z][a-z0-9-]*)/i.exec(source.slice(start, start + 40))
    const end = name ? tagEnd(source, start) : -1
    // No further tag: what is left is text. A `<` that opens none is text too.
    if (start < 0 || (name && end < 0)) {
      out += escapeText(source.slice(position))
      break
    }
    if (!name) {
      out += escapeText(source.slice(position, start + 1))
      position = start + 1
      continue
    }

    out += escapeText(source.slice(position, start))
    position = end + 1
    const tag = name[2].toLowerCase()
    if (!TAGS.has(tag)) continue

    if (name[1]) {
      // Closes what it opened, and whatever was left open inside it. A stray one closes nothing.
      const depth = open.lastIndexOf(tag)
      if (depth >= 0) out += open.splice(depth).reverse().map(name => `</${name}>`).join('')
      continue
    }

    const kept = readAttributes(tag, source.slice(start + name[0].length, end), inertLinks)
    if (tag === 'input' && kept.get('type')?.toLowerCase() !== 'checkbox') continue
    out += `<${tag}${[...kept].map(([key, value]) => ` ${key}="${escapeAttribute(value)}"`).join('')}>`
    if (!VOID_TAGS.has(tag)) open.push(tag)
  }

  return out + open.reverse().map(name => `</${name}>`).join('')
}
