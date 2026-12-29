import { beforeEach, describe, expect, test } from 'bun:test'
import { listTags, matches, parseFilters, runQuery, search } from './query'
import { memoryStorage } from './storage'
import { Library, isTemporaryId, temporaryId } from './library'
import { createLocalServer } from './localServer'
import { flush, isUnreachable } from './replay'
import { pull, pullBodies, storeLive } from './mirror'
import { boardLinkHref, tagLinkHref } from '../noteReferences'
import { noteLinkHref } from '../noteLinks'
import { matchesState, stateClauses } from '../todos'
import { normaliseTodoState } from '../../../../parse/src/todoState.js'

const USER = 'user123456'
const OWNER = { __type: 'Pointer', className: '_User', objectId: USER }

/** The real server, small: Parse's REST for `websites`, and the API routes the outbox repeats. */
class FakeServer {
  constructor() {
    Object.assign(this, { rows: new Map(), boards: new Map(), members: [], log: [], online: true, queue: [], clock: Date.parse('2026-01-01T00:00:00Z'), ids: 0, loseAnswers: 0 })
  }

  tick() { this.clock += 1000; return new Date(this.clock).toISOString() }
  id(prefix = 'srv') { return `${prefix}${String(++this.ids).padStart(7, '0')}` }
  add(columns) {
    const at = this.tick()
    const row = { objectId: this.id(), createdAt: at, updatedAt: at, user: OWNER, tags: [], ...columns }
    this.rows.set(row.objectId, row)
    return row
  }
  edit(id, columns) { this.rows.set(id, { ...this.rows.get(id), ...columns, updatedAt: this.tick() }) }

  answer(value) {
    if (this.loseAnswers > 0) {
      this.loseAnswers--
      throw Object.assign(new TypeError('Failed to fetch'), {})
    }
    return structuredClone(value)
  }
  check() { if (!this.online) throw new TypeError('Failed to fetch') }

  /** What the queue behind `/api/qstash` does a little later. */
  work() {
    for (const data of this.queue.splice(0)) this.add({ url: data.url, type: data.type, tags: data.tags, customId: data.customId, siteTitle: `Title of ${data.url}` })
  }

  parse = async (method, path, data = {}) => {
    this.check()
    this.log.push(`${method} ${path}`)
    const [, , id] = path.split('/')
    if (method === 'GET' && id) {
      const row = this.rows.get(id)
      if (!row) throw Object.assign(new Error('Object not found.'), { code: 101 })
      return this.answer(row)
    }
    if (method === 'GET') return this.answer(runQuery([...this.rows.values()], data))
    if (method === 'PUT') {
      if (this.refuse) throw Object.assign(new Error(this.refuse), { code: 142 })
      if (!this.rows.has(id)) throw Object.assign(new Error('Object not found.'), { code: 101 })
      const row = { ...this.rows.get(id) }
      for (const [column, value] of Object.entries(data)) { if (value?.__op) delete row[column]; else row[column] = value }
      this.rows.set(id, { ...row, updatedAt: this.tick() })
      return this.answer({ updatedAt: this.rows.get(id).updatedAt })
    }
    throw new Error(`fake: ${method} ${path}`)
  }

