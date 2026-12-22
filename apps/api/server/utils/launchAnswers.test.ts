/**
 * Run with:  npm run test:launchAnswers
 *
 * What makes the first requests of a session quick must not make them old or anyone else's: identical
 * searches are merged only while they run and only for one user, a 304 needs the same answer, and the
 * Parse SDK keeps its connections without changing how it fails.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import Parse from 'parse/node.js'
import { H3 } from 'nitro/h3'
import { useKeepAliveParse } from './parseTransport'
import etag from '../middleware/0-etag'
import { getBoardsForUser } from './boardUtils'
import search from '../routes/v1/search/index.post'

let pass = 0, fail = 0
const check = (name: string, ok: boolean) => { ok ? pass++ : (fail++, console.error('FAIL', name)) }
const listen = (handler: http.RequestListener) => new Promise<http.Server>((resolve) => {
  const server = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(server))
})
const urlOf = (server: http.Server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`

async function searches() {
  // A Meilisearch that answers with who was asked for and how many searches it has served.
  const realFetch = globalThis.fetch
  let served = 0
  globalThis.fetch = (async (input: any, init: any) => {
    const url = String(input?.url ?? input)
    if (!url.includes('/search')) return Response.json(['isDeleted', 'hiddenFrom'])
    const n = ++served
    const { filter } = JSON.parse(init.body)
    await new Promise((r) => setTimeout(r, 10))
    return Response.json({ hits: [{ objectId: `${filter[0]} #${n}` }], estimatedTotalHits: 1 })
  }) as any

  const app = new H3()
  app.use((event) => { event.context.apiKey = { key: 'k', userId: event.req.headers.get('x-user') } })
  app.post('/', search as any)
  const ask = (user: string, body = {}) => app.request('/', {
    method: 'POST', headers: { 'x-user': user, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => r.json()).then((r: any) => r.results?.[0])

  const [a1, a2, b] = await Promise.all([ask('anna'), ask('anna'), ask('ben')])
  check('the same search at the same moment runs once', served === 2 && a1.objectId === a2.objectId)
  check('two users are never merged', a1.objectId.includes('"anna"') && b.objectId.includes('"ben"'))
  check('a search a moment later is a new one', (await ask('anna')).objectId.endsWith('#3'))
  await Promise.all([ask('anna'), ask('anna', { hiddenOnly: true }), ask('anna', { deletedOnly: true })])
  check('library, Private and trash are never merged', served === 6)
  check('a blank search still says nothing matched', JSON.stringify(a1._matchesPosition) === '{}')
  globalThis.fetch = realFetch
}

async function conditional() {
  let answer: any = { boards: [1] }
  let signedIn = true
  const app = new H3()
  app.use(etag as any)
  app.use((event) => { if (signedIn) event.context.session = { userId: 'u1' } })
  app.get('/', () => answer)
  const get = (tag?: string) => app.request('/', { headers: tag ? { 'if-none-match': tag } : {} })

  const first = await get()
  const tag = first.headers.get('etag')!
  check('same body as before', await first.text() === '{"boards":[1]}' && first.headers.get('content-type')!.startsWith('application/json'))
  check('never for the CDN', first.headers.get('cache-control') === 'private, no-cache')
  const again = await get(tag)
  check('unchanged: an empty 304', again.status === 304 && await again.text() === '')
  check('unchanged, through a proxy that dropped W/', (await get(tag.replace('W/', ''))).status === 304)
  answer = { boards: [1, 2] }
  check('changed: the new answer', await (await get(tag)).text() === '{"boards":[1,2]}')
  signedIn = false
  check('signed out: no tag', !(await get(tag)).headers.has('etag'))
}

async function transport() {
  let connections = 0
  const server = await listen((req, res) => {
    req.resume().on('end', () => {
      const found = req.url!.includes('Good')
      res.writeHead(found ? 200 : 400, { 'content-type': 'application/json' })
      res.end(JSON.stringify(found ? { results: [{ objectId: 'x', name: 'é' }] } : { code: 119, error: 'not allowed' }))
    })
  })
  server.on('connection', () => connections++)
  Parse.serverURL = urlOf(server)
  const find = (name: string) => new Parse.Query(name).find({ useMasterKey: true })

  for (let i = 0; i < 5; i++) await find('Good')
  // Node's fetch may open a second one before the first is back in its pool.
  check('five queries share connections', connections <= 2)
  check('the row arrives', (await find('Good'))[0].get('name') === 'é')
  check('a refusal keeps its code', await find('Bad').then(() => 0, (error) => error.code) === 119)
  await new Promise((resolve) => { server.close(resolve); server.closeAllConnections() })
  Parse.CoreManager.set('REQUEST_ATTEMPT_LIMIT', 2)
  check('no server: an error, not a hang', await find('Good').then(() => false, () => true))
}

// Listing boards may start before the session check, but it also gives old boards a colour, which is a write.
async function boardColours() {
  let saves = 0
  const server = await listen((req, res) => {
    let body = ''
    req.on('data', (chunk) => { body += chunk }).on('end', () => {
      res.setHeader('content-type', 'application/json')
      if (req.url!.includes('/batch')) { saves++; return res.end(JSON.stringify([{ success: { updatedAt: new Date().toISOString() } }])) }
      const mine = req.url!.endsWith('/classes/boards') && body.includes('"owner"')
      res.end(JSON.stringify({ results: mine ? [{ objectId: 'b1', title: 'Old', createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z' }] : [] }))
    })
  })
  Parse.serverURL = urlOf(server)
  const user = Parse.User.createWithoutData('u1') as Parse.User
  const refused = await getBoardsForUser(user, 200, { beforeWrite: async () => { throw new Error('session ended') } }).then(() => false, () => true)
  check('ended session: no colour is saved', refused && saves === 0)
  const boards = await getBoardsForUser(user, 200, { beforeWrite: async () => {} })
  check('valid session: the board gets one', boards.length === 1 && Boolean(boards[0].color) && saves === 1)
  server.close(); server.closeAllConnections()
}

async function main() {
  useKeepAliveParse()
  Parse.initialize('app', 'js', 'master')
  await searches()
  await conditional()
  await boardColours()
  await transport()
  console.log(`\nlaunchAnswers: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
