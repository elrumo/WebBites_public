import { backendBaseUrl } from '../../utils/internalUrls'
import { invalidateSession } from '../../utils/sessionCache'

export default defineEventHandler(async (event) => {
  try {
    // Get session token before clearing
    const sessionToken = getCookie(event, 'parse.session')
    
    // Invalidate from cache
    if (sessionToken) {
      invalidateSession(sessionToken)
    }
    
    // The key made for this browser ends with it: the API retires the one it is handed here.
    const apiKey = getCookie(event, 'wb_api_key')
    if (apiKey) {
      await fetch(`${backendBaseUrl()}v1/auth/logout`, {
        method: 'POST',
        headers: { cookie: `wb_api_key=${encodeURIComponent(apiKey)}` },
        signal: AbortSignal.timeout(3000),
      }).catch((error) => console.warn('[logout] could not retire the API key:', error?.message))
    }

    // Clear API key cookie
    deleteCookie(event, 'wb_api_key')
    
    // Clear Parse session cookie
    deleteCookie(event, 'parse.session')

    // And the API answers the browser kept to ask about again by ETag
    setResponseHeader(event, 'clear-site-data', '"cache"')
    
    return { 
      success: true, 
      message: 'Logged out successfully' 
    }
  } catch (error: any) {
    console.error('Logout error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Logout failed'
    })
  }
})