  api = async ({ method, path, body }) => {
    this.check()
    this.log.push(`${method} ${path.split('?')[0]}`)
    if (path === '/api/qstash') {
      if (body.topic === 'batch-delete') body.data.forEach((id) => this.edit(id, { isDeleted: true, deletedAt: this.tick() }))
      else this.queue.push(body.data)
      return this.answer({ success: true })
    }
    if (path === '/api/saveTextNote') {
      if (this.full) return { savedNoteId: { error: { message: 'Bookmark limit reached' } } }
      const { objectId } = this.add({ type: 'textNote', textNote: body.noteToSave.textNote, tags: body.noteToSave.tags, customId: body.noteToSave.customId })
      return this.answer({ savedNoteId: { status: 'ok', websiteId: objectId } })
    }
    if (path === '/api/v1/tags/merge') return this.answer({ updated: 0 })
    if (path === '/api/v1/bookmarks/restore') { body.ids.forEach((id) => this.edit(id, { isDeleted: false })); return this.answer({ success: true }) }
    if (path === '/api/v1/bookmarks/visibility') { body.ids.forEach((id) => this.edit(id, { hiddenFrom: body.hiddenFrom })); return this.answer({ success: true }) }
    const [, id, , websiteId] = path.match(/^\/api\/v1\/boards(?:\/([^/?]+))?(\/bookmarks)?(?:\/([^/?]+))?/)
    const listed = (board) => ({ ...board, bookmarkCount: this.members.filter((member) => member.boardId === board.id).length })
    if (method === 'GET' && !id) return this.answer({ boards: [...this.boards.values()].map(listed) })
    if (method === 'GET') {
      const items = this.members.filter((member) => member.boardId === id).map((member) => ({ membershipId: 'm', addedAt: member.addedAt, website: { ...this.rows.get(member.websiteId), id: member.websiteId } }))
      return this.answer({ items, totalBookmarks: items.length })
    }
    if (path === '/api/v1/boards/order') { body.orderedIds.forEach((board, sortIndex) => Object.assign(this.boards.get(board), { sortIndex, parentId: body.parentId })); return this.answer({ success: true }) }
    if (method === 'POST' && path.endsWith('/bookmarks')) {
      for (const website of body.websiteIds) if (!this.members.some((m) => m.boardId === id && m.websiteId === website)) this.members.push({ boardId: id, websiteId: website, addedAt: this.tick() })
      Object.assign(this.boards.get(id), { updatedAt: this.tick() })
      return this.answer({ success: true })
    }
    if (method === 'POST') {
      const at = this.tick()
      const board = { id: this.id('brd'), kind: 'board', parentId: null, path: [], ...body, createdAt: new Date().toISOString(), updatedAt: at }
      this.boards.set(board.id, board)
      return this.answer({ success: true, board })
    }
    if (!this.boards.has(id)) throw Object.assign(new Error('Board not found'), { statusCode: 404 })
    if (method === 'PATCH') { Object.assign(this.boards.get(id), body, { updatedAt: this.tick() }); return this.answer({ success: true, board: this.boards.get(id) }) }
    if (method === 'DELETE' && websiteId) { this.members = this.members.filter((m) => m.boardId !== id || m.websiteId !== websiteId); return this.answer(null) }
    if (method === 'DELETE') { this.boards.delete(id); return this.answer(null) }
    throw new Error(`fake: ${method} ${path}`)
  }

  get deps() {
    // Time passing is what lets the save queue finish.
    return { api: this.api, parse: this.parse, userId: USER, upload: async (op) => `https://files.example/${op.name}`, sleep: async () => this.work() }
  }
}

let server
let storage
let library
let local
const v1 = (method, path, body) => local.api({ method, path: `/api/v1/${path}`, body })
const saveNote = async (textNote, tags = []) => (await local.api({ method: 'POST', path: '/api/saveTextNote', body: { noteToSave: { textNote, tags } } })).savedNoteId.websiteId
const saveLink = (url, customId) => local.api({ method: 'POST', path: '/api/qstash', body: { topic: 'website-save-requests', data: { url, customId, type: 'website', tags: [] } } })
const edit = (id, fields) => local.parse({ method: 'PUT', path: `classes/websites/${id}`, data: fields })
const get = async (id) => (await local.parse({ method: 'GET', path: 'classes/websites', data: { where: { objectId: id }, limit: 1 } })).results[0]
const remove = (...ids) => local.api({ method: 'POST', path: '/api/qstash', body: { topic: 'batch-delete', data: ids } })
const sync = async () => { const result = await flush(library, server.deps); await pull(library, server.deps); return result }
const theirs = () => [...server.rows.values()].filter((row) => !row.isDeleted)

beforeEach(async () => {
  server = new FakeServer()
  storage = memoryStorage()
  library = await Library.open(storage)
  local = createLocalServer({ library, userId: USER, keepFile: async (blob, id = temporaryId()) => `https://webbites.io/offline-file/${id}` })
})

