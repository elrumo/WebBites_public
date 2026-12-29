import { computed, shallowRef } from 'vue'
import Parse from 'parse'
import { bookmarkImageSources } from '~/composables/useBookmarkImages'
import { Connection } from '~/utils/offline/connection'
import { Library, isTemporaryId, temporaryId } from '~/utils/offline/library'
import { OfflineError } from '~/utils/offline/localServer'
import { deleteStorage, openStorage } from '~/utils/offline/storage'

/**
 * Working without a connection. `plugins/offline.client.js` sends the app's
 * requests through here; `utils/offline/connection.js` decides who answers them.
 *
 * One per page, on purpose: every component sees the same library.
 */
const FILES = 'wb-offline-files'
const FILES_PATH = '/offline-file/'
/** Pictures of this many bookmarks, the newest, are kept for offline. */
const KEPT_IMAGES = 600

// Counts up with every change. The library is far too big to make reactive.
const version = shallowRef(0)
const status = shallowRef({ mode: 'online', ops: [], progress: null, syncedAt: null, isReady: false })
const listeners = new Set()

let real = null // the functions that ask the server
let translate = (key) => key
let channel = null
let scheduled = false

function publish() {
  if (scheduled) return
  scheduled = true
  // One redraw for a burst of changes.
  queueMicrotask(() => {
    scheduled = false
    const { library } = connection
    status.value = {
      mode: connection.mode, ops: library?.ops ?? [], progress: connection.progress,
      syncedAt: library?.meta.get('syncedAt') ?? null, isReady: Boolean(library?.meta.get('complete')),
    }
    version.value++
  })
}

const hasCaches = () => typeof caches !== 'undefined'

/** Keeps a file until it can be uploaded, at an address the service worker answers. */
async function keepFile(blob, id = temporaryId()) {
  if (!hasCaches() || !navigator.serviceWorker?.controller) throw new OfflineError(translate('offline.needs_connection'))
  const url = `${location.origin}${FILES_PATH}${id}`
  const cache = await caches.open(FILES)
  await cache.put(url, new Response(blob, { headers: { 'content-type': blob.type || 'application/octet-stream' } }))
  return url
}

async function upload(op) {
  const kept = hasCaches() && await caches.match(op.url)
  if (!kept) throw Object.assign(new Error('The file is no longer on this device'), { statusCode: 410 })
  const base64 = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error)
    reader.onload = () => resolve(String(reader.result).split(',')[1])
    kept.blob().then((blob) => reader.readAsDataURL(blob), reject)
  })
  const { url } = await real.parse({ method: 'POST', path: `files/${encodeURIComponent(op.name)}`, data: { base64, _ContentType: op.contentType } })
  return url
}

function toForm(entries) {
  const form = new FormData()
  for (const [key, value, name] of entries) name ? form.append(key, value, name) : form.append(key, value)
  return form
}

async function probe() {
  const signal = AbortSignal.timeout(6_000)
  try {
    const parseUrl = Parse.serverURL.replace(/\/$/, '')
    const [site, parse] = await Promise.all([
      real.ask(`/api/ping?${Date.now()}`, { signal, cache: 'no-store' }),
      // Behind a proxy that adds no CORS headers there the answer cannot be read, but it is an answer.
      fetch(`${parseUrl}/health`, { signal, cache: 'no-store' }).catch(() => fetch(`${parseUrl}/health`, { signal, cache: 'no-store', mode: 'no-cors' })),
    ])
    return site.ok && (parse.type === 'opaque' || parse.status < 500)
  } catch {
    return false
  }
}

/** One tab at a time sends and copies. False when another one is at it. */
async function exclusive(work) {
  if (!navigator.locks) {
    await work()
    return true
  }
  return navigator.locks.request(`webbites-offline-${connection.userId}`, { ifAvailable: true }, async (lock) => {
    if (lock) await work()
    return Boolean(lock)
  })
}

/** Article texts stop well before the browser starts throwing things away. */
async function hasRoom() {
  try {
    const { usage = 0, quota = 0 } = await navigator.storage.estimate()
    return quota - usage > 200 * 2 ** 20 && usage < quota * 0.6
  } catch {
    return true
  }
}

async function open(userId) {
  const library = await Library.open(await openStorage(userId))
  channel?.close()
  channel = null
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(`webbites-offline-${userId}`)
    let announce = null
    let reload = null
    library.onWritten = () => {
      announce ||= setTimeout(() => {
        announce = null
        channel?.postMessage('changed')
      }, 300)
    }
    channel.onmessage = () => {
      reload ||= setTimeout(() => {
        reload = null
        library.reload()
      }, 100)
    }
  }
  forgetFiles(library)
  // Asked quietly: browsers decide from how the site is used, or ask the user once (Firefox).
  if (library.rows.size) navigator.storage?.persist?.().catch(() => {})
  return library
}

