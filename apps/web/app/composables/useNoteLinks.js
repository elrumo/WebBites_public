import { computed, reactive, ref } from 'vue'
import Parse from 'parse'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { useOffline } from '~/composables/useOffline'
import { search } from '~/utils/offline/query'
import {
  DEFAULT_NOTE_LINK_STYLE,
  bookmarkExcerpt,
  bookmarkIcon,
  bookmarkSubtitle,
  bookmarkTitle,
  isNoteLinkStyle,
} from '~/utils/noteLinks'

/**
 * Linked notes, app-wide: following a link to another bookmark, the
 * back/forward history that builds up as you do, and what a link needs to
 * draw itself (a title, a kind, a few lines).
 *
 * Module-level state on purpose: there is one bookmark detail open at a time,
 * and every editor, card and button reads the same history.
 */

// Where Back and Forward go. Entries are `{ id, title }`.
const backStack = ref([])
const forwardStack = ref([])

// What each linked bookmark looks like, by id. `null` while loading;
// `{ missing: true }` when it's gone or not ours to see.
const summaries = reactive({})
const fetchedAt = new Map()
const inFlight = new Map()
const SUMMARY_TTL = 20_000

const STYLE_KEY = 'wb-note-link-style'

function summarise(object) {
  const attributes = { ...object.attributes, objectId: object.id }
  return {
    id: object.id,
    type: attributes.type || 'website',
    title: bookmarkTitle(attributes),
    subtitle: bookmarkSubtitle(attributes),
    excerpt: bookmarkExcerpt(attributes),
    icon: bookmarkIcon(attributes.type),
    url: attributes.url || '',
    missing: false,
  }
}

