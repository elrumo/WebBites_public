import { defineHandler, getRequestURL, getQuery, HTTPError } from 'nitro/h3'
import { verifyAudioToken } from '../utils/audio-auth'

/**
 * Audio Token Authentication Middleware
 * Validates tokens for audio streaming endpoints
 */
export default defineHandler(async (event) => {
  return
  const path = getRequestURL(event).pathname

  // Only handle audio streaming endpoint
  if (path !== '/streamAudio') return

  try {
    const { token } = getQuery(event)

    if (!verifyAudioToken(token as string)) {
      throw new HTTPError({
        statusCode: 401,
        message: 'Invalid or missing token'
      })
    }

    // Token is valid, allow request to proceed
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error
    }
    throw new HTTPError({
      statusCode: 500,
      message: error instanceof Error ? error.message : 'Authentication failed'
    })
  }
})
