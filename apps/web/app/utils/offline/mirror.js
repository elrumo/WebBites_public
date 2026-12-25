/**
 * Keeps the library on this device like the one on the server.
 *
 * Bookmarks come from Parse by `updatedAt`, so after the first time only what
 * changed is asked for; the server has an index for exactly this query. A row
 * purged for good leaves no trace to ask for, so once a day the ids are
 * compared. Boards come from the API, each one's contents when its count or date
 * moved. Article texts follow, newest first, as far as there is room.
 *
 * What the user keeps behind a lock is not copied: bookmarks that are only in the
 * Private section, and the contents of locked boards.
 */
import { excerptOf } from './query'
import { HEAVY_COLUMNS, isTemporaryId, memberKey, splitRow } from './library'
import { adopt, overlay } from './replay'

const PAGE = 200
const BODY_BATCH = 20
const DAY = 86_400_000
const NOT_KEPT = ['siteHtmlFile', 'siteBodyFile', 'tokenUsage', 'fromCache', 'categories', 'metaData']

const ofUser = (userId) => ({ user: { __type: 'Pointer', className: '_User', objectId: userId } })
const isPrivate = (row) => ['everywhere', 'board'].includes(row.hiddenFrom)

/** Puts rows from the server in the library: one that waits for its id finds it, one now private leaves. */
export async function storeRows(library, rows) {
  const kept = []
  const gone = []
  for (const row of rows) {
    const made = row.customId && library.ops.find((op) => op.kind === 'create' && op.customId === row.customId && op.status !== 'failed')
    // Sent and on its way back, or sent and the answer lost. Not when it is being sent right now.
    if (made && (made.status === 'sent' || (made.status === 'queued' && made.tries > 0))) await adopt(library, made, row.objectId, splitRow(row).light)
    const { light } = splitRow(row)
    const old = library.rows.get(row.objectId)
    if (row.siteBody !== undefined) light.siteBody = excerptOf(row.siteBody)
    else if (old?.siteBody) light.siteBody = old.siteBody
    const next = isPrivate(light) ? null : overlay(library, light)
    if (next) kept.push(next)
    else if (old) gone.push(row.objectId)
  }
  return { put: { rows: kept }, remove: { rows: gone, bodies: gone } }
}

export async function pullRows(library, { parse, userId, onProgress = () => {} }) {
  const first = !library.meta.get('cursor')
  // A minute back: two rows written at once can be stamped in the other order.
  const since = library.meta.get('cursor')
  let cursor = since ? new Date(new Date(since).getTime() - 60_000).toISOString() : null
  let skip = 0
  let loaded = 0
  const changed = []
  let total = 0
  if (first) total = (await parse('GET', 'classes/websites', { where: ofUser(userId), limit: 0, count: 1 })).count || 0

  for (;;) {
    const { results } = await parse('GET', 'classes/websites', {
      where: {
        ...ofUser(userId),
        // The first copy leaves out what is private; later it is how one is seen to become so.
        ...(first ? { hiddenFrom: { $nin: ['everywhere', 'board'] } } : {}),
        ...(cursor ? { updatedAt: { $gte: { __type: 'Date', iso: cursor } } } : {}),
      },
      order: 'updatedAt,objectId', limit: PAGE, skip, excludeKeys: [...HEAVY_COLUMNS, ...NOT_KEPT].join(','),
    })
    if (!results.length) break
    const last = results.at(-1).updatedAt
    // Asked again from the last date on; past rows of that same date by count.
    const sameDate = results.filter((row) => row.updatedAt === last).length
    skip = last === cursor ? skip + results.length : sameDate
    cursor = last

    const news = results.filter((row) => library.rows.get(row.objectId)?.updatedAt !== row.updatedAt)
    const commit = await storeRows(library, news)
    changed.push(...commit.put.rows.map((row) => row.objectId))
    // Kept page by page: a copy that is cut short goes on from here.
    await library.commit({ ...commit, meta: { cursor } }, { pulled: news.length })
    loaded += results.length
    if (first) onProgress(Math.min(1, loaded / Math.max(total, 1)))
    if (results.length < PAGE) break
  }
  cursor ||= new Date(0).toISOString()
  await library.commit({ meta: { cursor, syncedAt: new Date().toISOString(), complete: true } })
  return changed
}

/**
 * A bookmark as a live update brought it: without `missing`, the columns the
 * subscription leaves out. Those stay as they are here.
 */
export async function storeLive(library, row, missing = []) {
  const old = library.rows.get(row.objectId)
  const kept = Object.fromEntries(missing.filter((column) => old?.[column] !== undefined).map((column) => [column, old[column]]))
  await library.commit(await storeRows(library, [{ ...kept, ...row }]))
}

/** Rows the server no longer has: purged, or never to be seen again by this user. */
export async function dropPurged(library, { parse, userId }) {
  const { results } = await parse('GET', 'classes/websites', { where: ofUser(userId), keys: 'objectId', limit: 100_000 })
  const there = new Set(results.map((row) => row.objectId))
  const gone = [...library.rows.keys()].filter((id) => !there.has(id) && !isTemporaryId(id))
  // An answer with nothing in it, for a library that has something, is not to be believed.
  if (!there.size && gone.length) return []
  await library.commit({ remove: { rows: gone, bodies: gone }, meta: { reconciledAt: Date.now() } })
  return gone
}

async function inParallel(items, size, work) {
  const queue = [...items]
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => {
    while (queue.length) await work(queue.shift())
  }))
}