/** Files nothing mentions any more. */
async function forgetFiles(library) {
  if (!hasCaches() || !(await caches.has(FILES))) return
  const cache = await caches.open(FILES)
  const wanted = JSON.stringify([...library.rows.values(), ...library.ops.map(({ request, ...op }) => ({ ...op, body: request?.body, form: request?.form?.map(([, value]) => (typeof value === 'string' ? value : '')) }))])
  for (const { url } of await cache.keys()) if (!wanted.includes(url)) await cache.delete(url)
}

/** Has the service worker keep the app itself, and the pictures of the newest bookmarks. */
async function prepare() {
  const worker = navigator.serviceWorker?.controller
  if (!worker || !connection.library) return
  const seen = performance.getEntriesByType('resource').map(({ name }) => name)
    .filter((url) => url.startsWith(`${location.origin}/_`) || /\.woff2(\?|$)/.test(url))
  const images = connection.library.visibleRows
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, KEPT_IMAGES)
    .flatMap((row) => [bookmarkImageSources(row)[0]?.[1], row.siteLogo])
    .filter((url) => typeof url === 'string' && /^(https?:)?\//.test(url))
  worker.postMessage({ type: 'prepare', seen, images: [...new Set(images)] })
}

/** Not in dev: a worker that keeps files fights with hot reloading. */
function registerWorker() {
  if (import.meta.dev || !window.isSecureContext || !navigator.serviceWorker || registerWorker.isDone) return
  registerWorker.isDone = true
  navigator.serviceWorker.addEventListener('controllerchange', prepare)
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
    .catch((error) => console.warn('[offline] no service worker:', error))
}

const connection = new Connection({
  api: ({ method, path, query, body, form }) => real.api({ method, path, query, body: form ? toForm(form) : body }),
  parse: (method, path, data = {}) => real.parse({ method, path, data }),
  probe, upload, keepFile, open, exclusive, hasRoom,
  isOnLine: () => navigator.onLine !== false,
  getUser: () => {
    const user = Parse.User.current()
    return user && { ...user._toFullJSON([]), sessionToken: user.getSessionToken() }
  },
  text: (key) => translate(`offline.${key}`),
  onStatus: publish,
  onChange: (change) => {
    if (change.added || change.updated || change.renamed) for (const listener of listeners) listener(change)
  },
  onReturn: () => { for (const listener of listeners) listener({ returned: true }) },
  onPulled: () => prepare(),
})

export function useOffline() {
  const mode = computed(() => status.value.mode)
  const pending = computed(() => status.value.ops.filter((op) => op.status !== 'failed'))
  const failed = computed(() => status.value.ops.filter((op) => op.status === 'failed'))

  return {
    connection,
    mode,
    /** Whether this device is answering for the server. */
    isOffline: computed(() => status.value.mode === 'offline'),
    pending,
    failed,
    progress: computed(() => status.value.progress),
    syncedAt: computed(() => status.value.syncedAt),
    isReady: computed(() => status.value.isReady),
    /** The library, read again by whoever calls this whenever it changes. Null until it is open. */
    library: computed(() => (version.value, status.value) && connection.library),
    version,

    /** `{ ask, api, parse }`: `fetch` and the two APIs as they reach the server. And the words for what cannot be done. */
    setup(functions, words) {
      real = functions
      translate = words
    },
    start(userId) {
      registerWorker()
      return connection.start(userId)
    },
    /**
     * `forget`: signing out for good. Without it a session that merely ended loses nothing.
     * Call it before Parse signs out: a page that never started the copy has to ask whose it is.
     */
    async stop({ forget = false } = {}) {
      const userId = connection.userId || Parse.User.current()?.id
      connection.stop()
      channel?.close()
      channel = null
      if (!forget || !userId) return
      await deleteStorage(userId)
      if (hasCaches()) await caches.delete(FILES)
      navigator.serviceWorker?.controller?.postMessage({ type: 'forget' })
    },
    listen(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    prepare,
    async retry(op) { await connection.retry(op ? [op.seq] : connection.library.failed.map(({ seq }) => seq)) },
    /** Gives up on a change the server refused, and shows what the server has. */
    async discard(op) {
      const { library } = connection
      const made = isTemporaryId(op.id)
      const isAbout = (other) => made && (other.id === op.id || other.needs?.includes(op.id))
      await library.commit({ remove: {
        outbox: library.ops.filter((other) => other.seq === op.seq || isAbout(other)).map(({ seq }) => seq),
        ...(made ? { rows: [op.id], bodies: [op.id], boards: [op.id], members: [...library.members.values()].filter((member) => member.websiteId === op.id || member.boardId === op.id).map(({ key }) => key) } : {}),
      }, meta: { boardStamps: {} } }, { removed: made ? op.id : null })
      if (made || connection.mode !== 'online') return
      const { results: [row] = [] } = op.kind === 'update' ? await real.parse({ method: 'GET', path: 'classes/websites', data: { where: { objectId: op.id }, limit: 1 } }) : {}
      if (row) await connection.live(row)
      await connection.pull()
      for (const listener of listeners) listener({ returned: true })
    },
    makeCopy: () => connection.pull({ full: true }),
  }
}
