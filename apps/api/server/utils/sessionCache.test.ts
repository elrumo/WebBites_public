/**
 * Run with:  npm run test:sessionCache
 *
 * verifySession answers null only for a session that is not there (a 401
 * upstream, and clients sign out on a 401). A lookup that fails is a 503, so a
 * Parse or Mongo outage never reads as "signed out".
 *
 * An answer is never kept: a session that ends, however it ends, is refused by the very next request.
 */
import Parse from 'parse/node.js'
import { verifySession } from './sessionCache.js'
import { validateParseToken } from './raycast-auth.js'
import { requireUserId } from './requireUser'
import { H3, HTTPError } from 'nitro/h3'
import gate from '../middleware/api-key'

let pass = 0, fail = 0
const check = (name: string, ok: boolean) => { ok ? pass++ : (fail++, console.error('FAIL', name)) }

// Never reached: the query's `first` is stubbed below.
Parse.initialize('test', 'js', 'master')
Parse.serverURL = 'http://127.0.0.1:9/parse'

let answer: () => Promise<any> = async () => undefined
Parse.Query.prototype.first = function () { return answer() } as any

const user = { id: 'u1', get: () => undefined }
const session = (attrs: Record<string, unknown>) => ({ get: (key: string) => attrs[key] })
const token = (n: number) => 'r:' + String(n).padStart(32, '0')
const failureOf = (promise: Promise<unknown>) => promise.then(() => null, (error) => error)

async function main() {
  answer = async () => undefined
  check('no session row: null', await verifySession(token(1)) === null)

  answer = async () => session({ user, expiresAt: new Date(Date.now() - 1000) })
  check('expired session: null', await verifySession(token(2)) === null)

  answer = async () => session({ user, expiresAt: new Date(Date.now() + 60_000) })
  check('live session: its user', await verifySession(token(3)) === user)

  answer = async () => { throw new Error('a malformed token must not reach the query') }
  check('malformed token: null, no lookup', await verifySession({ $regex: '^r:' } as any) === null)

  answer = async () => { throw new Parse.Error(1, 'Mongo unreachable') }
  const mongoDown = await failureOf(verifySession(token(4)))
  check('Parse error 1 (Mongo down): throws 503', mongoDown?.statusCode === 503)

  answer = async () => { throw new Parse.Error(100, 'XMLHttpRequest failed') }
  const networkDown = await failureOf(verifySession(token(5)))
  check('network failure: throws 503', networkDown?.statusCode === 503)

  // Signed out through Parse itself: nothing told this server.
  answer = async () => session({ user })
  check('signed in: accepted', await verifySession(token(6)) === user)
  answer = async () => undefined
  check('signed out since: refused at once', await verifySession(token(6)) === null)

  // The requests a client opens with share one lookup; the next one asks again, also after a failure.
  let lookups = 0
  answer = async () => { lookups++; await new Promise((r) => setTimeout(r, 5)); return session({ user }) }
  await Promise.all(Array.from({ length: 7 }, () => verifySession(token(7))))
  check('7 requests at once: one lookup', lookups === 1)
  await verifySession(token(7))
  check('a later request: its own lookup', lookups === 2)
  await Promise.all([verifySession(token(7)), verifySession(token(8))])
  check('two sessions are never merged', lookups === 4)
  answer = async () => { throw new Parse.Error(1, 'Mongo unreachable') }
  await failureOf(verifySession(token(7)))
  answer = async () => session({ user })
  check('a failed lookup is not kept', await verifySession(token(7)) === user)

  // One request asks once, however many helpers check it, and only for the token it was checked with.
  const eventWith = (t: string) => ({ req: new Request('http://x/', { headers: { authorization: `Bearer ${t}` } }), context: {} }) as any
  const event = eventWith(token(9))
  lookups = 0
  answer = async () => { lookups++; return session({ user }) }
  await validateParseToken(event)
  await validateParseToken(event)
  check('requireUserId reuses it', await requireUserId(event) === 'u1' && lookups === 1)
  const other = eventWith(token(10))
  other.context = event.context
  await validateParseToken(other)
  check('another token is looked up', lookups === 2)

  // The gate lets a known session's read start while the check runs. Nothing gets out if it fails.
  let ran = 0
  const app = new H3()
  app.use(gate as any)
  app.get('/v1/tags', async (e) => { ran++; return { owner: await requireUserId(e) } })
  app.get('/v1/boards/:id', () => { ran++; throw new HTTPError({ statusCode: 404 }) })
  app.get('/v1/backups', async (e) => { ran++; return { owner: await requireUserId(e) } })
  const ask = (path: string, n: number) => app.request(path, { headers: { authorization: `Bearer ${token(n)}` } })
  let release = () => {}
  const slowly = (value: any) => () => new Promise((resolve) => { release = () => resolve(value) })

  answer = slowly(session({ user }))
  let pending = ask('/v1/tags', 20)
  await new Promise((r) => setTimeout(r, 20))
  check('unknown session: the route waits for the check', ran === 0)
  release()
  check('and answers once it passes', (await (await pending).json()).owner === 'u1')

  ran = 0
  pending = ask('/v1/tags', 20)
  await new Promise((r) => setTimeout(r, 20))
  check('known session: the read starts at once', ran === 1)
  let out = false
  pending.then(() => { out = true })
  await new Promise((r) => setTimeout(r, 20))
  check('but its answer is held', !out)
  release()
  check('until the check passes', (await pending).status === 200)

  answer = async () => { await new Promise((r) => setTimeout(r, 20)); return undefined }
  const ended = await ask('/v1/tags', 20)
  check('ended session: 401 and nothing of the answer', ended.status === 401 && !(await ended.text()).includes('u1'))
  check('ended session: 401 even when the route failed first', (await ask('/v1/boards/x', 20)).status === 401)
  ran = 0
  check('ended session: other routes never start', (await ask('/v1/backups', 20)).status === 401 && ran === 0)
  answer = async () => { throw new Parse.Error(1, 'Mongo unreachable') }
  check('check unavailable: 503', (await ask('/v1/tags', 20)).status === 503)

  console.log(`\nsessionCache: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
