/**
 * The server's part, played on this device while the real one is out of reach.
 *
 * The app keeps asking what it always asks, `/api/…` and Parse's REST calls, and
 * gets answers of the same shape from the library kept here. A change is made to
 * that library at once and put in the outbox to be sent later. Nothing in the
 * rest of the app has to know which server it is talking to.
 *
 * What cannot be done without a server (transcribing, sharing, importing…)
 * answers with an `OfflineError`.
 */
import { bookmarkTitle } from '../noteLinks'
import { listTags, runQuery, search, toHit } from './query'
import { HEAVY_COLUMNS, isTemporaryId, memberKey, randomId, splitRow, temporaryId } from './library'
import { dropTemporary, queueCreate, queueFile, queuePut, queueRequest, queueUpdate, together, wasSent } from './outbox'

export class OfflineError extends Error {
  constructor(message = 'You are offline') {
    super(message)
    this.name = 'OfflineError'
    this.offline = true
    this.statusCode = 0
  }
}

/** What would have reached the server: plain data, where the page may pass Vue's proxies. */
const asSent = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode, status: statusCode })
const pointer = (className, objectId) => ({ __type: 'Pointer', className, objectId })
const hostname = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }

/** Small requests whose last answer is shown again offline. No secrets, nothing private. */
const REPLAYED = [
  /^\/api\/v1\/me\/entitlements$/,
  /^\/api\/v1\/me\/notifications$/,
  /^\/api\/v1\/rss\/(subscriptions|items)(\/[A-Za-z0-9]+)?$/,
  /^\/api\/v1\/digest(\/settings|\/stats|\/[A-Za-z0-9]+)?$/,
  /^\/api\/v1\/automations$/,
  /^\/api\/v1\/reading$/,
  /^\/api\/getPlans$/,
]
const REPLAYED_POSTS = [/^\/api\/checkStripeStatus$/]
export const isReplayed = (method, path) => (method === 'GET' ? REPLAYED : REPLAYED_POSTS).some((pattern) => pattern.test(path))

export function answerKey(method, path, query = {}) {
  const parameters = Object.entries(query || {}).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => `${key}=${value}`).sort()
  return `${method} ${path}${parameters.length ? `?${parameters.join('&')}` : ''}`
}

/** What a Parse `PUT` or `POST` body does to a column. */
function applyOperation(current, value) {
  if (!value || typeof value !== 'object' || !value.__op) return value
  const list = Array.isArray(current) ? current : []
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  switch (value.__op) {
    case 'Delete': return undefined
    case 'Increment': return (Number(current) || 0) + value.amount
    case 'Add': return [...list, ...value.objects]
    case 'AddUnique': return [...list, ...value.objects.filter((item) => !list.some((other) => same(item, other)))]
    case 'Remove': return list.filter((item) => !value.objects.some((other) => same(item, other)))
    case 'Batch': return value.ops.reduce(applyOperation, current)
    default: throw new OfflineError(`${value.__op} needs a connection`)
  }
}

const TODO_COLUMNS = ['todoStatus', 'remindAt', 'remindVia']
const CLEARED = { __op: 'Delete' }

/**
 * The server keeps the to-do columns consistent as it saves (apps/parse/src/todoState.js), and so does the
 * copy here. Spelled out in full, because edits to a bookmark are sent as one: "done" and then "remind me"
 * has to arrive as a to-do with a reminder, whichever came first.
 */
function withTodoRules(body) {
  if (body.remindAt && !body.remindAt.__op) return { ...body, todoStatus: 'todo', doneAt: CLEARED }
  if (!('todoStatus' in body)) return body
  if (body.todoStatus === 'todo') return { ...body, doneAt: CLEARED }
  return { ...body, remindAt: CLEARED, remindVia: CLEARED, ...(body.todoStatus === 'done' ? {} : { doneAt: CLEARED }) }
}

const NOT_COLUMNS = ['ACL', '_method', '_ApplicationId', '_JavaScriptKey', '_ClientVersion', '_InstallationId', '_SessionToken', 'objectId', 'createdAt', 'updatedAt']