describe('queries', () => {
  test('the operators the app uses', () => {
    const row = { objectId: 'a', url: 'https://x.com', tags: ['One'], user: OWNER, updatedAt: '2026-01-02T00:00:00.000Z', textNote: '<p>Milk (2)</p>' }
    expect(matches(row, { user: { ...OWNER }, isDeleted: { $ne: true }, url: { $in: ['https://x.com', 'b'] }, tags: 'One', hiddenFrom: { $nin: ['library'] } })).toBe(true)
    expect(matches(row, { updatedAt: { $gte: { __type: 'Date', iso: '2026-01-02T00:00:00.000Z' } } })).toBe(true)
    expect(matches(row, { $or: [{ url: 'no' }, { textNote: { $regex: '\\Qmilk (2)\\E', $options: 'i' } }] })).toBe(true)
    expect(matches(row, { pinned: true })).toBe(false)
    expect(matches(row, { pinned: { $exists: false } })).toBe(true)
    expect(() => matches(row, { place: { $nearSphere: 1 } })).toThrow('$nearSphere')
  })

  test('order, page, columns and count', () => {
    const rows = [3, 1, 2].map((n) => ({ objectId: `r${n}`, n, big: 'x', createdAt: `2026-01-0${n}` }))
    expect(runQuery(rows, { order: '-createdAt', limit: 2, skip: 1, keys: 'n', count: 1 })).toEqual({ count: 3, results: [{ objectId: 'r2', n: 2, createdAt: '2026-01-02' }, { objectId: 'r1', n: 1, createdAt: '2026-01-01' }] })
  })

  test('the filters the app writes', () => {
    expect(parseFilters('tags = "say \\"hi\\" AND more" AND type = textNote AND colorDescription CONTAINS Deep Blue')).toEqual([
      { field: 'tags', operator: '=', value: 'say "hi" AND more' }, { field: 'type', operator: '=', value: 'textNote' }, { field: 'colorDescription', operator: 'CONTAINS', value: 'Deep Blue' },
    ])
    const state = stateClauses({ todo: 'any', opened: 'unopened' }).join(' AND ')
    expect(parseFilters(state)).toEqual([{ field: 'todoStatus', operator: 'IN', value: ['todo', 'done'] }, { field: 'opened', operator: '!=', value: 'true' }])
  })

  test('search: every word, best match first, accents and case aside, nothing hidden or deleted', () => {
    const rows = [
      { objectId: '1', siteTitle: 'Cooking', textNote: '<p>a <b>crème</b> brulee</p>', createdAt: '1' },
      { objectId: '2', siteTitle: 'Crème brûlée', createdAt: '0', tags: ['Dessert'] },
      { objectId: '3', siteTitle: 'Creme', createdAt: '3' },
      { objectId: '4', siteTitle: 'Creme brulee', hiddenFrom: 'library', createdAt: '4' },
      { objectId: '5', siteTitle: 'Creme brulee', isDeleted: true, createdAt: '5' },
    ]
    const ids = (body) => search(rows, body).results.map((hit) => hit.objectId)
    expect(ids({ query: 'creme brul' })).toEqual(['2', '1'])
    expect(ids({})).toEqual(['3', '1', '2'])
    expect(ids({ orderBy: 'oldFirst' })).toEqual(['2', '1', '3'])
    expect(ids({ filters: 'tags = "dessert"' })).toEqual(['2'])
    expect(ids({ hiddenOnly: true })).toEqual([])
  })

  test('the to-do and opened filters find what the server would', () => {
    const rows = [
      { objectId: 'a', todoStatus: 'todo', createdAt: '4' },
      { objectId: 'b', todoStatus: 'done', openedAt: { __type: 'Date', iso: '2026-12-01T00:00:00.000Z' }, createdAt: '3' },
      { objectId: 'c', openedAt: { __type: 'Date', iso: '2026-12-01T00:00:00.000Z' }, createdAt: '2' },
      { objectId: 'd', createdAt: '1' },
    ]
    for (const todo of [null, 'any', 'todo', 'done']) {
      for (const opened of [null, 'opened', 'unopened']) {
        const { results } = search(rows, { filters: stateClauses({ todo, opened }).join(' AND ') })
        expect(results.map((hit) => hit.objectId)).toEqual(rows.filter((row) => matchesState(row, { todo, opened })).map((row) => row.objectId))
      }
    }
  })

  test('tags are counted once whatever their case', () => {
    expect(listTags([{ tags: ['A', 'b'] }, { tags: ['a'] }, { tags: ['a'], isDeleted: true }], {}).tags).toEqual([{ name: 'A', count: 2 }, { name: 'b', count: 1 }])
  })
})

