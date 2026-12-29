import { micromark } from 'micromark'

/**
 * Markdown to HTML for `v-html`: alerts, the changelog, the welcome steps.
 *
 * micromark escapes raw HTML and drops links that are not http(s), mailto or the like, so its
 * output is safe as it comes. Keep it that way: the only edit made to it is an attribute added
 * straight after `<a `, never one that looks inside a tag. In micromark's output `<a href=` can
 * only be a real link, since text and attribute values have their `<` escaped.
 */
export function renderMarkdown(text) {
  return micromark(String(text ?? '')).replace(/<a (?=href=)/g, '<a target="_blank" rel="noopener noreferrer" ')
}

/** Escapes text someone typed (a board's or an app's name) so it can go inside a Markdown message. */
export function mdEscape(text) {
  return String(text ?? '').replace(/[\\`*_{}[\]()<>#+!|~-]/g, '\\$&')
}
