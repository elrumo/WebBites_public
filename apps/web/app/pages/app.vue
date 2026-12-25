<template>
  <div>
      <IosAppBanner/>
      <AppModals/>
      <OpenSourceBanner/>
      <OfflineStatus/>

      <div
          class="app-content-shell"
          :class="{ 'app-content-shell--sheet-open': showSettingsModal || showWebsiteModal || showImportBookmarksModal }"
      >
          <BookmarksArea/>

          <!-- Help / Feedback btn -->
          <div class="submit-feedback-float">
              <UPopover>
                  <UButton
                      color="neutral"
                      size="lg"
                      class="rounded-full shadow-md"
                      label="📨"
                  />

                  <template #content>
                      <div class="flex flex-col p-1 min-w-44">
                          <UButton
                              variant="ghost"
                              color="neutral"
                              icon="i-heroicons-question-mark-circle"
                              :label="$t('navigation.help')"
                              to="/help"
                              block
                              class="justify-start"
                          />
                          <UButton
                              variant="ghost"
                              color="neutral"
                              icon="i-heroicons-chat-bubble-left-right"
                              :label="$t('navigation.feedback')"
                              to="/feedback"
                              block
                              class="justify-start"
                          />
                      </div>
                  </template>
              </UPopover>
          </div>
      </div>
  </div>
</template>

<script setup>
import { ref, onBeforeMount, onMounted, onBeforeUnmount, computed, watch } from 'vue'
import { useNoteLinks } from '~/composables/useNoteLinks'
import Parse from 'parse'
import { storeToRefs } from 'pinia'
import { useStore } from '~/stores/myStore'
import { useScopeUrlSync, parseScopeQuery, typeFilterExpression } from '~/composables/useScopeUrlSync'
import { boardSites } from '~/composables/useBoards'
import { tagFilter } from '~/utils/tagFilter'

definePageMeta({
    middleware: 'auth'
})

const store = useStore()
const router = useRouter()
const { log } = useDevLog()

// Store state
const {
  showSettingsModal,
  userInfo,
  dragImageModal,
  draggedWebsite,
  showImportBookmarksModal,
  importLimit,
  bookmarksToImport,
  selectedBookmarksToImport,
  importAccessData,
  parseConfig,
  showWebsiteModal,
  scrolled
} = storeToRefs(store)


// Store actions
const {
  subscribeToParse,
  getBookmarksToImport,
  fetchUserOptions,
  initialFetch,
  refreshOnReturn,
  startFor,
  checkStripeStatus,
  fetchSingleWebsite,
  fetchPinnedSites,
  fetchBoards,
  isTauri
} = store

// Capture Nuxt composables synchronously before any async work
const runtimeConfig = useRuntimeConfig()
const ssrSessionToken = useCookie('parse.session')
// What the server fetched is for this first paint only, not for a later visit to /app.
const isFirstPaint = import.meta.server || useNuxtApp().isHydrating
const getParse = () => (import.meta.client && window.Parse ? window.Parse : Parse)

// Before the first request of this page and of what is on it: offline, their answers are on this device.
if (import.meta.client) {
  const user = getParse().User?.current?.()
  if (user) useOffline().start(user.id)
}

// Sidebar scope ↔ URL query (?feed / ?board / ?type / ?tag / ?private). Registering it
// here ties the watchers to the page lifetime. The scope is applied as soon as
// auth is ready — before the init batch, so a deep-linked view never paints the
// library first — and is usually already hydrated from the server prefetch.
const { applyScopeFromRoute } = useScopeUrlSync()