/**
 * @param library       the `Library` of the signed-in user
 * @param userId
 * @param getUser       the signed-in user in Parse's JSON, session token included
 * @param keepFile      stores a Blob and returns the address this device can show it at
 * @param text          `(key) => string`, for the few words a made-up answer needs
 */
export function createLocalServer({ library, userId, getUser = () => null, keepFile = async () => '', text = (key) => key }) {
  const now = () => new Date().toISOString()
  const own = () => pointer('_User', userId)
  const title = (row) => bookmarkTitle(row) || ''
  const describe = (id) => {
    const row = library.rows.get(id)
    return { title: row ? title(row) : '', type: row?.type }
  }
  const boardName = (id) => library.boards.get(id)?.name || ''

  // ── Bookmarks ───────────────────────────────────────────────────────

  function newRow(id, columns) {
    const at = now()
    return { objectId: id, createdAt: at, updatedAt: at, user: own(), tags: [], ...columns }
  }

  async function create({ request, columns, customId, needs }) {
    const id = temporaryId()
    const { light, heavy } = splitRow(newRow(id, { ...columns, customId }))
    await library.commit(together(
      { put: { rows: [light], ...(heavy ? { bodies: [{ objectId: id, ...heavy }] } : {}) } },
      queueCreate(library, { id, customId, request, title: title(light), type: light.type, needs }),
    ), { added: [light] })
    return id
  }

  const MEDIA = { movie: (media) => ({ title: media.title, image: media.poster_path && `https://image.tmdb.org/t/p/w500${media.poster_path}` }),
    game: (media) => ({ title: media.name, image: media.cover?.url }),
    book: (media) => ({ title: media.title, image: media.cover }) }

  async function saveWebsite(body) {
    const data = body.data
    const media = data.mediaBookmark && MEDIA[data.type]?.(data.mediaBookmark)
    const image = typeof media?.image === 'string' ? media.image.replace(/^\/\//, 'https://') : ''
    await create({
      customId: data.customId,
      request: { method: 'POST', path: '/api/qstash', body },
      columns: {
        url: data.url, type: data.type || 'website', tags: data.tags || [], savedFrom: data.savedFrom,
        siteTitle: media?.title || hostname(data.url) || data.url,
        ...(data.siteNotes ? { siteNotes: data.siteNotes } : {}),
        ...(image ? { OGImage: image } : {}),
      },
    })
    return { success: true, result: { offline: true } }
  }

  async function trash(ids) {
    const temporary = ids.filter((id) => isTemporaryId(id) && !wasSent(library, id))
    const kept = ids.filter((id) => !temporary.includes(id) && library.rows.has(id))
    const at = now()
    const boards = countOnBoards(ids, -1)
    await library.commit(together(
      { put: { rows: kept.map((id) => ({ ...library.rows.get(id), isDeleted: true, deletedAt: { __type: 'Date', iso: at }, updatedAt: at })), boards },
        remove: { rows: temporary, bodies: temporary, members: [...library.members.values()].filter((member) => temporary.includes(member.websiteId)).map(({ key }) => key) } },
      temporary.length ? dropTemporary(library, temporary) : {},
      kept.length ? queueRequest(library, {
        request: { method: 'POST', path: '/api/qstash', body: { data: kept, userId, topic: 'batch-delete' } },
        needs: kept, ...describe(kept[0]), title: kept.length === 1 ? describe(kept[0]).title : String(kept.length),
      }) : {},
    ))
    return { success: true }
  }

  async function restore(ids) {
    const rows = ids.map((id) => library.rows.get(id)).filter(Boolean)
      .map(({ isDeleted, deletedAt, ...row }) => ({ ...row, updatedAt: now() }))
    // Counted before the rows are back, or they would count as there already.
    const boards = countOnBoards(rows.map((row) => row.objectId), 1)
    await library.commit(together({ put: { rows, boards } }, queueRequest(library, {
      request: { method: 'POST', path: '/api/v1/bookmarks/restore', body: { ids } }, needs: ids, ...describe(ids[0]),
    })))
    return { success: true, restored: ids }
  }

  /** The boards `ids` are on, with their counts moved by one for each. */
  function countOnBoards(ids, by) {
    const counts = new Map()
    for (const member of library.members.values()) {
      if (ids.includes(member.websiteId)) counts.set(member.boardId, (counts.get(member.boardId) || 0) + by)
    }
    return [...counts].filter(([id]) => library.boards.has(id)).map(([id, change]) => {
      const board = library.boards.get(id)
      return { ...board, bookmarkCount: Math.max(0, (board.bookmarkCount || 0) + change) }
    })
  }

  async function setVisibility({ ids, hiddenFrom }) {
    // What goes to the Private section leaves this device with it.
    const isPrivate = hiddenFrom === 'everywhere'
    const known = ids.filter((id) => library.rows.has(id))
    await library.commit(together(
      isPrivate
        ? { remove: { rows: known.filter((id) => !isTemporaryId(id)), bodies: known.filter((id) => !isTemporaryId(id)) } }
        : { put: { rows: known.map((id) => ({ ...library.rows.get(id), hiddenFrom, updatedAt: now() })) } },
      queueRequest(library, {
        request: { method: 'POST', path: '/api/v1/bookmarks/visibility', body: { ids, hiddenFrom } }, needs: ids, ...describe(ids[0]),
      }),
    ))
    return { success: true, updated: ids, indexed: true }
  }

  async function mergeTags({ from, into }) {
    const wanted = new Set(from.map((tag) => String(tag).toLowerCase()))
    const rows = []
    for (const row of library.rows.values()) {
      const tags = (row.tags || []).map((tag) => tag?.label ?? tag)
      if (!tags.some((tag) => wanted.has(String(tag).toLowerCase()))) continue
      const seen = new Set()
      const next = tags.map((tag) => (wanted.has(String(tag).toLowerCase()) ? into : tag))
        .filter((tag) => tag && !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()))
      rows.push({ ...row, tags: next, updatedAt: now() })
    }
    await library.commit(together({ put: { rows } }, queueRequest(library, {
      request: { method: 'POST', path: '/api/v1/tags/merge', body: { from, into } }, title: from.join(', '), type: 'tag',
    })))
    return { updated: rows.length }
  }

  /** Columns of a bookmark, from a Parse `PUT`. `isSent`: the server has them, at `updatedAt`. */
  async function updateRow(id, body, { isSent = false, updatedAt = now() } = {}) {
    const row = library.rows.get(id)
    if (!row && isSent) return null
    if (!row) throw Object.assign(new Error('Object not found.'), { code: 101 })
    const heavyRow = await library.storage.get('bodies', id)
    const before = { ...heavyRow, ...row }
    const fields = {}
    const base = {}
    const columns = Object.entries(isSent ? body : withTodoRules(body))
      .filter(([column]) => !NOT_COLUMNS.includes(column))
      .map(([column, value]) => [column, applyOperation(before[column], value)])
    const isNew = ([column, next]) => JSON.stringify(next) !== JSON.stringify(before[column])
    // A to-do and its reminder are one fact in three columns: all of it is sent, or none.
    const isTodoNew = columns.some((entry) => TODO_COLUMNS.includes(entry[0]) && isNew(entry))
    for (const [column, next] of columns) {
      if (!isNew([column, next]) && !(isTodoNew && TODO_COLUMNS.includes(column))) continue
      // `null` for a column taken out: JSON, and so the queue, has no `undefined`.
      fields[column] = next === undefined ? { __op: 'Delete' } : next
      base[column] = before[column] ?? null
    }
    if (!Object.keys(fields).length) return { updatedAt }

    const next = { ...before, updatedAt }
    for (const [column, value] of Object.entries(fields)) {
      if (value?.__op) delete next[column]
      else next[column] = value
    }
    // The cover follows the first picture, as the server's save trigger has it.
    if (fields.images?.[0]?.url) next.OGImage = fields.images[0].url
    const { light, heavy } = splitRow(next)
    if (light.siteBody === undefined && row.siteBody !== undefined) light.siteBody = row.siteBody
    await library.commit(together(
      { put: { rows: [light], ...(heavy && HEAVY_COLUMNS.some((column) => column in fields) ? { bodies: [{ ...heavyRow, ...heavy, objectId: id }] } : {}) } },
      isSent ? {} : queueUpdate(library, { id, fields, base, title: title(light), type: light.type }),
    ), isSent ? {} : { updated: [light] })
    return { updatedAt }
  }

  // ── Boards ──────────────────────────────────────────────────────────

  const ownBoards = () => [...library.boards.values()].sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))

  function pathOf(parentId) {
    const parent = parentId && library.boards.get(parentId)
    return parent ? [...(parent.path || []), parent.id] : []
  }

  function descendantsOf(id) {
    return [...library.boards.values()].filter((board) => board.path?.includes(id))
  }

  async function createBoard(body) {
    const name = String(body.name || '').trim()
    if (!name) throw httpError(400, 'name is required')
    const id = temporaryId()
    const at = now()
    const board = {
      id, name, kind: body.kind === 'folder' ? 'folder' : 'board', description: body.description || null, mode: body.mode || 'manual',
      smartRules: body.smartRules || null, color: body.color || '#5ec26a', icon: body.icon || null, bookmarkCount: 0, visibility: 'private',
      publicSlug: null, isDeleted: false, parentId: body.parentId || null, path: pathOf(body.parentId),
      sortIndex: Math.max(-1, ...ownBoards().filter((other) => (other.parentId || null) === (body.parentId || null)).map((other) => other.sortIndex ?? 0)) + 1,
      archivedAt: null, wishlist: false, giftRevealAt: null, shareStyle: 'classic', shareTitle: null, shareDescription: null, shareShowTags: false,
      lockType: null, showInEverything: true, createdAt: at, updatedAt: at,
    }
    await library.commit(together({ put: { boards: [board] } }, queueCreate(library, {
      id, request: { method: 'POST', path: '/api/v1/boards', body }, title: name, type: 'board', needs: [body.parentId].filter(isTemporaryId),
    })))
    return { success: true, board }
  }

  async function updateBoard(id, body) {
    const board = library.boards.get(id)
    if (!board) throw httpError(404, 'Board not found')
    if (body.visibility !== undefined && body.visibility !== board.visibility) throw new OfflineError(text('needs_connection'))
    const { archived, rule, ...columns } = body
    const next = { ...board, ...columns, updatedAt: now() }
    if (archived !== undefined) next.archivedAt = archived ? now() : null
    const boards = [next]
    if (body.parentId !== undefined) {
      next.parentId = body.parentId || null
      next.path = pathOf(body.parentId)
      for (const child of descendantsOf(id)) boards.push({ ...child, path: [...next.path, ...child.path.slice(child.path.indexOf(id))] })
    }
    await library.commit(together({ put: { boards } }, enqueueBoardUpdate(id, body, next.name)))
    return { success: true, board: next }
  }

  function enqueueBoardUpdate(id, body, name) {
    const path = `/api/v1/boards/${id}`
    const old = library.ops.find((op) => op.key === `board:${id}` && op.status === 'queued')
    return queueRequest(library, {
      key: `board:${id}`, request: { method: 'PATCH', path, body: { ...old?.request.body, ...body } }, title: name, type: 'board', needs: [id, body.parentId, old?.request.body.parentId],
    })
  }

  async function deleteBoard(id) {
    const inside = descendantsOf(id)
    // Takes the password of every locked board that goes, which only the server can check.
    if ([library.boards.get(id), ...inside].some((board) => board?.lockType === 'password')) throw new OfflineError(text('needs_connection'))
    const gone = [id, ...inside.map((board) => board.id)]
    const name = boardName(id)
    const temporary = isTemporaryId(id) && !wasSent(library, id)
    await library.commit(together(
      { remove: { boards: gone, members: [...library.members.values()].filter((member) => gone.includes(member.boardId)).map(({ key }) => key) } },
      dropTemporary(library, gone.filter((board) => isTemporaryId(board) && !wasSent(library, board))),
      temporary ? {} : queueRequest(library, { request: { method: 'DELETE', path: `/api/v1/boards/${id}` }, title: name, type: 'board', needs: [id] }),
    ))
    return null
  }

  async function orderBoards({ parentId = null, orderedIds }) {
    const boards = orderedIds.map((id, sortIndex) => ({ ...library.boards.get(id), sortIndex, parentId, path: pathOf(parentId) })).filter((board) => board.id)
    const moved = boards.flatMap((board) => descendantsOf(board.id).map((child) => ({ ...child, path: [...board.path, ...child.path.slice(child.path.indexOf(board.id))] })))
    await library.commit(together({ put: { boards: [...boards, ...moved] } }, queueRequest(library, {
      key: `order:${parentId}`, request: { method: 'PUT', path: '/api/v1/boards/order', body: { parentId, orderedIds } },
      title: boardName(parentId), type: 'board', needs: [parentId, ...orderedIds],
    })))
    return { success: true, boards }
  }

  async function addToBoard(boardId, { websiteIds, source = 'manual' }) {
    const board = library.boards.get(boardId)
    if (!board) throw httpError(404, 'Board not found')
    const at = now()
    const results = websiteIds.map((websiteId) => ({ websiteId, status: library.members.has(memberKey(boardId, websiteId)) ? 'already_exists' : 'created' }))
    const members = results.filter(({ status }) => status === 'created').map(({ websiteId }) => ({
      key: memberKey(boardId, websiteId), boardId, websiteId, membershipId: memberKey(boardId, websiteId), source, addedAt: at, addedBy: null,
    }))
    if (members.length) {
      await library.commit(together(
        { put: { members, boards: [{ ...board, bookmarkCount: (board.bookmarkCount || 0) + members.length }] } },
        queueRequest(library, {
          request: { method: 'POST', path: `/api/v1/boards/${boardId}/bookmarks`, body: { websiteIds, source } },
          title: board.name, type: 'board', needs: [boardId, ...websiteIds],
        }),
      ))
    }
    return { success: true, results, created: members.length, total: results.length }
  }

  async function removeFromBoard(boardId, websiteId) {
    const key = memberKey(boardId, websiteId)
    const board = library.boards.get(boardId)
    if (!library.members.has(key)) return null
    // Added offline a moment ago: that request and this one cancel out.
    const added = library.ops.find((op) => op.status === 'queued' && op.tries === 0 && op.request?.path === `/api/v1/boards/${boardId}/bookmarks`
      && op.request.body?.websiteIds?.length === 1 && op.request.body.websiteIds[0] === websiteId)
    await library.commit(together(
      { put: { boards: board ? [{ ...board, bookmarkCount: Math.max(0, (board.bookmarkCount || 0) - 1) }] : [] }, remove: { members: [key] } },
      added ? { remove: { outbox: [added.seq] } } : queueRequest(library, {
        request: { method: 'DELETE', path: `/api/v1/boards/${boardId}/bookmarks/${websiteId}` }, title: board?.name || '', type: 'board', needs: [boardId, websiteId],
      }),
    ))
    return null
  }

  function getBoard(id, { limit = 50, skip = 0 }) {
    const board = library.boards.get(id)
    if (!board) throw httpError(404, 'Board not found')
    // The contents of a locked board are never kept here.
    if (board.lockType) throw new OfflineError(text('locked_board'))
    const all = library.boardRows(id)
    const items = all.slice(Number(skip), Number(skip) + Number(limit)).map(({ member, row }) => ({
      membershipId: member.membershipId, source: member.source, aiTopic: member.aiTopic || null, aiConfidence: member.aiConfidence || null,
      addedAt: member.addedAt, addedBy: member.addedBy || null, website: { ...toHit(row), id: row.objectId ?? row.id },
    }))
    const rows = all.map(({ row }) => row)
    const contents = {
      types: [...new Set(rows.map((row) => row.type))], subTypes: [...new Set(rows.flatMap((row) => row.subType ?? []))],
      hasTodos: rows.some((row) => row.todoStatus),
    }
    return { success: true, board, role: board.role, items, totalBookmarks: all.length, contents }
  }

  // ── The two ways in ─────────────────────────────────────────────────

  const trashed = () => [...library.rows.values()].filter((row) => row.isDeleted)
    .map((row) => ({ ...toHit(row), deletedAt: row.deletedAt?.iso ?? row.deletedAt }))
    .sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1))
    .map((row) => ({ ...row, purgesAt: row.deletedAt ? new Date(new Date(row.deletedAt).getTime() + 30 * 86_400_000).toISOString() : null }))

  const routes = [
    ['POST', /^\/api\/qstash$/, ({ body }) => {
      if (body.topic === 'website-save-requests') return saveWebsite(body)
      if (body.topic === 'batch-delete') return trash(body.data)
      throw new OfflineError(text('needs_connection'))
    }],
    ['POST', /^\/api\/saveTextNote$/, async ({ body }) => {
      const note = { ...body.noteToSave, customId: body.noteToSave.customId || randomId() }
      const id = await create({
        customId: note.customId, request: { method: 'POST', path: '/api/saveTextNote', body: { noteToSave: note } },
        columns: { type: 'textNote', url: ' ', textNote: note.textNote, tags: note.tags || [], savedFrom: note.savedFrom },
      })
      return { savedNoteId: { status: 'ok', websiteId: id } }
    }],
    ['POST', /^\/api\/saveRecipe$/, async ({ body }) => {
      const { recipe, tags = [], id, customId, savedFrom } = body.recipeToSave
      const card = { image: recipe.image || '', totalMinutes: recipe.totalMinutes ?? null, yield: recipe.yield || '', ingredientCount: recipe.ingredients?.length || 0, stepCount: recipe.steps?.length || 0 }
      const columns = { type: 'recipe', siteTitle: recipe.name || recipe.title || '', recipe, recipeCard: card, tags, ...(card.image ? { OGImage: card.image } : {}) }
      const request = { method: 'POST', path: '/api/saveRecipe', body }
      if (!id) return { success: true, id: await create({ customId, request, columns: { ...columns, url: ' ', savedFrom } }) }
      const { light, heavy } = splitRow({ ...library.rows.get(id), ...columns, objectId: id, updatedAt: now() })
      await library.commit(together({ put: { rows: [light], bodies: [{ ...await library.storage.get('bodies', id), ...heavy, objectId: id }] } },
        queueRequest(library, { key: `recipe:${id}`, request, title: title(light), type: 'recipe', needs: [id] })), { updated: [light] })
      return { success: true, id }
    }],
    ['POST', /^\/api\/saveDrawing$/, async ({ body }) => {
      const { drawing, siteTitle, tags = [], thumbnailUrl, customId, savedFrom } = body.drawingToSave
      const id = await create({
        customId, request: { method: 'POST', path: '/api/saveDrawing', body },
        columns: { type: 'drawing', url: ' ', siteTitle, drawing, tags, savedFrom, ...(thumbnailUrl ? { OGImage: thumbnailUrl } : {}) },
      })
      return { status: 'ok', websiteId: id }
    }],
    ['POST', /^\/api\/updateDrawing$/, async ({ body }) => {
      const { websiteId: id, drawing, thumbnailUrl } = body
      const row = library.rows.get(id)
      if (!row) throw httpError(404, 'Drawing not found')
      const next = { ...row, updatedAt: now(), ...(thumbnailUrl ? { OGImage: thumbnailUrl } : {}) }
      await library.commit(together({ put: { rows: [next], bodies: [{ ...await library.storage.get('bodies', id), objectId: id, drawing }] } },
        queueRequest(library, { key: `drawing:${id}`, request: { method: 'POST', path: '/api/updateDrawing', body }, title: title(row), type: 'drawing', needs: [id] })), { updated: [next] })
      return { status: 'ok', websiteId: id }
    }],
    // Pictures, PDFs and recordings added as bookmarks: the upload itself waits.
    ['POST', /^\/api\/callBackend$/, async ({ body }) => {
      const form = typeof FormData !== 'undefined' && body instanceof FormData ? [...body.entries()] : null
      const value = (name) => form?.find(([key]) => key === name)?.[1]
      const kind = { saveUserImage: 'image', saveUserPdf: 'pdf', saveUserAudio: 'audio' }[value('endpoint')]
      if (!kind) throw new OfflineError(text('needs_connection'))
      const files = form.filter(([, item]) => typeof item !== 'string').map(([, file]) => file)
      const urls = await Promise.all(files.map((file) => keepFile(file)))
      await create({
        customId: value('customId'),
        request: { method: 'POST', path: '/api/callBackend', form: form.map(([key, item]) => [key, item, typeof item === 'string' ? undefined : item.name]) },
        columns: {
          type: kind, url: urls[0], fileUrl: kind === 'image' ? '' : urls[0], fileName: files[0]?.name || '',
          siteTitle: value('pageTitle') || (files[0]?.name || '').replace(/\.[^.]+$/, ''), tags: JSON.parse(value('tags') || '[]'),
          ...(kind === 'image' ? { OGImage: urls[0], images: urls.map((url) => ({ url })) } : {}),
          ...(value('duration') ? { audioDuration: Number(value('duration')) } : {}),
          ...(value('peaks') ? { audioPeaks: JSON.parse(value('peaks')) } : {}),
        },
      })
      return { success: true, data: {} }
    }],
    ['POST', /^\/api\/getPinnedSites$/, () => library.libraryRows.filter((row) => row.pinned).map((row) => {
      const { objectId, ...attributes } = toHit(row)
      return { id: objectId, attributes }
    })],
    ['POST', /^\/api\/v1\/search$/, ({ body }) => search([...library.rows.values()], body)],
    ['GET', /^\/api\/v1\/tags$/, ({ query }) => listTags([...library.rows.values()], query)],
    ['POST', /^\/api\/v1\/tags\/merge$/, ({ body }) => mergeTags(body)],
    ['GET', /^\/api\/v1\/bookmarks\/trash$/, () => ({ success: true, retentionDays: 30, bookmarks: trashed() })],
    ['POST', /^\/api\/v1\/bookmarks\/restore$/, ({ body }) => restore(body.ids)],
    ['POST', /^\/api\/v1\/bookmarks\/visibility$/, ({ body }) => setVisibility(body)],
    ['GET', /^\/api\/v1\/boards$/, ({ query }) => {
      const boards = ownBoards().filter((board) => !board.archivedAt || query?.includeArchived)
      return { success: true, boards, total: boards.length }
    }],
    ['POST', /^\/api\/v1\/boards$/, ({ body }) => createBoard(body)],
    ['PUT', /^\/api\/v1\/boards\/order$/, ({ body }) => orderBoards(body)],
    ['GET', /^\/api\/v1\/boards\/bookmark\/([^/]+)$/, ({ params: [id] }) => ({ success: true, boards: library.boardsOf(id) })],
    ['POST', /^\/api\/v1\/boards\/([^/]+)\/bookmarks$/, ({ params: [id], body }) => addToBoard(id, body)],
    ['DELETE', /^\/api\/v1\/boards\/([^/]+)\/bookmarks\/([^/]+)$/, ({ params: [id, websiteId] }) => removeFromBoard(id, websiteId)],
    ['GET', /^\/api\/v1\/boards\/([^/]+)$/, ({ params: [id], query }) => getBoard(id, query || {})],
    ['PATCH', /^\/api\/v1\/boards\/([^/]+)$/, ({ params: [id], body }) => updateBoard(id, body)],
    ['DELETE', /^\/api\/v1\/boards\/([^/]+)$/, ({ params: [id] }) => deleteBoard(id)],
  ]

  /** Answers an `/api/…` request, or throws an `OfflineError`. */
  async function api({ method = 'GET', path, query, body }) {
    const verb = method.toUpperCase()
    const [address, search = ''] = library.resolveIds(path).split('?')
    const parameters = { ...Object.fromEntries(new URLSearchParams(search)), ...query }
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData
    const data = isForm ? body : library.resolveIds(typeof body === 'string' ? JSON.parse(body) : asSent(body))
    for (const [wanted, pattern, answer] of routes) {
      const match = wanted === verb && address.match(pattern)
      if (match) return answer({ params: match.slice(1).map(decodeURIComponent), query: parameters, body: data })
    }
    const kept = await library.storage.get('answers', answerKey(verb, address, parameters))
    if (kept) return kept.body
    throw new OfflineError(text('needs_connection'))
  }

  /** Answers a call to Parse's REST API, or throws an `OfflineError`. */
  async function parse({ method = 'GET', path, data }) {
    const verb = method.toUpperCase()
    const body = library.resolveIds(asSent(data)) || {}
    const [kind, className, id] = library.resolveIds(path).replace(/^\/+/, '').split('/')

    if (kind === 'files' && verb === 'POST') {
      const bytes = Uint8Array.from(atob(body.base64), (character) => character.charCodeAt(0))
      const contentType = body._ContentType || 'application/octet-stream'
      const fileId = temporaryId()
      const url = await keepFile(new Blob([bytes], { type: contentType }), fileId)
      await library.commit(queueFile(library, { id: fileId, url, name: decodeURIComponent(className), contentType }))
      return { name: className, url }
    }

    // `users/…` is how the SDK writes the user; `classes/_User/…` how it reads them.
    const isUser = kind === 'users' || className === '_User'
    const userRow = kind === 'users' ? className : id
    if (isUser && verb === 'GET') {
      if (userRow === 'me') {
        const user = getUser()
        if (user) return user
      }
      const kept = await library.storage.get('answers', answerKey('PARSE', `users/${userId}`))
      if (kept) return kept.body
      const user = getUser()
      if (user) return user
    }
    if (verb === 'PUT' && (isUser || className === 'userOptions')) {
      const fields = Object.fromEntries(Object.entries(body).filter(([column]) => !NOT_COLUMNS.includes(column)))
      const kept = await library.storage.get('answers', answerKey('PARSE', `users/${userId}`))
      const answers = kept ? [{ ...kept, body: isUser ? { ...kept.body, ...fields } : { ...kept.body, userOptions: { ...kept.body.userOptions, ...fields } } }] : []
      await library.commit(together({ put: { answers } }, queuePut(library, { path, fields, title: '' })))
      return { updatedAt: now() }
    }

    if (kind === 'classes' && className === 'websites') {
      if (verb === 'GET') {
        // Asked for one bookmark, the app wants all of it, article included.
        const answer = runQuery([...library.rows.values()], body)
        if (typeof body.where?.objectId === 'string' && answer.results.length) {
          const heavy = await library.storage.get('bodies', body.where.objectId)
          if (heavy) answer.results = runQuery([{ ...answer.results[0], ...heavy }], { keys: body.keys, excludeKeys: body.excludeKeys }).results
        }
        return answer
      }
      if (verb === 'PUT') return updateRow(id, body)
    }
    // The record of an uploaded picture. The picture itself is what matters; its row can wait.
    if (kind === 'classes' && className === 'files' && verb === 'POST') {
      const fileId = temporaryId()
      await library.commit(queueCreate(library, {
        id: fileId, request: { parse: true, method: 'POST', path: 'classes/files', body }, title: body.file?.name || '', type: 'image',
      }))
      return { objectId: fileId, createdAt: now() }
    }
    // Import sessions, pulses and the like: nothing of the sort is going on.
    if (kind === 'classes' && verb === 'GET') return { results: [], count: 0 }
    throw new OfflineError(text('needs_connection'))
  }

  /** The server took this change to a bookmark: the copy here has it too. */
  const written = (id, body, updatedAt) => updateRow(id, body, { isSent: true, updatedAt })

  return { api, parse, written }
}
