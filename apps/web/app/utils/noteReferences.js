/**
 * What a note refers to: other bookmarks, boards and tags.
 *
 * In a text note each one is an ordinary link —
 *
 *   <a href="https://webbites.io/app?bookmarkId=ID" data-note-id="ID" data-note-style="mention">Title</a>
 *   <a href="https://webbites.io/app?board=ID" data-board-id="ID">Name</a>
 *   <a href="https://webbites.io/app?tag=design" data-tag="design">#design</a>
 *
 * — and the href alone says what it is; the `data-*` attributes only spare the
 * web the parsing (`noteLinks.js` has the why). In `siteNotes`, which is plain
 * text, the same links are written as Markdown, and a tag as a bare `#design`.
 *
 * No DOM here: the graph reads every note of a library through this, and the
 * tests run it in Bun. The native apps read and write exactly the same formats.
 */
import { NOTE_LINK_ORIGIN, linkOrigin, noteLinkHref } from './noteLinks'

const ID_PATTERN = /^[A-Za-z0-9]{6,32}$/

export const boardLinkHref = (id) => `${linkOrigin()}/app?board=${encodeURIComponent(id)}`
export const tagLinkHref = (tag) => `${linkOrigin()}/app?tag=${encodeURIComponent(tag)}`

export const referenceHref = ({ kind, id }) =>
  kind === 'board' ? boardLinkHref(id) : kind === 'tag' ? tagLinkHref(id) : noteLinkHref(id)

/**
 * What `href` refers to, as `{ kind: 'note' | 'board' | 'tag', id }`, or null
 * for any other link. A tag's id is its name.
 */
export function referenceFromHref(href, currentOrigin = typeof window === 'undefined' ? undefined : window.location.origin) {
  // Most links in a note go elsewhere; don't build a URL to find that out.
  if (typeof href !== 'string' || !/[?&](?:amp;)?(bookmarkId|board|tag)=/.test(href)) return null
  let url
  try {
    url = new URL(href, currentOrigin || NOTE_LINK_ORIGIN)
  } catch {
    return null
  }
  const ours = url.hostname === 'webbites.io' || url.hostname === 'www.webbites.io'
    || (currentOrigin && url.origin === currentOrigin)
  if (!ours || url.pathname.replace(/\/$/, '') !== '/app') return null

  const note = url.searchParams.get('bookmarkId')
  if (note) return ID_PATTERN.test(note) ? { kind: 'note', id: note } : null
  const board = url.searchParams.get('board')
  if (board) return ID_PATTERN.test(board) ? { kind: 'board', id: board } : null
  const tag = cleanTag(url.searchParams.get('tag'))
  return tag ? { kind: 'tag', id: tag } : null
}

/** Two references to the same thing have the same key; tags do not differ by case. */
export const referenceKey = ({ kind, id }) => `${kind}:${kind === 'tag' ? id.toLowerCase() : id}`

export const cleanTag = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/^#+/, '').trim()

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export const decodeEntities = (text) => String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
  if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole
  const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10)
  return point > 0 && point <= 0x10FFFF ? String.fromCodePoint(point) : whole
})

const textOf = (html) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim()

function unique(references) {
  const seen = new Set()
  return references.filter((reference) => {
    const key = referenceKey(reference)
    return !seen.has(key) && seen.add(key)
  })
}

