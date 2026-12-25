/**
 * Sends the outbox once the server is back, in order, one change at a time.
 *
 * Three things can have happened meanwhile. The bookmark changed elsewhere too:
 * notes and tags are merged, any other column takes the later write, ours. The
 * server refuses a change: it is set aside for the user to look at, and the rest
 * goes on. The connection drops again: everything unsent stays where it was.
 */
import { mergeTags, mergeText, mergeTextNote } from '../noteMerge'
import { isTemporaryId, memberKey, temporaryIdsIn } from './library'
import { queueUpdate, together } from './outbox'

/** A refusal by a server that is there but busy is tried again this often. */
const MAX_TRIES = 5
/** How long to wait between looks for a bookmark the save queue is still writing. */
const LOOKS = [500, 1000, 2000, 4000, 8000]
/** After this, a save the server accepted but never finished counts as failed. */
const GIVE_UP_MS = 15 * 60_000

export const statusOf = (error) => Number(error?.statusCode ?? error?.status ?? error?.response?.status) || 0

/** Whether a request failed because no server was there to answer it. */
export function isUnreachable(error) {
  if (!error || error.offline) return Boolean(error?.offline)
  if (error.name === 'AbortError' || error.cause?.name === 'AbortError') return false
  const status = statusOf(error)
  if ([502, 503, 504, 521, 522, 523, 530].includes(status)) return true
  // Parse's own errors have a number: 100 is "could not connect", the others came
  // from the server. Its SDK passes on a failed `fetch` as one without.
  if (typeof error.code === 'number' && error.name !== 'TimeoutError') return error.code === 100
  return status === 0 && (['FetchError', 'TimeoutError'].includes(error.name) || error instanceof TypeError || 'code' in error)
}

const isSignedOut = (error) => statusOf(error) === 401 || error?.code === 209
const isBusy = (error) => error?.busy || error?.code === 155 || [408, 425, 429].includes(statusOf(error)) || statusOf(error) >= 500
const messageOf = (error) => String(error?.data?.statusMessage || error?.data?.message || error?.statusMessage || error?.message || error || '')

/** An op with every id the server has replaced, replaced. Files in a form stay as they are. */
export function resolveOp(library, op) {
  const { base, request, blob, ...rest } = op
  const resolved = library.resolveIds(rest)
  if (base !== undefined) resolved.base = base // what the server has, old ids and all
  if (request) {
    const { form, ...plain } = request
    resolved.request = library.resolveIds(plain)
    if (form) resolved.request.form = form.map(([key, value, name]) => [key, typeof value === 'string' ? library.resolveIds(value) : value, name])
  }
  if (op.needs) resolved.needs = resolved.needs.filter(isTemporaryId)
  return resolved
}

/**
 * The server has what was made here as `op.id`, under `to`: its id, or for a
 * picture `{ from, to }`, its two addresses. Everything here that says `op.id`
 * says `to` from now on, and notes that went out with the old id are corrected.
 */