describe('copying the library', () => {
  test('everything once, then only changes; private and purged rows leave', async () => {
    const rows = Array.from({ length: 450 }, (_, n) => server.add({ url: `https://x.com/${n}`, siteTitle: `${n}`, siteBody: '<p>long text</p>' }))
    server.add({ url: 'https://secret.example', hiddenFrom: 'everywhere' })
    await pull(library, server.deps)
    expect(library.rows.size).toBe(450)
    expect([...library.rows.values()].some((row) => row.siteBody)).toBe(false)

    server.edit(rows[3].objectId, { siteTitle: 'new' })
    server.edit(rows[4].objectId, { hiddenFrom: 'everywhere' })
    server.edit(rows[5].objectId, { isDeleted: true })
    server.rows.delete(rows[6].objectId)
    server.log = []
    await pull(library, server.deps, { full: true })
    expect(library.rows.get(rows[3].objectId).siteTitle).toBe('new')
    expect(library.rows.has(rows[4].objectId)).toBe(false)
    expect(library.rows.get(rows[5].objectId).isDeleted).toBe(true)
    expect(library.rows.has(rows[6].objectId)).toBe(false)
    expect(server.log.filter((line) => line === 'GET classes/websites').length).toBeLessThan(4)
  })

  test('hundreds of rows stamped at the same moment all arrive', async () => {
    const at = '2026-02-01T00:00:00.000Z'
    for (let n = 0; n < 700; n++) server.add({ url: `https://x.com/${n}`, updatedAt: at })
    await pull(library, server.deps)
    expect(library.rows.size).toBe(700)
  })

  test('articles are kept apart and come back with the bookmark', async () => {
    const { objectId } = server.add({ url: 'https://x.com', siteBody: '<p>The <b>article</b></p>', recipe: { steps: [1] } })
    await pull(library, server.deps)
    expect(await pullBodies(library, server.deps)).toBe(true)
    expect(await get(objectId)).toMatchObject({ siteBody: '<p>The <b>article</b></p>', recipe: { steps: [1] } })
    expect(library.rows.get(objectId).siteBody).toBe('The article')
    server.log = []
    await pullBodies(library, server.deps)
    expect(server.log).toEqual([])
  })

  test('a locked board keeps its name and loses its contents', async () => {
    const row = server.add({ url: 'https://x.com' })
    server.boards.set('board00001', { id: 'board00001', name: 'B', kind: 'board', updatedAt: '1' })
    server.members.push({ boardId: 'board00001', websiteId: row.objectId, addedAt: '1' })
    await pull(library, server.deps)
    expect((await v1('GET', 'boards/board00001')).items.length).toBe(1)
    Object.assign(server.boards.get('board00001'), { lockType: 'password', updatedAt: '2' })
    await pull(library, server.deps)
    expect(library.membersOf('board00001')).toEqual([])
    expect(v1('GET', 'boards/board00001')).rejects.toThrow()
    // Deleting it takes the password as well, so that waits for the server, and so does the folder it is in
    await expect(v1('DELETE', 'boards/board00001')).rejects.toThrow()
    server.boards.set('folder0001', { id: 'folder0001', name: 'F', kind: 'folder', path: [], updatedAt: '3' })
    Object.assign(server.boards.get('board00001'), { parentId: 'folder0001', path: ['folder0001'], updatedAt: '3' })
    await pull(library, server.deps)
    await expect(v1('DELETE', 'boards/folder0001')).rejects.toThrow()
    expect(library.ops).toEqual([])
  })

  test('a live update keeps the columns it does not carry, and drops the ones it no longer has', async () => {
    const row = server.add({ url: 'https://x.com', images: [{ url: 'a' }], pinned: true })
    await pull(library, server.deps)
    const { images, pinned, ...live } = row
    await storeLive(library, { ...live, siteTitle: 'T', updatedAt: server.tick() }, ['images'])
    expect(library.rows.get(row.objectId)).toMatchObject({ siteTitle: 'T', images: [{ url: 'a' }] })
    expect(library.rows.get(row.objectId).pinned).toBeUndefined()
  })
})

