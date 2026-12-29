/**
 * POST /v1/triggers/users/passwordChanged: called by Parse once an account has a new password
 * (apps/parse/src/cloud/passwordChange.js). Ends the keys that stand for a sign-in, as Parse does with
 * its sessions. A person's own API keys and connected assistants stay.
 */

import { HTTPError, defineHandler, readBody } from 'nitro/h3'
import { defineRouteMeta } from 'nitro'
import { revokeSignInKeys, validateInternalApiKey } from '#root/server/utils/api-keys'

defineRouteMeta({
  openAPI: {
    tags: ['Triggers'],
    summary: 'End the sign-in keys of an account whose password changed',
    description: 'Internal. `{ userId }`.',
    responses: { 200: { description: '`{ revoked }`' }, 401: { description: 'Not the internal key' } },
  },
})

export default defineHandler(async (event) => {
  if (!validateInternalApiKey(event)) throw new HTTPError({ statusCode: 401, statusMessage: 'Unauthorized' })
  const { userId } = (await readBody<{ userId?: unknown }>(event)) || {}
  if (typeof userId !== 'string' || !userId) throw new HTTPError({ statusCode: 400, statusMessage: 'userId is required' })
  return { success: true, revoked: await revokeSignInKeys(userId) }
})