export async function adopt(library, op, to, row = null) {
  const from = op.id
  const id = typeof to === 'string' ? to : null
  library.meta.set('idMap', { ...library.idMap, [from]: to })
  const fixed = (value) => library.resolveIds(value)

  const put = { rows: [], bodies: [], boards: [], members: [], outbox: [] }
  const remove = { rows: [], bodies: [], boards: [], members: [], outbox: [op.seq] }
  const extra = []

  for (const other of library.ops) {
    if (other.seq === op.seq) continue
    const next = resolveOp(library, other)
    if (JSON.stringify(next) !== JSON.stringify(other)) put.outbox.push(next)
  }

  const isUnsent = (rowId) => library.ops.some((other) => other.id === rowId && other.kind === 'create' && other.status === 'queued')
  for (const local of library.rows.values()) {
    if (!temporaryIdsIn(local).includes(from)) continue
    if (local.objectId === from) {
      // The server's row says it all when there is one; ours still shows pictures kept here.
      const merged = overlay(library, { ...(row || fixed(local)), objectId: id }, from)
      if (merged) put.rows.push(merged)
      remove.rows.push(from)
      const body = await library.storage.get('bodies', from)
      if (body) put.bodies.push({ ...fixed(body), objectId: id })
      remove.bodies.push(from)
      continue
    }
    const next = fixed(local)
    put.rows.push(next)
    const stale = ['textNote', 'siteNotes', 'images', 'OGImage'].filter((column) => local[column] !== undefined && JSON.stringify(local[column]) !== JSON.stringify(next[column]))
    const queued = library.ops.find((other) => other.id === local.objectId && other.kind === 'update')
    const unsaid = stale.filter((column) => !queued || !(column in queued.fields))
    if (unsaid.length && !isUnsent(local.objectId)) {
      extra.push(queueUpdate(library, {
        id: local.objectId, title: op.title, type: local.type,
        fields: Object.fromEntries(unsaid.map((column) => [column, next[column]])),
        base: Object.fromEntries(unsaid.map((column) => [column, local[column]])),
      }))
      // That op replaces the queued one, which is about to be rewritten itself.
      if (queued) put.outbox = put.outbox.filter((other) => other.seq !== queued.seq)
    }
  }
  for (const board of library.boards.values()) {
    if (!temporaryIdsIn(board).includes(from)) continue
    put.boards.push(fixed(board))
    if (board.id === from) remove.boards.push(from)
  }
  for (const member of library.members.values()) {
    if (member.websiteId !== from && member.boardId !== from) continue
    remove.members.push(member.key)
    const next = fixed(member)
    put.members.push({ ...next, key: memberKey(next.boardId, next.websiteId) })
  }

  await library.commit(together({ put, remove, meta: { idMap: library.idMap } }, ...extra), { renamed: { from, to } })
}

/**
 * A row as the server sent it, with what is still waiting to be sent on top.
 * Null when that takes it off this device. `localId` is the id it has in the outbox.
 */
export function overlay(library, row, localId = row.objectId) {
  let next = row
  for (const op of library.ops) {
    if (op.status === 'failed') continue
    if (op.kind === 'update' && (op.id === localId || op.id === row.objectId)) {
      next = { ...next }
      for (const [column, value] of Object.entries(op.fields)) {
        if (value?.__op) delete next[column]
        else next[column] = value
      }
    }
    const { path, body } = op.request || {}
    const ids = Array.isArray(body?.data) ? body.data : body?.ids
    if (op.kind !== 'request' || !Array.isArray(ids) || !(ids.includes(localId) || ids.includes(row.objectId))) continue
    if (body.topic === 'batch-delete') next = { ...next, isDeleted: true, deletedAt: next.deletedAt || { __type: 'Date', iso: op.at } }
    else if (path === '/api/v1/bookmarks/restore') { const { isDeleted, deletedAt, ...rest } = next; next = rest }
    else if (path === '/api/v1/bookmarks/visibility') next = { ...next, hiddenFrom: body.hiddenFrom }
  }
  return ['everywhere', 'board'].includes(next.hiddenFrom) ? null : next
}

/** Three-way: what `fields` changed since `base`, on top of what the server has now. */
export function mergeFields(fields, base, server) {
  const merged = {}
  for (const [column, value] of Object.entries(fields)) {
    if (column === 'tags' && Array.isArray(value)) merged.tags = mergeTags(base?.tags || [], value, server.tags || [])
    else if (column === 'textNote' && typeof value === 'string') merged.textNote = mergeTextNote(base?.textNote || '', value, server.textNote || '').merged ?? value
    else if (column === 'siteNotes' && typeof value === 'string') merged.siteNotes = mergeText(base?.siteNotes || '', value, server.siteNotes || '').merged ?? value
    else merged[column] = value
  }
  return merged
}

/**
 * @param deps.api     `({ method, path, body }) => answer`, the real server
 * @param deps.parse   `(method, path, data) => answer`, the real Parse
 * @param deps.upload  `(op) => url` of a picture kept in the browser
 * @param deps.sleep   for the tests
 * @returns `{ sent, stopped }`; `stopped` is why it ended early: 'offline',
 *   'signed-out', 'busy' or 'waiting' (for the server to finish a save)
 */
