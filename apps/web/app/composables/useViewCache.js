/**
 * Copies of the lists /app has already shown, painted while the server's answer
 * is on its way. A copy is never the last word: the store asks the server every
 * time, and `reconcileList` lays the answer over what is on screen.
 *
 * A copy's key is `<userId> <view name>`, and a view name starts with where it
 * is: `library …`, `board <id>`, `feed <scope>` or `private`. The store gives
 * no key to a view that must not be kept (Private, a locked board, a search).
 *
 * In memory only. A copy left in the browser by an earlier visit would paint
 * bookmarks deleted since then on another device.
 *
 * Browser only. On the server this module is shared by every request.
 */
import { toRaw } from 'vue'
import isEqual from 'lodash/isEqual.js'

/** The places a deleted bookmark leaves. */
export const EVERYWHERE = ['library', 'board', 'private']

/** The places a bookmark is not in, by its `hiddenFrom`. */
export const HIDDEN_PLACES = {
  '': ['private'],
  library: ['library'],
  everywhere: ['library', 'board'],
  // Only in a locked board, or one kept out of Everything. Private does not list it.
  board: ['library', 'private']
}

const MAX_VIEWS = 20
// How long the search index is given to catch up with a change made just now.
const INDEX_LAG_MS = 60_000

const views = new Map()
const gone = new Map() // bookmark id -> { at, places }
const added = new Map() // bookmark id -> { at, site }
const changed = new Map() // bookmark id -> { at, fields }

const nameOf = (key) => key.slice(key.indexOf(' ') + 1)
const isRecent = (entry) => Boolean(entry) && Date.now() - entry.at < INDEX_LAG_MS
const isDeleted = (id) => isRecent(gone.get(id)) && gone.get(id).places === EVERYWHERE

/** Whether the view called `name` is in one of `places` (`board` is any board, `board <id>` just that one). */
export const isIn = (name, places) => places.some(place => name === place || name.startsWith(`${place} `))

// ── The copies ────────────────────────────────────────────────────────

export function saveView(key, items) {
  views.delete(key)
  views.set(key, items.map(toRaw))
  if (views.size > MAX_VIEWS) views.delete(views.keys().next().value)
}

/** The copy kept under `key`, or null. */
export const recallView = (key) => views.get(key)?.slice() ?? null

/** Something changed that the copies cannot follow, so none of them can be trusted. */
export const forgetViews = () => views.clear()

/** The library as earlier versions of the app left it in the browser. */
export function removeOldCopies() {
  try {
    for (const name of ['filteredSites', 'filteredSitesMeta', 'pinnedSites']) localStorage.removeItem(name)
  } catch { /* storage blocked */ }
}

/** Sign-out: nothing of this user stays. */
export function clearViewCache() {
  views.clear()
  gone.clear()
  added.clear()
  changed.clear()
  removeOldCopies()
}

// ── Changes made here that an answer may not know yet ─────────────────

/** Take bookmarks out of every copy in `places`, and out of the answers of the next minute. */
export function forgetItems(ids, places = EVERYWHERE) {
  for (const id of ids) {
    // A late update of a bookmark that was just deleted does not bring it back.
    if (!isDeleted(id)) gone.set(id, { at: Date.now(), places })
  }
  for (const [key, items] of views) {
    if (isIn(nameOf(key), places)) views.set(key, items.filter(site => !ids.includes(site.objectId)))
  }
}

/** The change was refused or undone: let the server's answers show them again. */
export const allowItems = (ids) => ids.forEach(id => gone.delete(id))

export const isGone = (id, name) => isRecent(gone.get(id)) && isIn(name, gone.get(id).places)

/** A bookmark saved just now, or its newer copy when it is one already. */
export const noteAdded = (site) => added.set(site.objectId, { at: added.get(site.objectId)?.at ?? Date.now(), site })

/** Columns of a bookmark written just now. `null` takes the note back: the write was refused. */
export const noteChanged = (id, fields) => fields
  ? changed.set(id, { at: Date.now(), fields: { ...(isRecent(changed.get(id)) && changed.get(id).fields), ...fields } })
  : changed.delete(id)

/** A bookmark as the server lists it, with what was changed here in the last minute on top. */
export const withChanges = (site) => isRecent(changed.get(site.objectId)) ? { ...site, ...changed.get(site.objectId).fields } : site

export const wasAdded = (id) => isRecent(added.get(id))

export const recentlyAdded = () => [...added.values()].filter(isRecent).map(entry => entry.site)

// ── Laying an answer over the screen ──────────────────────────────────

/**
 * `fresh` decides which items there are and in what order. An item that has not
 * changed keeps the object already on screen, so its card is not drawn again,
 * and a list with no change at all comes back as `current` itself.
 *
 * `extra` are items the server cannot list yet, put first (or last with
 * `extraLast`). An item with a newer `updatedAt` than the answer's stays as it
 * is: the search index runs a few seconds behind live updates.
 */
export function reconcileList(current, fresh, { id = 'objectId', extra = [], extraLast = false } = {}) {
  // Not the placeholders of saves in flight: they have no id to tell them apart by.
  const shown = new Map(current.filter(item => item[id]).map(item => [item[id], toRaw(item)]))
  const isNewer = (a, b) => Boolean(a.updatedAt && b.updatedAt) && new Date(a.updatedAt) > new Date(b.updatedAt)

  const listed = new Set()
  const items = []
  for (const item of fresh) {
    if (listed.has(item[id])) continue
    listed.add(item[id])
    const old = shown.get(item[id])
    items.push(old && (isNewer(old, item) || isEqual(old, item)) ? old : item)
  }

  const unlisted = extra
    .filter(item => !listed.has(item[id]))
    .map(item => shown.get(item[id]) ?? toRaw(item))
  const next = extraLast ? [...items, ...unlisted] : [...unlisted, ...items]
  const unchanged = next.length === current.length && next.every((item, index) => toRaw(item) === toRaw(current[index]))
  return unchanged ? current : next
}
