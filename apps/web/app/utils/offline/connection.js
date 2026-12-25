/**
 * Decides who answers a request: the server, or this device.
 *
 *   online    the server. A copy of the library follows along.
 *   offline   this device. Changes go in the outbox.
 *   syncing   the server is back and the outbox is being sent. Still this
 *             device, or a list would come back without what is on its way.
 *
 * It does not trust `navigator.onLine`, which knows about the network cable and
 * not about the server: a request that finds nobody there is what turns it
 * offline, and it asks the server itself before believing it is back.
 */
import { answerKey, createLocalServer, isReplayed, OfflineError } from './localServer'
import { randomId, temporaryIdsIn } from './library'
import { pull, pullBodies, storeLive } from './mirror'
import { flush, isUnreachable } from './replay'

/** Never answered here: signing in and out, the admin area, support, and the check itself. */
const NOT_OURS = /^\/api\/(auth|authFlow|ping|admin|support|ssr|_)/
const PARSE_NOT_OURS = /^\/?(login|loginAs|logout|requestPasswordReset|verificationEmailRequest|sessions|config|health)/

const SLOW_MS = 8_000
const CHECK_MIN = 3_000
const CHECK_MAX = 60_000
const PULL_AFTER_WRITE = 5_000
const PULL_GAP = 30_000

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export class Connection {
  /**
   * @param env.api       `(call) => answer`, straight to the server
   * @param env.parse     `(method, path, data) => answer`, straight to Parse
   * @param env.probe     whether the server and Parse both answer
   * @param env.open      `(userId) => Library`
   * @param env.isOnLine  what the browser thinks; only its "no" is believed
   * @param env.exclusive `(work) => boolean`, runs `work` unless another tab is at it
   * @param env.onStatus  called when `mode`, the outbox or the progress changed
   * @param env.onChange  called with each change to the library
   * @param env.onReturn  called once the server answers again
   */
  constructor(env) {
    this.env = env
    this.mode = 'online'
    this.userId = null
    this.library = null
    this.progress = null
    this.checkDelay = CHECK_MIN
  }

  // ── Life ────────────────────────────────────────────────────────────

  start(userId) {
    if (this.userId === userId) return this.ready
    this.stop()
    this.userId = userId
    this.ready = this.open(userId).catch((error) => console.error('[offline] could not open the library:', error))
    return this.ready
  }

  async open(userId) {
    const library = await this.env.open(userId)
    if (this.userId !== userId) return
    this.library = library
    this.local = createLocalServer({ library, userId, getUser: this.env.getUser, keepFile: this.env.keepFile, text: this.env.text })
    library.onChange((change) => {
      this.env.onChange?.(change)
      this.env.onStatus?.()
    })
    if (!this.env.isOnLine()) this.setMode('offline')
    this.env.onStatus?.()
    if (this.mode === 'offline') this.checkLater()
    else if (this.hasUnsent) this.sync()
    else this.pullLater(PULL_AFTER_WRITE)
  }

  stop() {
    clearTimeout(this.checkTimer)
    clearTimeout(this.pullTimer)
    Object.assign(this, { userId: null, library: null, local: null, ready: null, mode: 'online', progress: null })
    this.env.onStatus?.()
  }

  setMode(mode) {
    if (this.mode === mode) return
    this.mode = mode
    this.env.onStatus?.()
  }

  get hasUnsent() { return Boolean(this.library?.ops.some((op) => op.status === 'queued' || op.status === 'sending')) }

  // ── Requests ────────────────────────────────────────────────────────

  /** `/api/…`: `call` is `{ method, path, query, body }`, `next(call)` asks the server. */
  async api(call, next) {
    if (!this.userId || NOT_OURS.test(call.path)) return next(call)
    const method = (call.method || 'GET').toUpperCase()
    const isForm = typeof FormData !== 'undefined' && call.body instanceof FormData
    // With an id of its own a note can be found again when the answer to its save gets lost.
    if (call.path === '/api/saveTextNote' && call.body?.noteToSave && !call.body.noteToSave.customId) {
      call = { ...call, body: { ...call.body, noteToSave: { ...call.body.noteToSave, customId: randomId() } } }
    }
    return this.answer({
      call, isRead: method === 'GET' || /\/search$/.test(call.path), canHang: isForm,
      mentions: isForm ? [call.path] : [call.path, call.body],
      resolve: () => ({ ...call, path: this.library.resolveIds(call.path), body: isForm ? call.body : this.library.resolveIds(call.body) }),
      here: () => this.local.api(call),
      next,
      after: async (answer, { path, query }) => {
        if (!isReplayed(method, path)) return
        // A response is read once: copied before whoever asked gets to it.
        const copy = answer instanceof Response ? answer.ok && answer.clone() : null
        if (copy !== false) await this.keepAnswer(answerKey(method, path, query), copy ? await copy.json() : answer)
      },
    })
  }

  /** Parse's REST API, as its SDK calls it. */
  async parse(call, next) {
    if (!this.userId || PARSE_NOT_OURS.test(call.path)) return next(call)
    const isRead = call.method === 'GET'
    return this.answer({
      call, isRead, canHang: call.path.startsWith('files/'),
      mentions: [call.path, call.data],
      resolve: () => ({ ...call, path: this.library.resolveIds(call.path), data: this.library.resolveIds(call.data) }),
      here: () => this.local.parse(call),
      next,
      after: async (answer, { method, path, data }) => {
        if (isRead && path === `classes/_User/${this.userId}`) await this.keepAnswer(answerKey('PARSE', `users/${this.userId}`), answer)
        const [, id] = path.match(/^classes\/websites\/([A-Za-z0-9]+)$/) || []
        if (id && method === 'PUT') await this.local?.written(id, data, answer?.updatedAt)
      },
    })
  }

  async answer({ call, isRead, canHang, mentions, resolve, here, next, after }) {
    if (this.mode !== 'online') {
      await this.ready
      if (this.mode !== 'online' && this.local) return this.answerHere(here)
    }
    if (temporaryIdsIn(mentions).length) {
      await this.ready
      if (this.library) {
        call = resolve()
        // Still not on the server: whatever this does to it has to wait in line.
        if (temporaryIdsIn([call.path, call.body ?? call.data]).length) {
          return this.answerHere(here).finally(() => { if (!isRead) this.sync() })
        }
      }
    }
    try {
      const answer = await (canHang ? next(call) : this.orOutage(next(call)))
      after(answer, call).catch((error) => console.warn('[offline] could not keep a copy:', error))
      if (!isRead) this.pullLater(PULL_AFTER_WRITE)
      return answer
    } catch (error) {
      if (!isUnreachable(error)) throw error
      await this.ready
      if (!this.local) throw error
      this.lost()
      // It may have arrived all the same. Marked as tried, it is looked for before it is sent again.
      const before = this.library.lastSeq
      return this.answerHere(here, error).finally(() => this.library?.markTried(before))
    }
  }

  async answerHere(here, cause) {
    try {
      return await here()
    } catch (error) {
      throw error instanceof OfflineError && cause ? Object.assign(error, { cause }) : error
    }
  }

  /** A connection can be there and carry nothing. A slow answer is waited for only while the server is. */
  async orOutage(request) {
    let isDone = false
    const outage = wait(this.env.slowMs ?? SLOW_MS).then(async () => {
      while (!isDone) {
        if (!(await this.env.probe())) throw new OfflineError(this.env.text?.('needs_connection'))
        await wait(this.env.slowMs ?? SLOW_MS)
      }
    })
    outage.catch(() => {})
    return Promise.race([request, outage.then(() => request)]).finally(() => { isDone = true })
  }

  async keepAnswer(key, body) {
    // The first ones come in while the library is still being opened.
    await this.ready
    await this.library?.storage.write({ put: { answers: [{ key, body, at: Date.now() }] } })
  }

  // ── Going away and coming back ──────────────────────────────────────

  /** Nobody answered. */
  lost() {
    if (!this.userId || this.mode === 'offline') return
    this.setMode('offline')
    this.checkLater()
  }

  checkLater() {
    clearTimeout(this.checkTimer)
    this.checkTimer = setTimeout(() => this.check(), this.checkDelay)
    this.checkDelay = Math.min(this.checkDelay * 2, CHECK_MAX)
  }

  /** Asks the server whether it is there, and goes back to it if so. */
  check() {
    if (!this.userId) return
    this.checking ||= (async () => {
      if (this.env.isOnLine() && await this.env.probe()) {
        if (this.mode === 'offline') await this.sync()
      } else {
        this.setMode('offline')
        this.checkLater()
      }
    })().finally(() => { this.checking = null })
    return this.checking
  }

  /** Sends what is waiting, then goes online. */
  sync() {
    this.syncing ||= this.send().finally(() => { this.syncing = null })
    return this.syncing
  }

  async send() {
    await this.ready
    const { library, userId } = this
    if (!library) return
    const wasAway = this.mode !== 'online'
    if (this.hasUnsent) this.setMode('syncing')

    let retry = 0
    while (this.library === library) {
      let stopped = null
      const isMine = await this.env.exclusive(async () => {
        // Another tab may have sent some of it, or queued more, since.
        await library.reload()
        const result = await flush(library, { ...this.env, userId, api: this.env.api, parse: this.env.parse, upload: this.env.upload })
        stopped = result.stopped || null
      })
      if (this.library !== library) return
      if (isMine && stopped === 'offline') {
        this.setMode('offline')
        return this.checkLater()
      }
      if (stopped === 'signed-out') break
      // Nothing left that can go, or only saves the server has yet to finish.
      if (isMine && !stopped && !library.ops.some((op) => op.status === 'queued' && !op.needs?.length)) break
      if (isMine && stopped === 'waiting' && !this.hasUnsent) break
      if (!this.hasUnsent) break
      await wait(Math.min(1000 * 2 ** retry++, 15_000))
      if (!isMine) await library.reload()
    }

    this.checkDelay = CHECK_MIN
    this.setMode('online')
    if (wasAway) this.env.onReturn?.()
    this.pullLater(wasAway ? 500 : PULL_AFTER_WRITE)
    // Saves the server has accepted and not finished: seen when they arrive, or asked for again.
    if (library.ops.some((op) => op.status === 'sent')) setTimeout(() => this.mode === 'online' && this.sync(), 15_000)
  }

  // ── The copy ────────────────────────────────────────────────────────

  /** Brings the copy up to date `delay` from now, and not more often than every half minute. */
  pullLater(delay = 0) {
    if (!this.library || this.pullTimer) return
    const gap = (this.pulledAt || 0) + PULL_GAP - Date.now()
    this.pullTimer = setTimeout(() => {
      this.pullTimer = null
      this.pull()
    }, Math.max(delay, gap))
  }

  pull({ full = false } = {}) {
    this.pulling ||= (async () => {
      const { library, userId } = this
      if (!library || this.mode !== 'online') return
      try {
        await this.env.exclusive(async () => {
          const deps = { api: this.env.api, parse: this.env.parse, userId, onProgress: (value) => { this.progress = value; this.env.onStatus?.() } }
          await library.reload()
          await pull(library, deps, { full })
          this.progress = null
          this.env.onStatus?.()
          this.env.onPulled?.()
          await pullBodies(library, { ...deps, hasRoom: this.env.hasRoom, isStopped: () => this.library !== library || this.mode !== 'online' })
        })
        this.pulledAt = Date.now()
      } catch (error) {
        this.progress = null
        this.env.onStatus?.()
        if (isUnreachable(error)) this.lost()
        else console.warn('[offline] could not copy the library:', error)
      }
    })().finally(() => { this.pulling = null })
    return this.pulling
  }

  /** What a live update brought. */
  async live(row, missing) {
    if (this.library) await storeLive(this.library, row, missing)
  }

  async retry(seqs) {
    await this.library.commit({ put: { outbox: this.library.failed.filter((op) => seqs.includes(op.seq)).map(({ error, code, ...op }) => ({ ...op, status: 'queued' })) } })
    await this.check()
    if (this.mode === 'online') await this.sync()
  }
}