export async function flush(library, deps) {
  const { sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = deps
  let sent = 0

  const update = (op, change) => library.ops.some(({ seq }) => seq === op.seq) && library.commit({ put: { outbox: [{ ...op, ...change }] } })
  const isUnresolved = (id) => isTemporaryId(id) && !library.idMap[id]
  const makerOf = (id) => library.ops.find((op) => op.id === id && (op.kind === 'create' || op.kind === 'file'))

  // The tab that was sending these is gone. They may have arrived.
  const interrupted = library.ops.filter((op) => op.status === 'sending')
  if (interrupted.length) await library.commit({ put: { outbox: interrupted.map((op) => ({ ...op, status: 'queued', tries: op.tries + 1 })) } })

  async function findByCustomIds(customIds) {
    const { results = [] } = await deps.parse('GET', 'classes/websites', {
      where: { user: { __type: 'Pointer', className: '_User', objectId: deps.userId }, customId: { $in: customIds } },
      limit: customIds.length * 2, excludeKeys: 'siteBody,siteHtmlFile,siteBodyFile,drawing,audioTranscript',
    })
    return results
  }

  /** Links and files are written by a queue on the server: find what it made of them. */
  async function lookForSent(delays) {
    for (const delay of delays) {
      const waiting = library.ops.filter((op) => op.status === 'sent')
      if (!waiting.length) return
      if (delay) await sleep(delay)
      const rows = await findByCustomIds(waiting.map((op) => op.customId))
      for (const op of waiting) {
        const row = rows.find((found) => found.customId === op.customId)
        if (row) await adopt(library, op, row.objectId, row)
        else if (Date.now() - new Date(op.sentAt).getTime() > GIVE_UP_MS) await update(op, { status: 'failed', error: 'timeout' })
      }
    }
  }

  async function create(op) {
    // Tried before: the answer may be all that got lost.
    if (op.tries > 0) {
      if (op.type === 'board') {
        const { boards = [] } = await deps.api({ method: 'GET', path: '/api/v1/boards?limit=500' })
        const { name, kind = 'board' } = op.request.body
        const made = boards.find((board) => board.name === String(name).trim() && board.kind === kind && !library.boards.has(board.id) && board.createdAt >= op.at)
        if (made) return adopt(library, op, made.id)
      } else if (op.customId) {
        const [row] = await findByCustomIds([op.customId])
        if (row) return adopt(library, op, row.objectId, row)
      }
    }
    const { path } = op.request
    const answer = op.request.parse ? await deps.parse(op.request.method, path, op.request.body) : await deps.api(op.request)
    const problem = answer?.error || answer?.data?.error
    if (problem || answer?.success === false) {
      // These routes answer 200 whatever happened; the message is all there is.
      throw Object.assign(new Error(messageOf(problem) || 'refused'), { statusCode: statusOf(problem) || 0, busy: path === '/api/qstash', refused: true, data: problem?.data })
    }
    const id = answer?.savedNoteId?.websiteId || answer?.websiteId || answer?.board?.id || answer?.objectId || (path === '/api/saveRecipe' && answer?.id)
    if (id) return adopt(library, op, id)
    if (path === '/api/saveTextNote') throw Object.assign(new Error(messageOf(answer?.savedNoteId?.error) || 'refused'), { refused: true })
    return update(op, { status: 'sent', sentAt: new Date().toISOString() })
  }

  async function updateBookmark(op) {
    const path = `classes/websites/${op.id}`
    let server
    try {
      server = await deps.parse('GET', path, { keys: Object.keys(op.fields).join(',') })
    } catch (error) {
      if (error?.code !== 101 || typeof op.fields.textNote !== 'string') throw error
      // Purged on another device while it was being written here: the words are worth more than the row.
      const answer = await deps.api({ method: 'POST', path: '/api/saveTextNote', body: { noteToSave: { textNote: op.fields.textNote, tags: op.fields.tags || library.rows.get(op.id)?.tags || [], savedFrom: 'website', customId: `again${op.seq}` } } })
      if (!answer?.savedNoteId?.websiteId) throw error
      return library.commit({ remove: { outbox: [op.seq], rows: [op.id] } })
    }
    const fields = mergeFields(op.fields, op.base, server)
    const { updatedAt } = await deps.parse('PUT', path, fields)

    // Written here again while this was on its way: that edit is still to be sent, and is what shows.
    const newer = library.ops.find((other) => other.kind === 'update' && other.id === op.id && other.seq !== op.seq)
    const local = library.rows.get(op.id)
    const shown = Object.fromEntries(Object.entries(fields).filter(([column, value]) => !value?.__op && !(newer && column in newer.fields)))
    for (const column of ['siteBody', 'drawing', 'recipe', 'audioTranscript', 'appListing', 'product']) delete shown[column]
    const row = local && { ...local, ...shown, updatedAt: updatedAt || local.updatedAt }
    return library.commit({ put: row ? { rows: [row] } : {}, remove: { outbox: [op.seq] } }, row ? { updated: [row] } : {})
  }

  async function send(op) {
    switch (op.kind) {
      case 'create': return create(op)
      case 'file': return adopt(library, op, { from: op.url, to: await deps.upload(op) })
      case 'update': return updateBookmark(op)
      case 'put': await deps.parse('PUT', op.path, op.fields); break
      case 'request': {
        const answer = await deps.api(op.request).catch((error) => {
          // Already gone, which is what was wanted.
          if (op.request.method === 'DELETE' && statusOf(error) === 404) return null
          throw error
        })
        if (answer?.success === false || answer?.error) throw Object.assign(new Error(messageOf(answer.error) || 'refused'), { busy: op.request.path === '/api/qstash' })
      }
    }
    return library.commit({ remove: { outbox: [op.seq] } })
  }

  for (;;) {
    const orphans = library.ops.filter((op) => op.status === 'queued' && op.needs?.some((id) => isUnresolved(id) && !makerOf(id)))
    if (orphans.length) await library.commit({ remove: { outbox: orphans.map((op) => op.seq) } })

    const next = library.ops.find((op) => op.status === 'queued' && !op.needs?.some(isUnresolved))
    if (!next) {
      const isHeldUp = library.ops.some((op) => op.status === 'queued' && op.needs?.some((id) => isUnresolved(id) && makerOf(id)?.status === 'sent'))
      const before = library.ops.filter((op) => op.status === 'sent').length
      if (!before) return { sent }
      try {
        // Nothing waits for them: one look now, the next flush or live update finds the rest.
        await lookForSent(isHeldUp ? LOOKS : [LOOKS[0]])
      } catch (error) {
        return { sent, stopped: isUnreachable(error) ? 'offline' : 'waiting' }
      }
      if (library.ops.filter((op) => op.status === 'sent').length === before) return { sent, stopped: 'waiting' }
      continue
    }

    const op = resolveOp(library, next)
    op.status = 'sending'
    await library.commit({ put: { outbox: [op] } })
    try {
      await send(op)
      sent++
    } catch (error) {
      const waiting = { ...op, status: 'queued', tries: op.tries + 1 }
      if (isUnreachable(error)) {
        await update(op, waiting)
        return { sent, stopped: 'offline' }
      }
      if (isSignedOut(error)) {
        await update(op, { ...waiting, tries: op.tries })
        return { sent, stopped: 'signed-out' }
      }
      if (isBusy(error) && waiting.tries < MAX_TRIES) {
        await update(op, waiting)
        return { sent, stopped: 'busy' }
      }
      console.warn('[offline] the server refused a change:', op.kind, messageOf(error))
      await update(op, { status: 'failed', tries: waiting.tries, error: messageOf(error), code: error?.code === 101 ? 'gone' : error?.data?.data?.errorType || error?.data?.errorType || '' })
    }
  }
}