export function useNoteLinks() {
  const store = useStore()
  const { webToShow, showWebsiteModal } = storeToRefs(store)

  const canGoBack = computed(() => backStack.value.length > 0)
  const canGoForward = computed(() => forwardStack.value.length > 0)
  const backTitle = computed(() => backStack.value.at(-1)?.title || '')
  const forwardTitle = computed(() => forwardStack.value.at(-1)?.title || '')

  const entryFor = (bookmark) => ({ id: bookmark.objectId, title: bookmarkTitle(bookmark) })

  /** Puts a bookmark in the detail view, fetched in full first. */
  async function show(id) {
    let object = null
    try {
      object = await store.queryModalWebsite(id)
    } catch (error) {
      console.error('[noteLinks] could not load', id, error)
    }
    if (!object) {
      summaries[id] = { id, missing: true }
      store.showAlert({ message: useNuxtApp().$i18n.t('note_links.not_found'), type: 'danger' })
      return false
    }
    const { OGImage, ...attributes } = object.attributes
    summaries[id] = summarise(object)
    fetchedAt.set(id, Date.now())
    webToShow.value = { ...attributes, objectId: object.id }
    if (!showWebsiteModal.value) showWebsiteModal.value = true
    return true
  }

  /**
   * Follows a link. When a bookmark is already open, it goes on the Back
   * stack and Forward is cleared — the same rules as a browser.
   */
  async function openNote(id) {
    if (!id) return false
    const current = webToShow.value
    const isOpen = showWebsiteModal.value && current?.objectId
    if (isOpen && current.objectId === id) return true

    const opened = await show(id)
    if (opened && isOpen) {
      backStack.value.push(entryFor(current))
      forwardStack.value = []
    }
    return opened
  }

  async function goBack() {
    const previous = backStack.value.at(-1)
    if (!previous) return
    const current = webToShow.value
    if (await show(previous.id)) {
      backStack.value.pop()
      if (current?.objectId) forwardStack.value.push(entryFor(current))
    }
  }

  async function goForward() {
    const next = forwardStack.value.at(-1)
    if (!next) return
    const current = webToShow.value
    if (await show(next.id)) {
      forwardStack.value.pop()
      if (current?.objectId) backStack.value.push(entryFor(current))
    }
  }

  /** History belongs to one visit to the detail view. */
  function resetHistory() {
    backStack.value = []
    forwardStack.value = []
  }

  /**
   * What a link to `id` should show. Reactive: the first call starts the
   * fetch; a stale entry (edited elsewhere, say) is refreshed in the
   * background without blanking what's already drawn.
   */
  function summaryOf(id) {
    if (!id) return null
    const age = Date.now() - (fetchedAt.get(id) || 0)
    if (!(id in summaries) || age > SUMMARY_TTL) ensureSummary(id)
    return summaries[id] ?? null
  }

  function ensureSummary(id) {
    if (inFlight.has(id)) return inFlight.get(id)
    if (!(id in summaries)) summaries[id] = null
    const Websites = Parse.Object.extend('websites')
    const query = new Parse.Query(Websites)
    query.equalTo('objectId', id)
    query.select(['siteTitle', 'type', 'url', 'textNote', 'siteDescription'])
    const request = query.first()
      .then((object) => {
        summaries[id] = object ? summarise(object) : { id, missing: true }
        return summaries[id]
      })
      .catch(() => {
        summaries[id] = summaries[id] || { id, missing: true }
        return summaries[id]
      })
      .finally(() => {
        fetchedAt.set(id, Date.now())
        inFlight.delete(id)
      })
    inFlight.set(id, request)
    return request
  }

  /**
   * Bookmarks to link to. An empty query lists recent notes; a query
   * searches everything, notes first. The bookmark being edited is left out.
   */
  async function searchNotes(query, { excludeId } = {}) {
    const { backendFetch } = useBackendFetch()
    const { library, isReady } = useOffline()
    const term = (query || '').trim()
    const asked = { query: term, page: 0, hitsPerPage: 8, orderBy: store.userOptions?.orderBy, filters: term ? null : 'type = textNote' }
    // The copy on this device answers at once, and already has the note made a moment ago.
    const response = isReady.value
      ? search(library.value.libraryRows, asked)
      : await backendFetch('search', { method: 'post', body: { userId: Parse.User.current()?.id, ...asked } })
    const hits = response?.search?.hits || response?.hits || response?.results || []
    return hits
      .map((hit) => {
        const bookmark = { ...hit, objectId: hit.objectId || hit.id }
        // What the index calls a note without a title of its own; its first line is one.
        if (bookmark.siteTitle === 'Untitled' && bookmark.textNote) bookmark.siteTitle = ''
        return {
          id: bookmark.objectId,
          type: bookmark.type || 'website',
          title: bookmarkTitle(bookmark) || useNuxtApp().$i18n.t('note_links.untitled'),
          subtitle: bookmarkSubtitle(bookmark),
          icon: bookmarkIcon(bookmark.type),
        }
      })
      .filter((hit) => hit.id && hit.id !== excludeId)
      .sort((a, b) => Number(b.type === 'textNote') - Number(a.type === 'textNote'))
  }

  /** A new, empty note titled `title`, for "Create note" in the picker. Returns its id. */
  async function createNote(title) {
    if (!(await store.canSaveNewBookmark(true))) return null
    const heading = document.createElement('h1')
    heading.textContent = title
    const saved = await store.saveTextNote({ textNote: `${heading.outerHTML}<p></p>`, tags: [] })
    if (!saved || saved === 'Error') return null
    const wrapped = saved.savedNoteId
    const id = (typeof wrapped === 'string' ? wrapped : wrapped?.websiteId) || saved.websiteId || null
    if (id) {
      summaries[id] = { id, type: 'textNote', title, subtitle: '', excerpt: '', icon: bookmarkIcon('textNote'), missing: false }
      fetchedAt.set(id, Date.now())
    }
    return id
  }

  /** The look new links get: whatever was picked last. */
  function preferredStyle() {
    try {
      const saved = localStorage.getItem(STYLE_KEY)
      return isNoteLinkStyle(saved) ? saved : DEFAULT_NOTE_LINK_STYLE
    } catch {
      return DEFAULT_NOTE_LINK_STYLE
    }
  }

  function rememberStyle(style) {
    try {
      if (isNoteLinkStyle(style)) localStorage.setItem(STYLE_KEY, style)
    } catch {
      /* private mode */
    }
  }

  return {
    openNote,
    goBack,
    goForward,
    resetHistory,
    canGoBack,
    canGoForward,
    backTitle,
    forwardTitle,
    summaryOf,
    ensureSummary,
    searchNotes,
    createNote,
    preferredStyle,
    rememberStyle,
  }
}
