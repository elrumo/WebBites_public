import Parse from 'parse/node.js'
import { HTTPError } from 'nitro/h3'
import { LRUCache } from 'lru-cache'
import { captureException } from '#root/server/utils/sentry.js'
import { singleFlight } from './singleFlight.ts'

// Whose session each token was the last time it checked out. A token never changes hands, so this can
// be trusted about who; it says nothing about whether the session still stands.
const owners = new LRUCache({ max: 10_000 })

/** The user id a token belongs to, if known. Never enough to answer a request: see middleware/api-key.ts. */
export function sessionOwner(sessionToken) {
  return owners.get(sessionToken)
}

// What a Parse session token looks like (`r:` and 32 hex characters). The
// pattern is looser than that on purpose, but it is a string and nothing else.
const SESSION_TOKEN_PATTERN = /^r:[A-Za-z0-9]{8,128}$/

/**
 * Verify a session token and return the associated user.
 *
 * Asked of Parse every time. Sessions used to be cached for up to two hours (memory, then Redis), and
 * nothing tells this server when Parse ends one (a client's own sign-out, a password change), so a
 * signed-out session kept working here. The lookup is one indexed read (apps/parse/src/indexes.js),
 * and the requests a client sends together when it opens share it. Within one request use
 * `validateParseToken(event)`, which keeps the answer on the event.
 *
 * @param {string} sessionToken - The session token to verify
 * @returns {Promise<Object|null>} The Parse User object, or null when the session does not exist or has expired
 * @throws {HTTPError} 503 when the lookup itself fails (Parse or Mongo unreachable, a timeout)
 */
export async function verifySession(sessionToken) {
  // A token is a string of a known shape. Several routes hand this function a
  // value straight out of a JSON body, and Parse's `equalTo` takes an object
  // as a query constraint: `{"$regex": "^r:0"}` matched whichever session
  // began that way, under the master key, which made any such route a
  // yes/no oracle for reading other people's session tokens a character at a
  // time.
  if (typeof sessionToken !== 'string' || !SESSION_TOKEN_PATTERN.test(sessionToken)) {
    return null
  }

  return singleFlight(`session:${sessionToken}`, () => lookUpSession(sessionToken))
}

async function lookUpSession(sessionToken) {
  // Initialize Parse if needed
  if (!Parse.applicationId || !Parse.serverURL) {
    Parse.initialize(
      process.env.VITE_PARSE_ID,
      process.env.VITE_PARSE_JS_KEY,
      process.env.VITE_PARSE_MASTER_KEY
    )
    Parse.serverURL = process.env.VITE_PARSE_URL
  }

  try {
    const query = new Parse.Query('_Session')
    query.equalTo('sessionToken', sessionToken)
    query.include('user')
    const session = await query.first({ useMasterKey: true })

    if (!session) {
      return null
    }

    const user = session.get('user')
    if (!user) return null

    // Parse rejects an expired session but leaves the row in place, and this
    // lookup uses the master key, so without this check a token Parse itself
    // had stopped honouring kept working here indefinitely.
    const expiresAt = session.get('expiresAt')
    if (expiresAt instanceof Date && expiresAt.getTime() <= Date.now()) return null

    owners.set(sessionToken, user.id)
    return user
  } catch (error) {
    console.error('Error validating session token:', error)
    captureException(error, {
      tags: {
        component: 'sessionCache',
        operation: 'verifySession'
      },
      contexts: {
        session: {
          hasToken: !!sessionToken,
          tokenPrefix: sessionToken ? sessionToken.substring(0, 10) + '...' : null
        }
      }
    })
    // A failed lookup says nothing about the session. Answered as null it was
    // a 401, which clients take for a dead session: a Mongo outage
    // (2026-12-04 to 12-07) signed users out this way.
    throw new HTTPError({ statusCode: 503, statusMessage: 'Session check unavailable, try again shortly' })
  }
}
