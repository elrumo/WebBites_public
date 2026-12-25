/*
 * Opens the app without a connection. What is in it (bookmarks, notes, changes
 * to send) is the page's business and lives in IndexedDB; this file only keeps
 *
 *   the app   every script and style of the current build, its icons, and a page
 *             with nobody's data on it, all listed by /offline-files.json
 *   pictures  of the newest bookmarks, and files waiting to be uploaded
 *
 * With a connection it stays out of the way: pages and /api always come from the
 * network, and only files whose name changes with their content come from here.
 */
const APP = 'wb-app-v1'
const IMAGES = 'wb-images-v2'
const FILES = 'wb-offline-files'
const SHELL = '/__offline-shell'
const LIST = '/offline-files.json'
const NO_CORS = '/__no-cors-hosts'

const MAX_IMAGES = 1500
const NAVIGATION_TIMEOUT = 5000

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const mine = [APP, IMAGES, FILES]
    for (const name of await caches.keys()) if (name.startsWith('wb-') && !mine.includes(name)) await caches.delete(name)
    await self.clients.claim()
  })())
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'prepare') event.waitUntil(prepare(event.data))
  if (event.data?.type === 'forget') event.waitUntil(caches.delete(IMAGES))
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  const isOurs = url.origin === location.origin

  if (request.mode === 'navigate') {
    if (isOurs && !url.pathname.startsWith('/api/')) event.respondWith(openPage(event, url))
    return
  }
  if (isOurs && url.pathname.startsWith('/offline-file/')) {
    event.respondWith(caches.match(url.href).then((kept) => kept || new Response(null, { status: 404 })))
  } else if (isOurs && /^\/(_nuxt|_i18n|_fonts)\//.test(url.pathname)) {
    event.respondWith(keptOrFetched(request, APP))
  } else if (isOurs && url.pathname.startsWith('/api/_nuxt_icon/')) {
    event.respondWith(fetch(request).catch(() => iconsFor(url)))
  } else if (request.destination === 'image' || /\.(png|jpe?g|webp|avif|gif|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(picture(request, isOurs))
  }
})

/** The page from the server, or without one the empty page, which then shows what is on this device. */
async function openPage(event, url) {
  const shell = () => caches.match(SHELL)
  // The landing page is no use offline, and opens the app for anyone signed in anyway.
  const offline = async () => {
    const page = await shell()
    if (!page) return null
    return url.pathname === '/' ? Response.redirect('/app', 302) : page
  }
  const network = fetch(event.request)
  try {
    const first = await Promise.race([network, new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT))])
    // Slow is not gone, unless there is something to show meanwhile.
    const response = first || await offline() || await network
    if ([502, 503, 504].includes(response.status)) return await offline() || response
    return response
  } catch (error) {
    const page = await offline()
    if (page) return page
    throw error
  }
}

async function keptOrFetched(request, name) {
  const kept = await caches.match(request.url)
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok) caches.open(name).then((cache) => cache.put(request.url, response.clone())).catch(() => {})
  return response
}

/** A kept picture, or the network's. Only our own are kept on the way; `prepare` gets the others. */
async function picture(request, isOurs) {
  const kept = await caches.match(request.url)
  if (kept) return kept
  const response = await fetch(request)
  if (isOurs && response.ok) {
    const copy = response.clone()
    caches.open(IMAGES).then((cache) => cache.put(request.url, copy)).catch(() => {})
  }
  return response
}

/** What `/api/_nuxt_icon/tabler.json?icons=a,b` would say, from the icons of this build. */
async function iconsFor(url) {
  const collection = url.pathname.split('/').pop().replace(/\.json$/, '')
  const kept = await caches.match(LIST)
  const set = kept && (await kept.json()).icons[collection]
  if (!set) return Response.error()
  const names = (url.searchParams.get('icons') || '').split(',').filter((name) => set.icons[name])
  return Response.json({ ...set, icons: Object.fromEntries(names.map((name) => [name, set.icons[name]])) })
}

async function inParallel(items, size, work) {
  const queue = [...items]
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) await work(queue.shift())
  }))
}

async function prepare({ seen, images }) {
  await prepareApp(seen).catch((error) => console.warn('[sw] could not keep the app:', error))
  await prepareImages(images).catch((error) => console.warn('[sw] could not keep the pictures:', error))
}

let preparing = null
function prepareApp(seen) {
  preparing ||= (async () => {
    const cache = await caches.open(APP)
    const response = await fetch(LIST, { cache: 'no-cache' })
    if (!response.ok) return
    const list = await response.clone().json()
    const old = await cache.match(LIST).then((kept) => kept?.json())
    const has = new Set((await cache.keys()).map(({ url }) => new URL(url).pathname))

    await inParallel(list.files.filter((file) => !has.has(file)), 6, async (file) => {
      const answer = await fetch(file)
      if (!answer.ok) throw new Error(`${file}: ${answer.status}`)
      await cache.put(file, answer)
    })
    // Fonts and messages the page has loaded: which ones depends on the language.
    await inParallel(seen.filter((url) => !has.has(new URL(url).pathname)), 4, async (url) => {
      const answer = await fetch(url).catch(() => null)
      if (answer?.ok) await cache.put(url, answer)
    })

    if (old?.version !== list.version || !has.has(SHELL)) {
      // The same page for everyone: it is not rendered on the server (`routeRules`), so nobody is in it.
      const page = await fetch('/offline-app', { credentials: 'omit', cache: 'no-store' })
      const html = page.ok && !page.redirected ? await page.text() : ''
      const scripts = html.match(/\/_nuxt\/[\w.-]+\.(js|css)/g) || []
      // Halfway through a deployment it can be the page of the other build.
      if (!scripts.length || !scripts.every((script) => list.files.includes(script))) return
      await cache.put(SHELL, new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }))
      await cache.put(LIST, response)
      // Pages still open on the build before this one may ask for its files.
      const wanted = new Set([...list.files, ...(old?.files || []), SHELL, LIST])
      for (const { url } of await cache.keys()) {
        const { pathname } = new URL(url)
        if (/^\/_nuxt\/.*\.(js|css)$/.test(pathname) && !wanted.has(pathname)) await cache.delete(url)
      }
    }
  })().finally(() => { preparing = null })
  return preparing
}

async function prepareImages(images) {
  const cache = await caches.open(IMAGES)
  const has = new Set((await cache.keys()).map(({ url }) => url))
  // Hosts that let no script read their pictures. Kept without reading, one can count as 7 MB of storage.
  const refusing = new Set(await cache.match(NO_CORS).then((kept) => kept?.json()) || [])
  const wanted = images.map((url) => new URL(url, location.origin)).filter((url) => !has.has(url.href) && !refusing.has(url.host))
  await inParallel(wanted, 4, async (url) => {
    if (refusing.has(url.host)) return
    try {
      const answer = await fetch(url.href, { mode: 'cors', credentials: url.origin === location.origin ? 'same-origin' : 'omit' })
      if (answer.ok && Number(answer.headers.get('content-length') || 0) < 5e6) await cache.put(url.href, answer)
    } catch {
      if (navigator.onLine) refusing.add(url.host)
    }
  })
  await cache.put(NO_CORS, Response.json([...refusing]))
  const kept = await cache.keys()
  for (const request of kept.slice(0, Math.max(0, kept.length - MAX_IMAGES))) await cache.delete(request)
}
