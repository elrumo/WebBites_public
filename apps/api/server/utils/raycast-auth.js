import { HTTPError, getHeader } from 'nitro/h3'
import { verifySession } from './sessionCache.js'

export async function validateParseToken(event) {
  const authHeader = getHeader(event, 'authorization')

  // const allHeaders = getHeaders(event)
  // console.log('allHeaders', allHeaders)

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new HTTPError({
      statusCode: 401,
      statusMessage: 'Missing or invalid authorization header'
    })
  }

  const sessionToken = authHeader.substring(7)

  // The api-key middleware has already checked this request's session.
  if (event.context.session?.sessionToken === sessionToken) return event.context.session

  // Throws 503 when the lookup fails: that is not a bad token, so not a 401.
  const user = await verifySession(sessionToken)

  if (!user) {
    throw new HTTPError({
      statusCode: 401,
      statusMessage: 'Invalid or expired session token'
    })
  }

  event.context.session = {
    userId: user.id,
    username: user.get('username'),
    email: user.get('email'),
    sessionToken: sessionToken,
    user: user
  }
  return event.context.session
}

export async function requireRaycastAuth(event) {
  const user = await validateParseToken(event)
  event.context.raycastUser = user
  return user
}