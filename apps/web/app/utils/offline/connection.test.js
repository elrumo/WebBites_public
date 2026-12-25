import { beforeEach, expect, test } from 'bun:test'
import { Connection } from './connection'
import { Library, isTemporaryId } from './library'
import { memoryStorage } from './storage'

const USER = 'user123456'
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

let isUp
let sent
let env
let connection
const failed = () => Object.assign(new Error('Failed to fetch'), { name: 'FetchError' })
const saveNote = (text) => connection.api({ method: 'POST', path: '/api/saveTextNote', body: { noteToSave: { textNote: text, tags: [] } } }, env.next)

beforeEach(async () => {
  isUp = true
  sent = []
  const rows = []
  const request = async (call) => {
    sent.push(call)
    if (!isUp) throw failed()
    if (call.path === '/api/saveTextNote') {
      rows.push({ objectId: `server000${rows.length}`, type: 'textNote', customId: call.body.noteToSave.customId, textNote: call.body.noteToSave.textNote, updatedAt: '2026-01-01T00:00:00.000Z' })
      if (env.losesAnswer) { env.losesAnswer = false; isUp = false; throw failed() }
      return { savedNoteId: { status: 'ok', websiteId: rows.at(-1).objectId } }
    }
    if (call.path.startsWith('/api/v1/boards')) return { boards: [] }
    if (call.path === '/api/v1/me/entitlements') return { plan: 'pro' }
    return { success: true }
  }
  env = {
    next: request, api: request,
    parse: async (method, path, data) => {
      if (!isUp) throw Object.assign(new Error('XMLHttpRequest failed'), { code: 100 })
      if (method === 'PUT') { Object.assign(rows.find((row) => path.endsWith(row.objectId)), data); return { updatedAt: '2026-01-02T00:00:00.000Z' } }
      const wanted = data.where?.customId?.$in
      return { results: rows.filter((row) => !wanted || wanted.includes(row.customId)), ...rows.find((row) => path.endsWith(row.objectId)) }
    },
    probe: async () => isUp, isOnLine: () => true, open: async () => Library.open(memoryStorage()),
    exclusive: async (work) => { await work(); return true }, onReturn: () => { env.returned = true }, rows,
  }
  connection = new Connection(env)
  await connection.start(USER)
})

test('online, the server answers and nothing is queued', async () => {
  expect(await saveNote('<p>a</p>')).toEqual({ savedNoteId: { status: 'ok', websiteId: 'server0000' } })
  expect(connection.mode).toBe('online')
  expect(connection.library.ops).toEqual([])
})

test('a save that finds nobody there is kept, and goes out when the server is back', async () => {
  isUp = false
  const { savedNoteId } = await saveNote('<p>a</p>')
  expect(isTemporaryId(savedNoteId.websiteId)).toBe(true)
  expect(connection.mode).toBe('offline')

  await connection.check()
  expect(connection.mode).toBe('offline')
  const before = sent.length
  await saveNote('<p>b</p>')
  expect(sent.length).toBe(before) // nobody is asked while there is nobody

  isUp = true
  await connection.check()
  expect(connection.mode).toBe('online')
  expect(env.returned).toBe(true)
  expect(env.rows.map((row) => row.textNote)).toEqual(['<p>a</p>', '<p>b</p>'])
})

test('a save that arrived without its answer is not made twice', async () => {
  env.losesAnswer = true
  await saveNote('<p>a</p>')
  expect(connection.library.ops[0].tries).toBe(1)
  isUp = true
  await connection.check()
  expect(env.rows.length).toBe(1)
  expect([...connection.library.rows.keys()]).toEqual(['server0000'])
})

test('an open bookmark keeps working under its old id once it has a real one', async () => {
  isUp = false
  const { savedNoteId: { websiteId } } = await saveNote('<p>a</p>')
  isUp = true
  await connection.check()
  let asked
  await connection.parse({ method: 'PUT', path: `classes/websites/${websiteId}`, data: { textNote: '<p>b</p>' } }, async (call) => { asked = call; return { updatedAt: '2026-01-03T00:00:00.000Z' } })
  expect(asked.path).toBe('classes/websites/server0000')
  await settle()
  expect(connection.library.rows.get('server0000')).toMatchObject({ textNote: '<p>b</p>', updatedAt: '2026-01-03T00:00:00.000Z' })
})

test('a server error is not an outage', async () => {
  const refuse = async () => { throw Object.assign(new Error('no'), { statusCode: 500 }) }
  expect(connection.api({ method: 'GET', path: '/api/v1/tags' }, refuse)).rejects.toMatchObject({ statusCode: 500 })
  await settle()
  expect(connection.mode).toBe('online')
})

test('small answers are shown again offline', async () => {
  await connection.api({ method: 'GET', path: '/api/v1/me/entitlements' }, env.next)
  await settle()
  isUp = false
  expect(await connection.api({ method: 'GET', path: '/api/v1/me/entitlements' }, env.next)).toEqual({ plan: 'pro' })
})

test('a connection that carries nothing: the answer comes from here once the server is known to be gone', async () => {
  env.slowMs = 5
  const never = () => new Promise(() => {})
  let isDone = false
  const answer = connection.api({ method: 'GET', path: '/api/v1/tags' }, never).then((value) => { isDone = true; return value })
  await settle(30)
  expect(isDone).toBe(false) // slow, but there
  isUp = false
  expect((await answer).tags).toEqual([])
  expect(connection.mode).toBe('offline')
})

test('signing in is never answered here', async () => {
  isUp = false
  expect(connection.api({ method: 'POST', path: '/api/auth/login' }, env.next)).rejects.toThrow('Failed to fetch')
  await settle()
  expect(connection.mode).toBe('online')
})