describe('working offline', () => {
  test('a saved link shows at once and becomes the real bookmark', async () => {
    await saveLink('https://example.com/page', 'custom01')
    const [hit] = (await v1('POST', 'search', { query: 'example' })).results
    expect(hit).toMatchObject({ url: 'https://example.com/page', siteTitle: 'example.com', customId: 'custom01' })
    expect(isTemporaryId(hit.objectId)).toBe(true)

    await flush(library, server.deps)
    await sync()
    expect([...library.rows.values()].map((row) => row.siteTitle)).toEqual(['Title of https://example.com/page'])
    expect(library.ops).toEqual([])
    expect((await get(hit.objectId)).objectId).toBe(theirs()[0].objectId)
  })

  test('notes that refer to each other keep their links, whichever is sent first', async () => {
    const first = await saveNote('<p>first</p>')
    const second = await saveNote(`<p>to <a href="${noteLinkHref(first)}" data-note-id="${first}">first</a></p>`)
    await edit(first, { textNote: `<p>first, see <a href="${noteLinkHref(second)}">second</a></p>`, tags: ['x'] })
    expect(await sync()).toEqual({ sent: 3 })

    const [a, b] = theirs()
    expect(a.textNote).toBe(`<p>first, see <a href="${noteLinkHref(b.objectId)}">second</a></p>`)
    expect(a.tags).toEqual(['x'])
    expect(b.textNote).toBe(`<p>to <a href="${noteLinkHref(a.objectId)}" data-note-id="${a.objectId}">first</a></p>`)
    expect(JSON.stringify([...library.rows.values()])).not.toContain('offline')
    expect(library.referencesOf(b.objectId)).toEqual([{ kind: 'note', id: a.objectId, label: 'first' }])
  })

  test('a note already on the server is corrected when what it links to gets its id', async () => {
    const note = server.add({ type: 'textNote', textNote: '<p>old</p>' })
    await pull(library, server.deps)
    await saveLink('https://example.com', 'custom02')
    const link = [...library.rows.keys()].find(isTemporaryId)
    await edit(note.objectId, { textNote: `<p>old <a href="${noteLinkHref(link)}">x</a></p>` })
    await sync()
    const real = theirs().find((row) => row.url)
    expect(server.rows.get(note.objectId).textNote).toBe(`<p>old <a href="${noteLinkHref(real.objectId)}">x</a></p>`)
    expect(library.ops).toEqual([])
  })

  test('a board made offline, filled, renamed and nested', async () => {
    const row = server.add({ url: 'https://x.com' })
    await pull(library, server.deps)
    const folder = (await v1('POST', 'boards', { name: 'Folder', kind: 'folder' })).board.id
    const board = (await v1('POST', 'boards', { name: 'Board', mode: 'manual', parentId: folder })).board.id
    const note = await saveNote('<p>n</p>')
    await v1('POST', `boards/${board}/bookmarks`, { websiteIds: [row.objectId, note] })
    await v1('PATCH', `boards/${board}`, { name: 'Renamed' })
    await v1('PATCH', `boards/${board}`, { color: '#fff' })
    expect(await v1('GET', `boards/${board}`)).toMatchObject({ totalBookmarks: 2, board: { name: 'Renamed', bookmarkCount: 2, path: [folder] } })
    expect((await v1('GET', `boards/bookmark/${note}`)).boards.map(({ id }) => id)).toEqual([board])

    await sync()
    const [f, b] = [...server.boards.values()]
    expect(b).toMatchObject({ name: 'Renamed', color: '#fff', parentId: f.id })
    expect(server.members.filter((member) => member.boardId === b.id).map((member) => server.rows.get(member.websiteId).textNote || 'link').sort()).toEqual(['<p>n</p>', 'link'])
    expect([...library.boards.keys()].sort()).toEqual([f.id, b.id].sort())
    expect(library.membersOf(b.id).length).toBe(2)
    expect(server.log.filter((line) => line.startsWith('PATCH')).length).toBe(1)
  })

  test('something made and deleted offline never reaches the server', async () => {
    const note = await saveNote('<p>n</p>')
    const kept = await saveNote('<p>kept</p>')
    const board = (await v1('POST', 'boards', { name: 'B', mode: 'manual' })).board.id
    await v1('POST', `boards/${board}/bookmarks`, { websiteIds: [note, kept] })
    await edit(note, { siteTitle: 'T' })
    await remove(note)
    expect(library.ops.map((op) => op.kind)).toEqual(['create', 'create', 'request'])
    await v1('DELETE', `boards/${board}`)
    await sync()
    expect(theirs().map((row) => row.textNote)).toEqual(['<p>kept</p>'])
    expect(server.boards.size).toBe(0)
  })

  test('delete, trash, restore, hide', async () => {
    const [a, b] = [server.add({ url: 'https://a.com' }), server.add({ url: 'https://b.com' })]
    await pull(library, server.deps)
    await remove(a.objectId, b.objectId)
    expect((await v1('POST', 'search', {})).results).toEqual([])
    expect((await v1('GET', 'bookmarks/trash')).bookmarks.length).toBe(2)
    await v1('POST', 'bookmarks/restore', { ids: [a.objectId] })
    await v1('POST', 'bookmarks/visibility', { ids: [a.objectId], hiddenFrom: 'everywhere' })
    expect(library.rows.has(a.objectId)).toBe(false)
    await sync()
    expect(server.rows.get(a.objectId)).toMatchObject({ isDeleted: false, hiddenFrom: 'everywhere' })
    expect(server.rows.get(b.objectId).isDeleted).toBe(true)
    expect(library.rows.has(a.objectId)).toBe(false)
  })

  test('adding to a board and taking out again leaves nothing to send', async () => {
    const row = server.add({ url: 'https://a.com' })
    server.boards.set('board00001', { id: 'board00001', name: 'B', kind: 'board', updatedAt: '1' })
    await pull(library, server.deps)
    await v1('POST', 'boards/board00001/bookmarks', { websiteIds: [row.objectId] })
    await v1('DELETE', `boards/board00001/bookmarks/${row.objectId}`)
    expect(library.ops).toEqual([])
    expect(library.boards.get('board00001').bookmarkCount).toBe(0)
  })

  test('a picture in a note is uploaded, and the note points at the upload', async () => {
    const { url } = await local.parse({ method: 'POST', path: 'files/cat.png', data: { base64: btoa('x'), _ContentType: 'image/png' } })
    await saveNote(`<p><img src="${url}"></p>`)
    await sync()
    expect(theirs()[0].textNote).toBe('<p><img src="https://files.example/cat.png"></p>')
  })

  test('what needs a server says so; a small request answers what it last did', async () => {
    expect(v1('POST', 'bookmarks/abc/transcribe')).rejects.toMatchObject({ offline: true })
    await storage.write({ put: { answers: [{ key: 'GET /api/v1/me/entitlements', body: { plan: 'x' } }] } })
    expect(await v1('GET', 'me/entitlements')).toEqual({ plan: 'x' })
  })

  test('it is all still there after a reload', async () => {
    const note = await saveNote('<p>n</p>')
    await edit(note, { textNote: '<p>edited</p>' })
    library = await Library.open(storage)
    expect(library.rows.get(note).textNote).toBe('<p>edited</p>')
    expect(library.ops.length).toBe(2)
  })
})