export async function pullBoards(library, { api, full = false }) {
  const { boards = [] } = await api({ method: 'GET', path: '/api/v1/boards?limit=500&includeArchived=true' })
  const pendingIds = new Set(library.pending.flatMap((op) => [op.id, op.key?.replace(/^board:/, ''), op.request?.path.match(/^\/api\/v1\/boards\/([A-Za-z0-9]+)$/)?.[1]]))
  // Changed here and not sent yet: ours stands.
  const isOurs = (id) => pendingIds.has(id) || library.pending.some((op) => op.key?.startsWith('order:') && op.request.body.orderedIds.includes(id))
  const there = new Set(boards.map((board) => board.id))
  const deletedHere = new Set(library.pending.filter((op) => op.request?.method === 'DELETE').map((op) => op.request.path.split('/')[4]))
  const gone = [...library.boards.keys()].filter((id) => !there.has(id) && !isTemporaryId(id))
  const locked = boards.filter((board) => board.lockType).map((board) => board.id)
  const membersGone = [...library.members.values()].filter((member) => gone.includes(member.boardId) || locked.includes(member.boardId)).map(({ key }) => key)
  const stamps = { ...library.meta.get('boardStamps') }

  await library.commit({
    put: { boards: boards.filter((board) => !isOurs(board.id) && !deletedHere.has(board.id)) },
    remove: { boards: gone, members: membersGone },
  })

  const stampOf = (board) => `${board.updatedAt} ${board.bookmarkCount}`
  const stale = boards.filter((board) => board.kind !== 'folder' && !board.lockType && !deletedHere.has(board.id) && (full || stamps[board.id] !== stampOf(board)))
  await inParallel(stale, 3, async (board) => {
    try {
      await pullBoard(library, api, board.id)
      stamps[board.id] = stampOf(board)
    } catch (error) {
      if (error?.statusCode !== 423 && error?.statusCode !== 404) throw error
    }
  })
  await library.commit({ meta: { boardStamps: Object.fromEntries(Object.entries(stamps).filter(([id]) => there.has(id))) } })
}

async function pullBoard(library, api, boardId) {
  const items = []
  for (let skip = 0; ; skip += 500) {
    const answer = await api({ method: 'GET', path: `/api/v1/boards/${boardId}?limit=500&skip=${skip}` })
    items.push(...(answer.items || []).filter((item) => item?.website?.id))
    if (skip + 500 >= (answer.totalBookmarks || 0)) break
  }
  const members = items.map(({ website, ...item }) => ({
    ...item, key: memberKey(boardId, website.id), boardId, websiteId: website.id,
    // Another member's bookmark on a shared board is not among this user's own.
    ...(library.rows.has(website.id) ? {} : { site: { ...website, objectId: website.id } }),
  }))
  // Filed or taken out here and not sent yet.
  const waiting = library.pending.filter((op) => op.request?.path.startsWith(`/api/v1/boards/${boardId}/bookmarks`))
  const taken = new Set(waiting.filter((op) => op.request.method === 'DELETE').map((op) => op.request.path.split('/')[6]))
  const added = new Set(waiting.filter((op) => op.request.method === 'POST').flatMap((op) => op.request.body.websiteIds))
  const next = members.filter((member) => !taken.has(member.websiteId))
  const listed = new Set(next.map((member) => member.key))
  const old = library.membersOf(boardId).filter((member) => !listed.has(member.key) && !added.has(member.websiteId))
  await library.commit({ put: { members: next }, remove: { members: old.map(({ key }) => key) } })
}

/** The heavy columns of bookmarks that have none here yet, or older ones. */
export async function pullBodies(library, { parse, hasRoom = async () => true, isStopped = () => false }) {
  const kept = new Map((library.meta.get('bodies') || []).map(([id, updatedAt]) => [id, updatedAt]))
  const wanted = library.visibleRows
    .filter((row) => !isTemporaryId(row.objectId) && kept.get(row.objectId) !== row.updatedAt)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  for (let at = 0; at < wanted.length; at += BODY_BATCH) {
    if (isStopped() || !(await hasRoom())) return false
    const batch = wanted.slice(at, at + BODY_BATCH)
    const { results } = await parse('GET', 'classes/websites', {
      where: { objectId: { $in: batch.map((row) => row.objectId) } }, keys: HEAVY_COLUMNS.join(','), limit: BODY_BATCH,
    })
    const bodies = []
    const rows = []
    for (const result of results) {
      const { heavy } = splitRow(result)
      const row = library.rows.get(result.objectId)
      // Drawn or written here since, and not sent yet.
      const isOurs = library.pending.some((op) => (op.kind === 'update' && op.id === result.objectId && HEAVY_COLUMNS.some((column) => column in op.fields))
        || op.key === `drawing:${result.objectId}` || op.key === `recipe:${result.objectId}`)
      if (heavy && !isOurs) bodies.push({ ...heavy, objectId: result.objectId })
      const excerpt = excerptOf(result.siteBody)
      if (row && excerpt && row.siteBody !== excerpt) rows.push({ ...row, siteBody: excerpt })
    }
    for (const row of batch) kept.set(row.objectId, row.updatedAt)
    for (const id of kept.keys()) if (!library.rows.has(id)) kept.delete(id)
    await library.commit({ put: { bodies, rows }, meta: { bodies: [...kept] } }, { quiet: true })
  }
  return true
}

/** Everything that changed since the last time. */
export async function pull(library, deps, { full = false } = {}) {
  const changed = await pullRows(library, deps)
  const isDue = full || Date.now() - (library.meta.get('reconciledAt') || 0) > DAY
  if (isDue) await dropPurged(library, deps)
  await pullBoards(library, { ...deps, full: isDue })
  return changed
}
