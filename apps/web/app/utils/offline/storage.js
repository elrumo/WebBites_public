/**
 * Where the offline library lives: IndexedDB, one database per user. The same
 * few calls are answered from memory where the browser has no IndexedDB to give
 * (some private windows) and in the tests.
 *
 * A write is one transaction over every store it touches, so a change and the
 * record that it still has to be sent are kept or lost together.
 */

/** Each store and the field its records are filed under. */
export const STORES = {
  rows: 'objectId', // bookmarks, as Parse sends them, without the heavy columns
  bodies: 'objectId', // the heavy columns: article text, drawing, recipe…
  boards: 'id',
  members: 'key', // which bookmark is on which board
  outbox: 'seq', // changes made here that the server has not taken yet
  answers: 'key', // the last answer to a few small requests, replayed offline
  meta: 'key',
}

const PREFIX = 'webbites-offline-'
const VERSION = 1

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

function openDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, VERSION)
    request.onupgradeneeded = () => {
      for (const [store, keyPath] of Object.entries(STORES)) {
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store, { keyPath })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'))
  })
}

export async function openStorage(userId) {
  try {
    const db = await openDatabase(PREFIX + userId)
    return indexedDbStorage(db)
  } catch (error) {
    console.warn('[offline] no IndexedDB, keeping the library in memory only:', error?.message || error)
    return memoryStorage()
  }
}

function indexedDbStorage(db) {
  // Another tab is deleting or upgrading the database: let it.
  db.onversionchange = () => db.close()
  const read = (store, use) => settled(use(db.transaction(store).objectStore(store)))
  return {
    persistent: true,
    all: (store) => read(store, (s) => s.getAll()),
    get: (store, key) => read(store, (s) => s.get(key)),
    /** `{ put: { store: [records] }, remove: { store: [keys] }, clear: [stores] }`, all or nothing. */
    write({ put = {}, remove = {}, clear = [] }) {
      const stores = [...new Set([...Object.keys(put), ...Object.keys(remove), ...clear])]
      if (!stores.length) return Promise.resolve()
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(stores, 'readwrite')
        transaction.oncomplete = () => resolve()
        transaction.onabort = transaction.onerror = () => reject(transaction.error || new Error('IndexedDB write failed'))
        for (const store of clear) transaction.objectStore(store).clear()
        for (const [store, keys] of Object.entries(remove)) for (const key of keys) transaction.objectStore(store).delete(key)
        for (const [store, records] of Object.entries(put)) for (const record of records) transaction.objectStore(store).put(record)
      })
    },
    close: () => db.close(),
  }
}

export function memoryStorage(initial = {}) {
  const stores = Object.fromEntries(Object.entries(STORES).map(([store, key]) =>
    [store, new Map((initial[store] || []).map((record) => [record[key], record]))]))
  const copy = (record) => (record === undefined ? undefined : structuredClone(record))
  return {
    persistent: false,
    all: async (store) => [...stores[store].values()].map(copy),
    get: async (store, key) => copy(stores[store].get(key)),
    async write({ put = {}, remove = {}, clear = [] }) {
      for (const store of clear) stores[store].clear()
      for (const [store, keys] of Object.entries(remove)) for (const key of keys) stores[store].delete(key)
      for (const [store, records] of Object.entries(put)) for (const record of records) stores[store].set(record[STORES[store]], copy(record))
    },
    close() {},
  }
}

/** Deletes what is kept for `userId`. */
export function deleteStorage(userId) {
  if (typeof indexedDB === 'undefined') return Promise.resolve()
  return settled(indexedDB.deleteDatabase(PREFIX + userId)).catch(() => {})
}