describe('coming back', () => {
  test('a note edited on both sides keeps both edits; tags add up; a title takes the last write', async () => {
    const row = server.add({ type: 'textNote', textNote: '<p>a</p><p>b</p>', tags: ['x', 'y'], siteTitle: 'T', siteNotes: 'one\ntwo' })
    await pull(library, server.deps)
    await edit(row.objectId, { textNote: '<p>a!</p><p>b</p>' })
    await edit(row.objectId, { textNote: '<p>A!</p><p>b</p>', tags: ['y', 'mine'], siteTitle: 'Mine', siteNotes: 'one\ntwo\nthree' })
    expect(library.ops.length).toBe(1)
    server.edit(row.objectId, { textNote: '<p>a</p><p>b</p><p>theirs</p>', tags: ['x', 'y', 'their'], siteTitle: 'Theirs', siteNotes: 'ONE\ntwo' })
    await sync()
    expect(server.rows.get(row.objectId)).toMatchObject({ textNote: '<p>A!</p><p>b</p><p>theirs</p>', tags: ['y', 'their', 'mine'], siteTitle: 'Mine', siteNotes: 'ONE\ntwo\nthree' })
    expect(library.rows.get(row.objectId).textNote).toBe('<p>A!</p><p>b</p><p>theirs</p>')
  })

  test('to-dos and reminders: whatever was done last is what the server ends up with', async () => {
    const at = (day) => ({ __type: 'Date', iso: `2026-12-${day}T09:00:00.000Z` })
    const gone = { __op: 'Delete' }
    const steps = { // as `setTodoStatus` and `setReminder` send them
      todo: { todoStatus: 'todo' },
      done: { todoStatus: 'done', remindAt: gone, remindVia: gone },
      none: { todoStatus: gone, remindAt: gone, remindVia: gone },
      remind: { todoStatus: 'todo', remindAt: at(28), remindVia: 'email' },
      quiet: { remindAt: gone, remindVia: gone },
    }
    const state = (row) => [row.todoStatus, row.remindAt?.iso, row.remindVia]
    const starts = [{}, { todoStatus: 'todo', remindAt: at(26), remindVia: 'notification' }, { todoStatus: 'done', doneAt: at(20) }]
    for (const start of starts) {
      for (const first of Object.keys(steps)) {
        for (const second of Object.keys(steps)) {
          const row = server.add({ siteTitle: 'T', url: 'https://x.com', ...start })
          await pull(library, server.deps)
          await edit(row.objectId, steps[first])
          await edit(row.objectId, steps[second])
          const wanted = state(library.rows.get(row.objectId))
          const { fields = {} } = library.ops.find((op) => op.id === row.objectId) || {}

          // The save trigger of the real server, over the one request that is sent.
          const saved = { ...server.rows.get(row.objectId) }
          for (const [column, value] of Object.entries(fields)) value?.__op ? delete saved[column] : (saved[column] = value)
          normaliseTodoState({
            dirty: (column) => column in fields, get: (column) => saved[column],
            set: (column, value) => { saved[column] = value }, unset: (column) => { delete saved[column] },
          })
          expect([first, second, ...state(saved)]).toEqual([first, second, ...wanted])
          await sync()
          expect(state(library.rows.get(row.objectId))).toEqual(wanted)
        }
      }
    }
  })

  test('a reminder moved here keeps its channel, even if the old one went out meanwhile', async () => {
    const at = (day) => ({ __type: 'Date', iso: `2026-12-${day}T09:00:00.000Z` })
    const row = server.add({ todoStatus: 'todo', remindAt: at(26), remindVia: 'notification', url: 'https://x.com' })
    await pull(library, server.deps)
    await edit(row.objectId, { todoStatus: 'todo', remindAt: at(28), remindVia: 'notification' })
    server.edit(row.objectId, { remindAt: undefined, remindVia: undefined })
    await sync()
    expect(server.rows.get(row.objectId)).toMatchObject({ todoStatus: 'todo', remindAt: at(28), remindVia: 'notification' })
  })

  test('a pull does not undo what is still waiting', async () => {
    const row = server.add({ siteTitle: 'T', url: 'https://x.com' })
    await pull(library, server.deps)
    await edit(row.objectId, { siteTitle: 'Mine' })
    server.edit(row.objectId, { siteDescription: 'D' })
    await pull(library, server.deps)
    expect(library.rows.get(row.objectId)).toMatchObject({ siteTitle: 'Mine', siteDescription: 'D' })
  })

  test('the connection drops halfway: nothing is lost and nothing is sent twice', async () => {
    await saveNote('<p>1</p>')
    await saveNote('<p>2</p>')
    server.loseAnswers = 1 // the first note arrives, its answer does not
    expect(await flush(library, server.deps)).toEqual({ sent: 0, stopped: 'offline' })
    expect(library.ops.length).toBe(2)
    expect(await sync()).toMatchObject({ sent: 2 })
    expect(theirs().map((row) => row.textNote)).toEqual(['<p>1</p>', '<p>2</p>'])
    expect(library.rows.size).toBe(2)
  })

  test('a board whose answer was lost is not made twice', async () => {
    await v1('POST', 'boards', { name: 'B', mode: 'manual' })
    server.loseAnswers = 1
    await flush(library, server.deps)
    await sync()
    expect(server.boards.size).toBe(1)
    expect(library.boards.size).toBe(1)
  })

  test('a tab closed while sending: the next one carries on', async () => {
    await saveNote('<p>1</p>')
    await library.commit({ put: { outbox: library.ops.map((op) => ({ ...op, status: 'sending' })) } })
    server.add({ type: 'textNote', textNote: '<p>1</p>', customId: library.ops[0].customId })
    await sync()
    expect(theirs().length).toBe(1)
    expect(library.ops).toEqual([])
  })

  test('a refused change is set aside and the rest goes on', async () => {
    const [a, b] = [server.add({ siteTitle: 'a', url: 'a' }), server.add({ siteTitle: 'b', url: 'b' })]
    await pull(library, server.deps)
    await edit(a.objectId, { siteTitle: 'bad' })
    server.refuse = 'Title not allowed'
    await remove(b.objectId)
    expect(await flush(library, server.deps)).toEqual({ sent: 1 })
    expect(library.failed).toMatchObject([{ kind: 'update', error: 'Title not allowed', title: 'bad' }])
    expect(server.rows.get(b.objectId).isDeleted).toBe(true)
    await pull(library, server.deps, { full: true })
  })

  test('over the limit: the note waits with its reason, and what depends on it waits too', async () => {
    const note = await saveNote('<p>n</p>')
    await edit(note, { siteTitle: 'T' })
    server.full = true
    await flush(library, server.deps)
    expect(library.failed).toMatchObject([{ kind: 'create', error: 'Bookmark limit reached' }])
    expect(library.ops.length).toBe(2)
    server.full = false
    await library.commit({ put: { outbox: library.failed.map((op) => ({ ...op, status: 'queued' })) } })
    await sync()
    expect(theirs()).toMatchObject([{ textNote: '<p>n</p>', siteTitle: 'T' }])
  })

  test('a note purged elsewhere while it was edited here is saved again', async () => {
    const row = server.add({ type: 'textNote', textNote: '<p>a</p>', tags: ['x'] })
    await pull(library, server.deps)
    await edit(row.objectId, { textNote: '<p>precious</p>' })
    server.rows.delete(row.objectId)
    await sync()
    expect(theirs()).toMatchObject([{ textNote: '<p>precious</p>', tags: ['x'] }])
  })

  test('writing on while the last edit is being sent', async () => {
    const row = server.add({ type: 'textNote', textNote: '<p>a</p>' })
    await pull(library, server.deps)
    await edit(row.objectId, { textNote: '<p>a</p><p>b</p>' })
    const put = server.parse
    const deps = { ...server.deps, parse: async (method, path, data) => {
      if (method === 'PUT' && !data.textNote.includes('c')) await edit(row.objectId, { textNote: '<p>a</p><p>b</p><p>c</p>' })
      return put(method, path, data)
    } }
    await flush(library, deps)
    expect(server.rows.get(row.objectId).textNote).toBe('<p>a</p><p>b</p><p>c</p>')
    expect(library.rows.get(row.objectId).textNote).toBe('<p>a</p><p>b</p><p>c</p>')
    expect(library.ops).toEqual([])
  })
})

test('which failures mean there is no server', () => {
  expect([new TypeError('Failed to fetch'), { statusCode: 503 }, { code: 100 }, Object.assign(new Error('x'), { name: 'FetchError' }), { offline: true }, Object.assign(new Error('Failed to fetch'), { code: undefined })].every(isUnreachable)).toBe(true)
  expect([{ statusCode: 500 }, { statusCode: 404 }, { code: 101 }, { code: 209 }, Object.assign(new Error('x'), { name: 'AbortError' }), new Error('bug'), null].some(isUnreachable)).toBe(false)
})

test('board and tag links survive in notes', () => {
  expect(boardLinkHref('board00001')).toBe('https://webbites.io/app?board=board00001')
  expect(tagLinkHref('a b')).toBe('https://webbites.io/app?tag=a%20b')
})