// Async setup — fetch config + the scope the URL asks for server-side, so the
// client paints the reader/board/type grid directly instead of swapping into it.
const route = useRoute()
const { data: ssrData } = await useAsyncData('app-ssr', async () => {
  let bookmarks = null
  let board = null
  let rss = null
  let privatePrompt = false
  const scope = parseScopeQuery(route.query)

  // Config does not depend on the content below, so it is fetched alongside it
  // rather than before it: one round trip less in front of the first byte.
  const configPromise = $fetch('/api/getParseConfig', { method: 'POST' })
    .then(configRes => (!configRes.error && configRes.attributes) ? configRes.attributes : null)
    .catch((error) => {
      console.error("[APP] Error fetching config:", error)
      return null
    })

  // Server-side only: fetch content directly from backend
  if (import.meta.server) {
    try {
      if (ssrSessionToken.value) {
          // Server-side render: use the in-network address when there is one.
          const backendUrl = String(runtimeConfig.backendInternalUrl || runtimeConfig.public.backendUrl)
          const baseUrl = backendUrl.endsWith('/') ? backendUrl : `${backendUrl}/`
          // The session, never the API key: the API checks it in the same
          // request, so a session that was revoked renders nothing, and there
          // is no separate lookup to wait for first.
          const headers = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${ssrSessionToken.value}`
          }
          const { slimHits } = await import('../../server/utils/searchHits')
          const fetchBookmarks = async (filters) => {
            const result = await $fetch(`${baseUrl}v1/search`, {
              method: 'POST',
              headers,
              body: {
                attributesToRetrieve: ['*'],
                query: '',
                useEmbeddings: false,
                orderBy: 'newFirst',
                hitsPerPage: 40,
                page: 0,
                filters
              }
            })
            // The API answers a failed search with 200 and `success: false`.
            const answer = result?.search || result
            const hits = answer?.hits || answer?.results
            if (!Array.isArray(hits)) throw new Error(answer?.error || 'search returned no hits')
            return { hits: slimHits(hits), allLoaded: hits.length < 40 }
          }

          if (scope.kind === 'feed') {
            const isDigest = scope.value === 'digest'
            const isPseudoScope = isDigest || scope.value === 'all' || scope.value === 'unread'
            const params = new URLSearchParams({ limit: '50' })
            if (!isPseudoScope) params.set('subscriptionId', scope.value)
            if (scope.value === 'unread') params.set('unreadOnly', 'true')

            // Together, though only the subscriptions tell a dead ?feed=<id>
            // (which falls back to the library) from a live one.
            const [subsRes, itemsRes] = await Promise.all([
              $fetch(`${baseUrl}v1/rss/subscriptions`, { headers }),
              // The digest pane loads its own list; only the sidebar's feeds come with the page.
              isDigest ? null : $fetch(`${baseUrl}v1/rss/items?${params}`, { headers }).catch(() => null)
            ])
            const subscriptions = subsRes?.subscriptions || []
            const known = isPseudoScope || subscriptions.some(sub => sub?.id === scope.value)

            if (known) {
              rss = {
                items: itemsRes?.items || [],
                nextCursor: itemsRes?.nextCursor || null,
                subscriptions,
                totalUnread: subsRes?.totalUnread ?? 0
              }
              log('[APP SSR] Feed scope', scope.value, 'items', rss.items.length)
            } else {
              scope.kind = 'none'
              scope.value = ''
            }
          } else if (scope.kind === 'board') {
            const [boardsRes, boardRes] = await Promise.all([
              $fetch(`${baseUrl}v1/boards?limit=200`, { headers }),
              // A board with a password answers 423 without its unlock token: not an error here.
              $fetch(`${baseUrl}v1/boards/${encodeURIComponent(scope.value)}?limit=40&skip=0`, { headers }).catch(() => null)
            ])
            const boardsList = boardsRes?.boards || []
            const boardRecord = boardRes?.board || boardsList.find(b => b?.id === scope.value)

            if (boardRecord?.lockType) {
              // A locked board is opened on the client, after its unlock, so
              // nothing of it is rendered here. The URL still names it, and the
              // client picks it up from there.
              log('[APP SSR] Board scope', scope.value, 'is locked: unlock required on the client')
            } else if (boardRecord?.id) {
              board = {
                board: boardRecord,
                items: boardSites(boardRes?.items),
                totalBookmarks: boardRes?.totalBookmarks || 0,
                boards: boardsList
              }
              log('[APP SSR] Board scope', scope.value, 'items', board.items.length)
            } else {
              scope.kind = 'none'
              scope.value = ''
            }
          } else if (scope.kind === 'private') {
            // The section is password-gated and the unlock is deliberately
            // per-tab, so there is nothing to prefetch here — skip the library
            // and let the client raise the unlock dialog over an empty grid.
            privatePrompt = true
            log('[APP SSR] Private scope — unlock required on the client')
          } else if (scope.kind === 'type') {
            const knownType = store.bookmarkTypes.some(t => t?.value === scope.value)
            if (!knownType) {
              scope.kind = 'none'
              scope.value = ''
            } else {
              bookmarks = await fetchBookmarks(typeFilterExpression(scope.value))
              log('[APP SSR] Type scope', scope.value, 'items', bookmarks.hits.length)
            }
          } else if (scope.kind === 'tag') {
            bookmarks = await fetchBookmarks(tagFilter(scope.value))
            log('[APP SSR] Tag scope', scope.value, 'items', bookmarks.hits.length)
          }

          if (scope.kind === 'none') {
            bookmarks = await fetchBookmarks()
            log('[APP SSR] Fetched', bookmarks.hits.length, 'bookmarks')
          }
      }
    } catch (error) {
      console.error("[APP SSR] Error fetching content:", error?.message || error)
    }
  }

  const config = await configPromise
  return { config, bookmarks, board, rss, privatePrompt, scope }
}, { lazy: true }) // coming to /app from another page opens it at once; the server still waits

watch(() => ssrData.value?.config, (config) => {
  if (config) parseConfig.value = config
}, { immediate: true })

// Apply SSR data to store before the first render, so a deep-linked scope shows
// its own surface immediately rather than the library swapping in later. Each
// of these is refreshed by `initialFetch` as soon as the page is mounted.
if (isFirstPaint) {
  const { scope, rss, board, bookmarks } = ssrData.value || {}
  const kind = scope?.kind || 'none'
  const type = kind === 'type' ? store.bookmarkTypes.find(t => t.value === scope.value) : null

  if (kind === 'feed' && rss) {
    store.rssScope = scope.value
    store.rssUnreadOnly = scope.value === 'unread'
    store.activeRssItem = null
    store.rssItems = rss.items
    store.rssCursor = rss.nextCursor
    store.rssAllLoaded = !rss.nextCursor
    store.rssLoading = false
    store.rssSubscriptions = rss.subscriptions
    store.rssTotalUnread = rss.totalUnread
    store.rssSubscriptionsLoaded = true
  } else if (kind === 'board' && board) {
    store.activeBoard = board.board
    store.activeBoardBookmarks = board.items
    store.activeBoardTotalBookmarks = board.totalBookmarks
    store.filteredSites = board.items
    store.websiteCount = board.totalBookmarks
    store.boards = board.boards
    store.boardsLoaded = true
  } else if ((type || kind === 'tag' || kind === 'none') && bookmarks?.hits.length) {
    if (type) {
      const filter = { label: type.label, value: type.value, icon: type.icon, filterType: type.filterType }
      store.typesFilter = type.filterType === 'mainType' ? [filter] : []
      store.subTypesFilter = type.filterType === 'subType' ? [filter] : []
    }
    if (kind === 'tag') store.selectedTags = [scope.value]
    store.filteredSites = bookmarks.hits
    store.allSitesLoaded = bookmarks.allLoaded
  } else if (kind === 'private') {
    // Empty grid now; the unlock dialog opens on the client (setting it here
    // would desync the modal's SSR markup).
    store.filteredSites = []
  }

  store._ssrHydrated = Boolean(kind === 'feed' ? rss : kind === 'board' ? board : bookmarks?.hits.length)
  if (store._ssrHydrated || kind === 'private') store.loading = false
}

// Methods
const onDragEnter = (event) => {
  if (draggedWebsite.value != null || store.draggedBoardId != null || showWebsiteModal.value || showImportBookmarksModal.value || dragImageModal.value || showSettingsModal.value) return
  dragImageModal.value = true
}

const handleScroll = () => {
  // const searchContainer = document.querySelector('.search-bar-container')
  // if (!searchContainer) return window.removeEventListener('scroll', handleScroll)

  if (window.scrollY > 10) {
    scrolled.value = true;
  //   searchContainer.classList.add('scrolled')
  } else {
    scrolled.value = false;
  //   searchContainer.classList.remove('scrolled')
  }
}

const onVisibilityChange = () => {
  if (!document.hidden) refreshOnReturn()
}

const fetchCurrentUser = () => {
  const parseOperationsStart = performance.now()
  try {
    let user = getParse().User?.current?.()

    if (user) {
      userInfo.value = {
        username: user.get('username'),
        email: user.get('email')
      }
      return true
    } else {
      return false
    }
  } catch (error) {
    console.error('error with fetchCurrentUser: ', error)
    return false
  } finally {
    const parseOperationsEnd = performance.now()
    log('[APP] fetchCurrentUser: ', parseOperationsEnd - parseOperationsStart)
  }
}

const initTauriCode = async () => {
}

// Watchers
// TODO: Finish import bookmarks process
watch(importAccessData, (val) => {
  try{
    const user = getParse().User?.current?.()
    importLimit.value =val.quota?.remaining;
    
    if(val?.hasAccess){

      if (user.get('importing')) {
        if (val) {
          selectedBookmarksToImport.value = bookmarksToImport.value
          showImportBookmarksModal.value = true
          getBookmarksToImport()
        } else {
          selectedBookmarksToImport.value = selectedBookmarksToImport.value.slice(0, importLimit.value)
        }
      }
    }
  } catch(error){
    console.error('error with importAccessData watcher: ', error)
  }
}, { deep: true })

// Lifecycle hooks
// onBeforeMount(async () => {
// })

// Track if initialization has started to prevent double mount
let _mountInitialized = false

onMounted(async () => {
  // Prevent double mount execution (SSR hydration issue)
  if (_mountInitialized) {
    log('[APP] Mount already initialized, skipping')
    return
  }
  _mountInitialized = true

  const parseOperationsStart = performance.now()
  const currentUser = getParse().User?.current?.()
  const sessionToken = currentUser?.getSessionToken?.() || useCookie('parse.session').value || null

  log('[APP] currentUser: ', currentUser?.id ?? null)

  if (!currentUser && !sessionToken) {
    router.push({ name: 'index' })
    return
  }

  window.addEventListener('scroll', handleScroll)
  window.addEventListener('dragenter', onDragEnter)
  document.addEventListener('visibilitychange', onVisibilityChange)

  startFor(currentUser?.id)

  // The list first: its request carries the cookies, so it has no reason to
  // wait for the Parse user or a new API key below. A server-rendered scope is
  // already in the store (the URL changes nothing then) and only refreshed;
  // Private raises the unlock dialog without flashing the library first.
  const listReady = applyScopeFromRoute()
    .catch((error) => console.error('[APP] Error applying the scope of the URL:', error))
    .then(initialFetch)

  // Make sure the wb_api_key cookie exists and still works. Nothing waits for
  // it: the /api/v1 routes fall back on the Parse session.
  useAuth().ensureApiKey().catch((error) => {
    console.error('[APP] Error generating API key:', error)
  })

  // A current user without a session token makes every Parse request and
  // LiveQuery subscription anonymous; restore it from the cookie too.
  if (sessionToken && !currentUser?.getSessionToken?.()) {
    try {
      await getParse().User.become(sessionToken)
    } catch (error) {
      console.error('[APP] Error restoring session from cookie:', error)
      router.push({ name: 'index' })
      return
    }
  }

  fetchCurrentUser()

  // A bookmark's own URL (`/app?bookmarkId=…`), which is also what a linked
  // note points at, opens it, the same way following the link in-app does.
  // It does not wait for the live connection below: without one there is none.
  const { bookmarkId } = Object.fromEntries(new URLSearchParams(window.location.search))
  if (bookmarkId) {
    listReady
      .then(() => useNoteLinks().openNote(bookmarkId))
      .catch((error) => console.error('[APP] Error opening the bookmark of the URL:', error))
  }

  try {
    await Promise.all([
      // fetchPinnedSites(),
      listReady,
      fetchUserOptions(),
      subscribeToParse(),
      checkStripeStatus(),
    ])
  } catch (error) {
    console.error("error in onMounted: ", error)
  } finally {
    log('[APP] initialFetch promises: ', performance.now() - parseOperationsStart, 'ms')
  }

  initTauriCode()
})

onBeforeUnmount(() => {
  try {
    window.removeEventListener('scroll', handleScroll)
    window.removeEventListener('dragenter', onDragEnter)
    document.removeEventListener('visibilitychange', onVisibilityChange)

    // Keep a copy of the view, and fetch it afresh when the user comes back to /app
    const { resetInitialization } = store
    if (resetInitialization) {
      resetInitialization()
    }
  } catch (error) {
    console.error('error in onBeforeUnmount: ', error)
  }
})
</script>

<style scoped>
.app-content-shell {
  transform: none;
  transform-origin: center top;
  transition: transform 220ms cubic-bezier(0.2, 0, 0, 1);
}

.app-content-shell--sheet-open {
  transform: scale(0.985);
}

@media (prefers-reduced-motion: reduce) {
  .app-content-shell {
    transition: none;
  }
}
</style>
