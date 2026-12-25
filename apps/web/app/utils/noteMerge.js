/**
 * Three-way merge of a note edited in two places: this device and, meanwhile,
 * another one (or this one, offline).
 *
 * A note is one HTML column that every client writes whole, so the last write
 * would otherwise erase the other. `diff3` over blocks: a paragraph, a heading
 * or a list item is the smallest thing either editor rewrites. Edits to
 * different blocks both apply; edits to the same one keep both versions, ours
 * first. The blocks keep their HTML, so formatting, links and references
 * survive. The native apps merge the same way (`NoteMerge.swift`).
 */

/** Past this the alignment takes noticeable time, and the local version stands. */
const MAX_BLOCKS = 1200

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
const LISTS = new Set(['ul', 'ol'])

/** The top-level elements of `html`, as strings; loose text between them is a block too. */
function elements(html) {
  const parts = []
  const tag = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*?(\/?)>/gi
  let start = 0
  let depth = 0
  let match
  const push = (until) => {
    const part = html.slice(start, until)
    if (part.trim()) parts.push(part.trim())
    start = until
  }
  while ((match = tag.exec(html))) {
    if (!match[2]) continue
    const [whole, closing, name, selfClosing] = match
    const isVoid = VOID.has(name.toLowerCase()) || selfClosing
    if (closing) {
      depth = Math.max(0, depth - 1)
      if (depth === 0) push(tag.lastIndex)
    } else {
      if (depth === 0) push(match.index)
      if (!isVoid) depth++
      else if (depth === 0) push(match.index + whole.length)
    }
  }
  push(html.length)
  return parts
}

/** `[{ html, list }]`: `list` is the opening tag of the list a block sits in, '' outside one. */
export function noteBlocks(html) {
  return elements(String(html || '')).flatMap((element) => {
    const open = element.match(/^<([a-z0-9]+)\b[^>]*>/i)
    if (!open || !LISTS.has(open[1].toLowerCase())) return [{ html: element, list: '' }]
    const inner = element.slice(open[0].length, element.lastIndexOf('</'))
    return elements(inner).map((item) => ({ html: item, list: open[0] }))
  })
}

function joinBlocks(blocks) {
  let html = ''
  let list = ''
  const close = () => { if (list) html += `</${list.match(/^<([a-z0-9]+)/i)[1]}>` }
  for (const block of blocks) {
    if (block.list !== list) {
      close()
      list = block.list
      html += list
    }
    html += block.html
  }
  close()
  return html
}

// The editors write the same paragraph with different attributes (`target`,
// `rel`, the web's `data-*`), which is not an edit.
const KEPT_ATTRIBUTES = /\s(?:href|src|data-checked|data-type|data-drawing-src|width|height)="[^"]*"/gi
const keyOf = ({ html, list }) => `${list.slice(0, 3)}|${html
  .replace(/<([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi, (_, name, attributes) =>
    `<${name.toLowerCase()}${(attributes.match(KEPT_ATTRIBUTES) || []).map((a) => a.trim()).sort().join(' ')}>`)
  .replace(/&nbsp;|\u00a0/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()}`

/** For each item of `base`, the index in `other` it survives at, or -1. */
function align(base, other) {
  const [n, m] = [base.length, other.length]
  const lengths = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lengths[i][j] = base[i].key === other[j].key ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1])
    }
  }
  const matches = new Array(n).fill(-1)
  for (let i = 0, j = 0; i < n && j < m;) {
    if (base[i].key === other[j].key) matches[i++] = j++
    else if (lengths[i + 1][j] >= lengths[i][j + 1]) i++
    else j++
  }
  return matches
}

/** The stretches of `base` that `other` rewrote. */
function hunksOf(base, other, isLocal) {
  const pairs = [[-1, -1], ...align(base, other).map((at, index) => [index, at]).filter(([, at]) => at >= 0), [base.length, other.length]]
  const hunks = []
  for (let index = 1; index < pairs.length; index++) {
    const [from, otherFrom] = [pairs[index - 1][0] + 1, pairs[index - 1][1] + 1]
    const [to, otherTo] = pairs[index]
    if (from < to || otherFrom < otherTo) hunks.push({ from, to, items: other.slice(otherFrom, otherTo), isLocal })
  }
  return hunks
}

