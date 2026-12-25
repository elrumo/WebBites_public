/**
 * Answers questions about the bookmarks kept on this device: the Parse queries
 * and the searches the app sends its server, over rows in Parse's own JSON.
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** A stored value as something `===`, `<` and `>` can compare. */
function comparable(value) {
  if (!isObject(value)) return value
  if (value.__type === 'Date') return value.iso
  if (value.__type === 'Pointer' || (value.__type === 'Object' && value.objectId)) return `${value.className}$${value.objectId}`
  return JSON.stringify(value)
}

const equals = (value, wanted) => {
  if (wanted === null) return value === undefined || value === null
  if (Array.isArray(value) && !Array.isArray(wanted)) return value.some((item) => comparable(item) === comparable(wanted))
  return Array.isArray(wanted) ? JSON.stringify(value) === JSON.stringify(wanted) : comparable(value) === comparable(wanted)
}

const OPERATORS = {
  $eq: equals,
  $ne: (value, wanted) => !equals(value, wanted),
  $in: (value, wanted) => wanted.some((item) => equals(value, item)),
  $nin: (value, wanted) => !wanted.some((item) => equals(value, item)),
  $all: (value, wanted) => wanted.every((item) => equals(value, item)),
  $exists: (value, wanted) => (value !== undefined && value !== null) === wanted,
  $lt: (value, wanted) => value != null && comparable(value) < comparable(wanted),
  $lte: (value, wanted) => value != null && comparable(value) <= comparable(wanted),
  $gt: (value, wanted) => value != null && comparable(value) > comparable(wanted),
  $gte: (value, wanted) => value != null && comparable(value) >= comparable(wanted),
  $regex: (value, wanted, all) => {
    // Parse quotes a literal search as \Qtext\E, which JavaScript has no word for.
    const source = String(wanted).replace(/\\Q([\s\S]*?)\\E/g, (_, text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const pattern = new RegExp(source, (all.$options || '').replace(/[^ims]/g, ''))
    return [].concat(value ?? []).some((item) => pattern.test(String(item)))
  },
  $options: () => true,
}

/** Whether `row` satisfies a Parse `where`. An operator this doesn't know throws. */
export function matches(row, where = {}) {
  return Object.entries(where).every(([field, wanted]) => {
    if (field === '$or') return wanted.some((part) => matches(row, part))
    if (field === '$and') return wanted.every((part) => matches(row, part))
    const value = row[field]
    if (!isObject(wanted) || wanted.__type || !Object.keys(wanted).some((key) => key[0] === '$')) return equals(value, wanted)
    return Object.entries(wanted).every(([operator, operand]) => {
      const test = OPERATORS[operator]
      if (!test) throw new Error(`offline query: ${operator} is not supported`)
      return test(value, operand, wanted)
    })
  })
}

const list = (value) => (Array.isArray(value) ? value : String(value || '').split(',')).filter(Boolean)
const ALWAYS = ['objectId', 'createdAt', 'updatedAt', 'ACL']

/** `row` with only `keys`, or without `excluded`, the way Parse answers. */
function project(row, keys, excluded) {
  if (!keys.length && !excluded.length) return { ...row }
  return Object.fromEntries(Object.entries(row).filter(([key]) =>
    ALWAYS.includes(key) || ((!keys.length || keys.includes(key)) && !excluded.includes(key))))
}

/** Answers `GET classes/<class>` with these parameters: `{ results, count? }`. */
export function runQuery(rows, { where = {}, order, limit, skip = 0, keys, excludeKeys, count } = {}) {
  const found = rows.filter((row) => matches(row, where))
  const sorts = list(order).map((key) => (key[0] === '-' ? [key.slice(1), -1] : [key, 1]))
  if (sorts.length) {
    found.sort((a, b) => {
      for (const [key, direction] of sorts) {
        const [x, y] = [comparable(a[key]) ?? '', comparable(b[key]) ?? '']
        if (x !== y) return (x < y ? -1 : 1) * direction
      }
      return 0
    })
  }
  const page = found.slice(skip, limit === undefined ? undefined : skip + Number(limit))
  return {
    results: page.map((row) => project(row, list(keys), list(excludeKeys))),
    ...(count ? { count: found.length } : {}),
  }
}

// ── Search ────────────────────────────────────────────────────────────

export const plainText = (html) => String(html || '')
  .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

/** Lower case, without accents, as the search index compares words. */
const fold = (text) => String(text ?? '').normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()

export const fileUrl = (file) => (typeof file === 'string' ? file : file?.url) || ''

const colorText = (row) => (Array.isArray(row.siteColors) ? row.siteColors : [])
  .map((color) => `${color.colorName || ''} (${color.colorCategory || ''})`).join(', ')

/** What each field weighs when results are put in order. */
const SEARCHED = [
  [8, (row) => row.siteTitle],
  [6, (row) => (row.tags || []).map((tag) => tag?.label ?? tag).join(' ')],
  [5, (row) => plainText(row.textNote)],
  [4, (row) => row.siteNotes],
  [3, (row) => row.siteDescription],
  [2, (row) => row.url],
  [1, (row) => `${row.siteBody || ''} ${row.sitePublisher || ''} ${row.siteAuthor || ''} ${row.type || ''} ${row.aiSummary?.tldr || ''} ${colorText(row)}`],
]

// Kept under the row itself: the library replaces a row that changes.
const texts = new WeakMap()
function searchTexts(row) {
  if (!texts.has(row)) texts.set(row, SEARCHED.map(([weight, read]) => [weight, fold(read(row))]))
  return texts.get(row)
}

/** 0 when a word of the search is nowhere in the bookmark. */
function score(row, words, phrase) {
  const fields = searchTexts(row)
  let total = 0
  for (const word of words) {
    let best = 0
    for (const [weight, text] of fields) {
      const at = text.indexOf(word)
      if (at === -1) continue
      // The start of a word counts double, the middle of one half.
      const starts = at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1])
      best = Math.max(best, weight * (starts ? 2 : 0.5))
    }
    if (!best) return 0
    total += best
  }
  return fields[0][1].includes(phrase) ? total + 20 : total
}

