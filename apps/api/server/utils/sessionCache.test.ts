/**
 * Run with:  npm run test:sessionCache
 *
 * verifySession answers null only for a session that is not there (a 401
 * upstream, and clients sign out on a 401). A lookup that fails is a 503, so a
 * Parse or Mongo outage never reads as "signed out".
 */
import Parse from 'parse/node.js'
import { verifySession } from './sessionCache.js'

let pass = 0, fail = 0
const check = (name: string, ok: boolean) => { ok ? pass++ : (fail++, console.error('FAIL', name)) }

// Never reached: the query's `first` is stubbed below.
Parse.initialize('test', 'js', 'master')
Parse.serverURL = 'http://127.0.0.1:9/parse'

let answer: () => Promise<any> = async () => undefined
Parse.Query.prototype.first = function () { return answer() } as any

const user = { id: 'u1', toJSON: () => ({ objectId: 'u1' }) }
const session = (attrs: Record<string, unknown>) => ({ get: (key: string) => attrs[key] })
// Each case its own token: a found session is cached.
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

  console.log(`\nsessionCache: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