/** Every reference in a text note's HTML, in order: `{ kind, id, label }`. */
export function referencesInHtml(html, currentOrigin) {
  if (!html || !html.includes('<a')) return []
  const found = []
  for (const [, attributes, inner] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attributes.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    const reference = referenceFromHref(decodeEntities(href?.[1] ?? href?.[2] ?? ''), currentOrigin)
    if (reference) found.push({ ...reference, label: textOf(inner).replace(reference.kind === 'tag' ? /^#/ : /^$/, '') })
  }
  return unique(found)
}

// `#` opens a tag at the start of a word only, and a tag is more than a number:
// "issue #12" and "example.com/#top" are not tags.
const TEXT_TOKENS = /\[((?:\\.|[^\]\\\n])*)\]\(([^()\s]+)\)|(^|[\s(])#([\p{L}\p{N}_][\p{L}\p{N}\p{M}_/-]*)/gmu

/** Whether a tag can be typed after a `#` as it is; one with a space, say, cannot. */
export const isBareTag = (tag) => /^[\p{L}\p{N}_](?:[\p{L}\p{N}\p{M}_/-]*[\p{L}\p{N}\p{M}_])?$/u.test(tag) && /[^\p{N}]/u.test(tag)

/** `text` cut into plain stretches and references: `[{ text }, { text, reference }]`. */
export function splitTextReferences(text, currentOrigin) {
  const parts = []
  let at = 0
  const plain = (until) => { if (until > at) parts.push({ text: text.slice(at, until) }) }
  for (const match of String(text || '').matchAll(TEXT_TOKENS)) {
    const [whole, title, href, before, word] = match
    if (href) {
      const reference = referenceFromHref(href, currentOrigin)
      if (!reference) continue
      const label = title.replace(/\\(.)/g, '$1')
      plain(match.index)
      parts.push({ text: label, reference: { ...reference, label: reference.kind === 'tag' ? cleanTag(label) || reference.id : label } })
      at = match.index + whole.length
    } else {
      const tag = word.replace(/[-/]+$/, '')
      if (!/[^\p{N}]/u.test(tag)) continue
      const start = match.index + before.length
      plain(start)
      parts.push({ text: `#${tag}`, reference: { kind: 'tag', id: tag, label: tag } })
      at = start + 1 + tag.length
    }
  }
  plain(String(text || '').length)
  return parts
}

export const referencesInText = (text, currentOrigin) =>
  unique(splitTextReferences(text, currentOrigin).filter((part) => part.reference).map((part) => part.reference))

/** How a reference is written in `siteNotes`. `bare: false` for a tag a plain `#word` cannot say. */
export function referenceToText({ kind, id, label }, { bare = true } = {}) {
  if (kind === 'tag' && bare && isBareTag(id)) return `#${id}`
  const title = kind === 'tag' ? `#${id}` : label || id
  // `(` and `)` would end the link early; everything else encodeURIComponent already escapes.
  const href = referenceHref({ kind, id }).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))
  return `[${title.replace(/[[\]\\]/g, '\\$&').replace(/\s+/g, ' ')}](${href})`
}

const BLOCK_TAG = /^<\/?(p|div|li|ul|ol|h[1-6]|blockquote|pre|br|hr|table|tr|td|th)\b/i

/**
 * `html` with the #tags typed into it as plain words made links, as the editor
 * makes them: for a note that comes from a field without that editor.
 */
export function linkTags(html) {
  let inside = 0 // links and code, where a # is only a #
  let previous = '' // the character before, across inline markup
  return String(html || '').split(/(<[^>]*>)/).map((part) => {
    if (part.startsWith('<')) {
      if (/^<(a|code|pre)\b/i.test(part)) inside++
      else if (/^<\/(a|code|pre)\b/i.test(part)) inside--
      if (BLOCK_TAG.test(part)) previous = ''
      return part
    }
    if (!part) return part
    const before = previous
    previous = part.at(-1)
    if (inside > 0) return part
    return part.replace(/(^|[\s(]|&nbsp;)#([\p{L}\p{N}_][\p{L}\p{N}\p{M}_/-]*)/gu, (whole, lead, word, at) => {
      const tag = word.replace(/[-/]+$/, '')
      if (!isBareTag(tag) || (at === 0 && !lead && before && !/[\s(]/.test(before))) return whole
      return `${lead}<a href="${tagLinkHref(tag)}" data-tag="${tag}">#${tag}</a>${word.slice(tag.length)}`
    })
  }).join('')
}

const tagLabel = (tag) => cleanTag(tag?.label ?? tag)

/** What a bookmark's note and its notes field refer to, in order. */
export const writtenReferences = ({ textNote, siteNotes } = {}, currentOrigin) =>
  unique([...referencesInHtml(textNote, currentOrigin), ...referencesInText(siteNotes, currentOrigin)])

// One bookmark is asked for its references many times (backlinks, the graph)
// and its row object is replaced, never edited, when it changes.
const known = new WeakMap()

/**
 * Everything a bookmark refers to: links and tags in its note and in its notes
 * field, then the tags on it.
 */
export function referencesOf(bookmark, currentOrigin) {
  if (!bookmark) return []
  const kept = known.get(bookmark)
  if (kept && kept.textNote === bookmark.textNote && kept.siteNotes === bookmark.siteNotes && kept.tags === bookmark.tags) return kept.references
  const { textNote, siteNotes, tags } = bookmark
  const references = unique([
    ...writtenReferences(bookmark, currentOrigin),
    ...(Array.isArray(tags) ? tags : []).map(tagLabel).filter(Boolean).map((tag) => ({ kind: 'tag', id: tag, label: tag })),
  ]).filter(({ kind, id }) => kind !== 'note' || id !== bookmark.objectId)
  known.set(bookmark, { textNote, siteNotes, tags, references })
  return references
}

/** The bookmarks that link to `target` (`{ kind, id }`). */
export function backlinksTo(target, bookmarks, currentOrigin) {
  const key = referenceKey(target)
  return bookmarks.filter((bookmark) => !bookmark.isDeleted
    && referencesOf(bookmark, currentOrigin).some((reference) => referenceKey(reference) === key))
}

const tagsIn = (content, isHtml, origin) => (isHtml ? referencesInHtml(content, origin) : referencesInText(content, origin))
  .filter(({ kind }) => kind === 'tag').map(({ id }) => id)

/**
 * A bookmark's tags after its content went from `before` to `after`: tags typed
 * into it are added and tags taken out of it are removed. Every other tag stays,
 * and so does one the bookmark had anyway. Returns `tags` itself when nothing changes.
 *
 * `elsewhere` is the bookmark's other text (its notes field, say): a tag still
 * written there is not removed.
 */
export function tagsAfterEdit(tags, before, after, { isHtml = true, elsewhere = [], origin } = {}) {
  const list = (Array.isArray(tags) ? tags : []).map(tagLabel).filter(Boolean)
  const lower = (values) => new Set(values.map((value) => value.toLowerCase()))
  const had = tagsIn(before, isHtml, origin)
  const has = tagsIn(after, isHtml, origin)
  const [hadSet, hasSet, listed, kept] = [lower(had), lower(has), lower(list), lower(elsewhere)]

  const removed = lower(had.filter((tag) => !hasSet.has(tag.toLowerCase()) && !kept.has(tag.toLowerCase())))
  const added = has.filter((tag) => !hadSet.has(tag.toLowerCase()) && !listed.has(tag.toLowerCase()))
  if (!added.length && !list.some((tag) => removed.has(tag.toLowerCase()))) return tags
  return [...list.filter((tag) => !removed.has(tag.toLowerCase())), ...added]
}