function applyHunks(hunks, base, from, to) {
  const result = []
  let at = from
  for (const hunk of hunks) {
    if (hunk.from > at) result.push(...base.slice(at, hunk.from))
    result.push(...hunk.items)
    at = Math.max(at, hunk.to)
  }
  return [...result, ...base.slice(at, Math.max(at, to))]
}

/** `diff3` over lists of `{ key, … }`. */
function merge3(base, local, remote) {
  const hunks = [...hunksOf(base, local, true), ...hunksOf(base, remote, false)]
    .sort((a, b) => a.from - b.from || a.to - b.to || (a.isLocal ? 0 : 1) - (b.isLocal ? 0 : 1))
  const merged = []
  let conflict = false
  let at = 0
  for (let index = 0; index < hunks.length;) {
    // Rewrites that overlap are one decision.
    const group = [hunks[index]]
    let end = hunks[index].to
    let next = index + 1
    while (next < hunks.length && hunks[next].from < end) {
      end = Math.max(end, hunks[next].to)
      group.push(hunks[next++])
    }
    const start = group[0].from
    merged.push(...base.slice(at, start))
    const [mine, theirs] = [true, false].map((isLocal) => group.filter((hunk) => hunk.isLocal === isLocal))
    if (!theirs.length) merged.push(...applyHunks(mine, base, start, end))
    else if (!mine.length) merged.push(...applyHunks(theirs, base, start, end))
    else {
      const [ours, others] = [applyHunks(mine, base, start, end), applyHunks(theirs, base, start, end)]
      merged.push(...ours)
      if (ours.map((item) => item.key).join('\n') !== others.map((item) => item.key).join('\n')) {
        merged.push(...others)
        conflict = true
      }
    }
    at = end
    index = next
  }
  return { items: [...merged, ...base.slice(at)], conflict }
}

/** `{ merged, hadConflict }`, or `merged: null` when the note is too long to align. */
function mergeItems(base, local, remote, split, join) {
  const [b, l, r] = [base, local, remote].map((text) => split(text || ''))
  if (Math.max(b.length, l.length, r.length) > MAX_BLOCKS) return { merged: null, hadConflict: true }
  const { items, conflict } = merge3(b, l, r)
  return { merged: join(items), hadConflict: conflict }
}

const keysOf = (html) => noteBlocks(html).map(keyOf).join('\n')

/** Whether two versions of a note say something different, whatever editor wrote them. */
export const hasContentChanged = (a, b) => (a || '') !== (b || '') && keysOf(a) !== keysOf(b)

/** Merges `local` and `remote`, both edited from `base`. All three are note HTML. */
export function mergeTextNote(base, local, remote) {
  if (!hasContentChanged(base, remote)) return { merged: local ?? '', hadConflict: false }
  if (!hasContentChanged(base, local)) return { merged: remote ?? '', hadConflict: false }
  if (!hasContentChanged(local, remote)) return { merged: local ?? '', hadConflict: false }
  return mergeItems(base, local, remote, (html) => noteBlocks(html).map((block) => ({ ...block, key: keyOf(block) })), joinBlocks)
}

/** The same for plain text, line by line. */
export function mergeText(base, local, remote) {
  if ((base || '') === (remote || '')) return { merged: local ?? '', hadConflict: false }
  if ((base || '') === (local || '') || local === remote) return { merged: remote ?? '', hadConflict: false }
  return mergeItems(base, local, remote,
    (text) => (text ? text.split('\n').map((line) => ({ key: line })) : []),
    (items) => items.map(({ key }) => key).join('\n'))
}

/** Tags added and removed on this device since `base`, applied to `remote`. */
export function mergeTags(base = [], local = [], remote = []) {
  const [b, l, r] = [base, local, remote].map((tags) => (Array.isArray(tags) ? tags : []).map(String))
  const lower = (tags) => new Set(tags.map((tag) => tag.toLowerCase()))
  const [inBase, inLocal, inRemote] = [lower(b), lower(l), lower(r)]
  return [
    ...r.filter((tag) => inLocal.has(tag.toLowerCase()) || !inBase.has(tag.toLowerCase())),
    ...l.filter((tag) => !inBase.has(tag.toLowerCase()) && !inRemote.has(tag.toLowerCase())),
  ]
}
