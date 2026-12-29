import DOMPurify from 'dompurify'
import { isEmbedUrl, keepKnownClasses, sanitizeMarkup } from './htmlPolicy.js'

/**
 * HTML written by someone else, made fit for `v-html`. Nothing from a saved page, a feed, a tweet,
 * a note or another service reaches `v-html` without going through one of these, and it is the
 * last thing done to the string: editing the result afterwards can undo it.
 *
 * DOMPurify needs a DOM. On the server `sanitizeMarkup` (htmlPolicy.js) keeps to the same rules.
 */

/** Feedback posts and comments. */
export function safeHtml(html: unknown): string {
  const value = String(html ?? '')
  // Text only on the server; the client fills in the markup. A tag that never closes is not
  // removed by the first step, so what is left is escaped.
  if (!import.meta.client) {
    return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  return DOMPurify.sanitize(value, { ADD_ATTR: ['target'] })
}

/** An article, a saved page or a feed item in a reader: links open in a new tab, players keep playing. */
export function articleHtml(html: unknown): string {
  return import.meta.client ? purify(html, false) : sanitizeMarkup(html)
}

/** A note on its card, where the card is what you click: links keep their text only. */
export function notePreviewHtml(html: unknown): string {
  return import.meta.client ? purify(html, true) : sanitizeMarkup(html, { inertLinks: true })
}

/** The markup kept for an X/Twitter post, without its machine-readable times. */
export function tweetHtml(html: unknown): string {
  const value = String(html ?? '').replace(/T\d+:\d+:\d+\.\d+Z"/g, '"').replace('twitter-tweet', 'tweet')
  return articleHtml(value)
}

// Its own DOMPurify, so the rules below do not reach `safeHtml` or anyone else's use of it.
let purifier: ReturnType<typeof DOMPurify> | null = null
let inertLinks = false

function purify(html: unknown, inert: boolean): string {
  purifier ??= withRules(DOMPurify(window))
  inertLinks = inert
  return purifier.sanitize(String(html ?? ''), {
    ADD_TAGS: ['iframe'],
    ADD_ATTR: ['allow', 'allowfullscreen', 'frameborder', 'scrolling', 'target'],
    // No fields to type into and nothing that restyles the page around it. Checkboxes stay: task lists.
    FORBID_TAGS: ['button', 'dialog', 'form', 'option', 'select', 'style', 'textarea'],
    FORBID_ATTR: ['style'],
  })
}

function withRules(instance: ReturnType<typeof DOMPurify>) {
  instance.addHook('uponSanitizeElement', (node, { tagName }) => {
    const element = node as Element
    if (tagName === 'iframe' && !isEmbedUrl(element.getAttribute('src'))) element.remove()
    if (tagName === 'input' && element.getAttribute('type')?.toLowerCase() !== 'checkbox') element.remove()
  })

  instance.addHook('afterSanitizeAttributes', (element) => {
    const classes = element.getAttribute?.('class')
    if (classes) {
      const known = keepKnownClasses(classes)
      if (known) element.setAttribute('class', known)
      else element.removeAttribute('class')
    }

    if (element.tagName !== 'A') return
    const href = element.getAttribute('href')
    if (inertLinks) {
      element.removeAttribute('href')
      element.setAttribute('class', 'disabled-link')
    } else if (href && !href.startsWith('#')) {
      element.setAttribute('target', '_blank')
      element.setAttribute('rel', 'noopener noreferrer')
    }
  })
  return instance
}