/** Reads the filters the app writes, `tags = "x" AND type = image`, into `[{ field, operator, value }]`; `IN` has a list for a value. */
export function parseFilters(filters) {
  const found = []
  const pattern = /([A-Za-z0-9_.]+)\s*(!=|=|CONTAINS|IN(?=\s*\[))\s*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|\[([^\]]*)\]|(.+?)(?=\s+AND\s|$))/gi
  for (const [, field, operator, double, single, list, bare] of String(filters || '').matchAll(pattern)) {
    if (list !== undefined) {
      found.push({ field, operator: operator.toUpperCase(), value: list.split(',').map((item) => item.trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean) })
      continue
    }
    found.push({ field, operator: operator.toUpperCase(), value: (double ?? single ?? bare).replace(double === undefined && single === undefined ? /^$/ : /\\(.)/g, '$1').trim() })
  }
  return found
}

/** A column as the search index has it: `opened` is one it works out for itself. */
const indexed = (row, field) => (field === 'opened' ? Boolean(row.openedAt) : row[field])

function passes(row, { field, operator, value }) {
  if (operator === 'CONTAINS') return fold(field === 'colorDescription' ? colorText(row) : row[field]).includes(fold(value))
  const wanted = [].concat(value).map(fold)
  const has = [].concat(indexed(row, field) ?? []).some((item) => wanted.includes(fold(item?.label ?? item)))
  return operator === '!=' ? !has : has
}

/** Whether a bookmark belongs in the library: not in the trash, not kept out of it. */
export const isInLibrary = (row) => !row.isDeleted && !['library', 'everywhere', 'board'].includes(row.hiddenFrom || '')

/** The start of an article, as the search index keeps it for the card. */
export const excerptOf = (html) => plainText(html).replace(/\s+/g, ' ').trim().slice(0, 1000)

/** A row as the search index would hand it to a card. */
export function toHit(row) {
  const images = Array.isArray(row.images) ? row.images : []
  return {
    ...row,
    id: row.objectId,
    siteTitle: row.siteTitle || (row.textNote ? '' : hostOf(row.url)) || 'Untitled',
    tags: (row.tags || []).map((tag) => tag?.label ?? tag),
    subType: Array.isArray(row.subType) ? row.subType : [],
    OGImage: fileUrl(row.OGImageFile) || fileUrl(row.OGImage) || fileUrl(row.siteScreenshot),
    siteScreenshotUrl: row.siteScreenshotUrl || fileUrl(row.siteScreenshot),
    fullPageScreenshotUrl: row.fullPageScreenshotUrl || fileUrl(row.fullPageScreenshot),
    siteBody: excerptOf(row.siteBody),
    imageCount: row.imageCount || images.length || 1,
    imageThumbs: row.imageThumbs || images.slice(1, 3).map((image) => image?.url).filter(Boolean),
    hiddenFrom: row.hiddenFrom || '',
    pinned: row.pinned === true,
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** Answers `POST /v1/search`. Keywords only: the semantic index is on the server. */
export function search(rows, { query = '', filters = '', orderBy = 'newFirst', page = 0, hitsPerPage = 40, hiddenOnly, deletedOnly } = {}) {
  const conditions = parseFilters(filters)
  // The Private section is never kept on the device.
  const inScope = hiddenOnly ? () => false : deletedOnly ? (row) => row.isDeleted : isInLibrary
  let found = rows.filter((row) => inScope(row) && conditions.every((condition) => passes(row, condition)))

  const direction = orderBy === 'oldFirst' || orderBy === 'createdAt:asc' ? 1 : -1
  const byDate = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0) * direction
  const phrase = fold(query).trim()
  if (phrase) {
    const words = phrase.split(/\s+/)
    const scores = new Map(found.map((row) => [row, score(row, words, phrase)]))
    found = found.filter((row) => scores.get(row) > 0).sort((a, b) => scores.get(b) - scores.get(a) || byDate(a, b))
  } else {
    found.sort(byDate)
  }

  const hits = found.slice(page * hitsPerPage, (page + 1) * hitsPerPage).map(toHit)
  return {
    success: true, results: hits, totalHits: found.length, processingTimeMs: 0, searchType: 'offline',
    page, hitsPerPage, nbPages: Math.ceil(found.length / hitsPerPage),
  }
}

/** Answers `GET /v1/tags`. */
export function listTags(rows, { q = '', sort = 'count', page = 0, limit = 100 } = {}) {
  const tags = new Map()
  for (const row of rows) {
    if (!isInLibrary(row)) continue
    for (const tag of new Set((row.tags || []).map((item) => String(item?.label ?? item).trim()).filter(Boolean))) {
      const key = tag.toLowerCase()
      const entry = tags.get(key) || tags.set(key, { name: tag, count: 0 }).get(key)
      entry.count++
    }
  }
  const wanted = fold(q).trim()
  const all = [...tags.values()]
    .filter(({ name }) => fold(name).includes(wanted))
    .sort((a, b) => (sort === 'name' ? 0 : b.count - a.count) || a.name.localeCompare(b.name))
  const [from, size] = [Number(page) * Number(limit), Number(limit)]
  return { tags: all.slice(from, from + size), page: Number(page), total: all.length, hasMore: from + size < all.length }
}
