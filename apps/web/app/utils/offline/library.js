/**
 * The bookmarks, boards and unsent changes kept on this device.
 *
 * Read from memory, written to memory and to storage at once. Rows are replaced
 * and never edited in place, so anything derived from one (its search text, its
 * references) can be kept under the row itself.
 */
import { isInLibrary } from './query'
import { referencesOf } from '../noteReferences'

/** Columns too heavy to hold for every bookmark at once. They live in `bodies`. */
export const HEAVY_COLUMNS = ['siteBody', 'drawing', 'audioTranscript', 'appListing', 'recipe', 'product']

const TEMP = 'offline'
const TEMP_PATTERN = /offline[A-Za-z0-9]{17}/g
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

export const randomId = (length = 17) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => LETTERS[byte % LETTERS.length]).join('')

/**
 * An id for something made here that the server has not seen. Unlike a Parse id
 * it can be found, and later replaced, anywhere it was written down.
 */
export const temporaryId = () => TEMP + randomId()
export const isTemporaryId = (id) => typeof id === 'string' && new RegExp(`^${TEMP_PATTERN.source}$`).test(id)
export const temporaryIdsIn = (value) => [...new Set((typeof value === 'string' ? value : JSON.stringify(value) || '').match(TEMP_PATTERN) || [])]

export const memberKey = (boardId, websiteId) => `${boardId}:${websiteId}`

export class Library {
  constructor(storage) {
    this.storage = storage
    this.rows = new Map()
    this.boards = new Map()
    this.members = new Map()
    this.outbox = new Map()
    this.meta = new Map()
    this.version = 0
    this.written = Promise.resolve()
    this.listeners = new Set()
    this.lastSeq = 0
  }

  static async open(storage) {
    const library = new Library(storage)
    await library.reload()
    return library
  }

  /** Reads everything from storage: at start, and when another tab has written. */
  async reload() {
    let stores
    let version
    // Not while something written here is on its way to storage: it would be undone.
    do {
      await this.written
      version = this.version
      stores = await Promise.all(['rows', 'boards', 'members', 'outbox', 'meta'].map((store) => this.storage.all(store)))
    } while (version !== this.version)
    const [rows, boards, members, outbox, meta] = stores
    this.rows = new Map(rows.map((row) => [row.objectId, row]))
    this.boards = new Map(boards.map((board) => [board.id, board]))
    this.members = new Map(members.map((member) => [member.key, member]))
    this.outbox = new Map(outbox.sort((a, b) => a.seq - b.seq).map((op) => [op.seq, op]))
    this.meta = new Map(meta.map(({ key, value }) => [key, value]))
    this.lastSeq = Math.max(this.lastSeq, 0, ...this.outbox.keys())
    this.changed({ reloaded: true })
  }

  onChange(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  changed(change = {}) {
    this.version++
    for (const listener of this.listeners) listener(change)
  }

  /**
   * One change, in memory and in storage: `put` and `remove` by store, `meta` as
   * `{ key: value }`. Memory first, so the screen can be redrawn without waiting.
   */
  async commit({ put = {}, remove = {}, meta = {}, clear = [] }, change = {}) {
    for (const store of clear) this[store]?.clear?.()
    for (const [store, keys] of Object.entries(remove)) for (const key of keys) this[store]?.delete?.(key)
    for (const row of put.rows || []) this.rows.set(row.objectId, row)
    for (const board of put.boards || []) this.boards.set(board.id, board)
    for (const member of put.members || []) this.members.set(member.key, member)
    if (put.outbox) {
      for (const op of put.outbox) this.outbox.set(op.seq, op)
      this.outbox = new Map([...this.outbox].sort(([a], [b]) => a - b))
    }
    const metaRecords = Object.entries(meta).map(([key, value]) => ({ key, value }))
    for (const { key, value } of metaRecords) this.meta.set(key, value)
    this.changed(change)
    const written = this.storage.write({ put: metaRecords.length ? { ...put, meta: metaRecords } : put, remove, clear })
    this.written = Promise.allSettled([this.written, written])
    await written
    this.onWritten?.()
  }

  /** Later than every other op, in every tab: tabs share the queue, not the counter. */
  nextSeq() {
    this.lastSeq = Math.max(this.lastSeq + 1, Date.now() * 1000 + Math.floor(Math.random() * 1000))
    return this.lastSeq
  }

  /** The saves queued after `seq` were sent once already, and may have arrived. */
  async markTried(seq) {
    const sent = this.ops.filter((op) => op.seq > seq && op.kind === 'create' && op.status === 'queued' && op.tries === 0)
    if (sent.length) await this.commit({ put: { outbox: sent.map((op) => ({ ...op, tries: 1 })) } })
  }

  get ops() { return [...this.outbox.values()] }
  get pending() { return this.ops.filter((op) => op.status !== 'failed') }
  get failed() { return this.ops.filter((op) => op.status === 'failed') }

  // ── Ids ─────────────────────────────────────────────────────────────

  get idMap() { return this.meta.get('idMap') || {} }

  /** The id the server gave to what was made here as `id`, once there is one. */
  realId(id) { return typeof this.idMap[id] === 'string' ? this.idMap[id] : id }

  /** `value` with every id made here that the server has since replaced, replaced. */
  resolveIds(value) {
    const ids = temporaryIdsIn(value).filter((id) => this.idMap[id])
    if (!ids.length) return value
    const isText = typeof value === 'string'
    let text = isText ? value : JSON.stringify(value)
    for (const id of ids) {
      // A picture's whole address changes, not just the id in it.
      const { from, to } = typeof this.idMap[id] === 'string' ? { from: id, to: this.idMap[id] } : this.idMap[id]
      text = text.replaceAll(from, to)
    }
    return isText ? text : JSON.parse(text)
  }

  // ── Boards ──────────────────────────────────────────────────────────

  membersOf(boardId) {
    return [...this.members.values()].filter((member) => member.boardId === boardId)
      .sort((a, b) => (a.addedAt < b.addedAt ? 1 : a.addedAt > b.addedAt ? -1 : 0))
  }

  boardsOf(websiteId) {
    const found = []
    for (const member of this.members.values()) {
      if (member.websiteId === websiteId && this.boards.has(member.boardId)) found.push(this.boards.get(member.boardId))
    }
    return found
  }

  /** What is on a board, as `{ member, row }`, first the ones added last. */
  boardRows(boardId) {
    return this.membersOf(boardId)
      .map((member) => ({ member, row: this.rows.get(member.websiteId) || member.site }))
      .filter(({ row }) => row && !row.isDeleted && row.hiddenFrom !== 'everywhere')
  }

  // ── References ──────────────────────────────────────────────────────

  /** Every bookmark that may be shown outside the trash. */
  get visibleRows() {
    if (this.visibleAt !== this.version) {
      this.visible = [...this.rows.values()].filter((row) => !row.isDeleted)
      this.visibleAt = this.version
    }
    return this.visible
  }

  get libraryRows() { return this.visibleRows.filter(isInLibrary) }

  referencesOf(id) { return referencesOf(this.rows.get(id)) }
}

/** Splits a row as Parse sent it into the light row and its heavy columns. */
export function splitRow(row) {
  const light = { ...row }
  const heavy = {}
  for (const column of HEAVY_COLUMNS) {
    if (light[column] === undefined) continue
    heavy[column] = light[column]
    delete light[column]
  }
  return { light, heavy: Object.keys(heavy).length ? heavy : null }
}
