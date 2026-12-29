import { defineRouteMeta } from 'nitro'
import { defineHandler, getQuery, sendRedirect, HTTPError } from 'nitro/h3'
import { peekOAuthState, raindropReturnUrl, takeOAuthState } from '#root/server/utils/importConnectors'
import { connectAnswer, connectPage } from '#root/server/utils/connectConfirm'

defineRouteMeta({
  openAPI: {
    tags: ['Bookmark Import'],
    summary: 'Raindrop OAuth callback',
    description: 'Raindrop redirects here. Shows which account is being connected, with a button that POSTs to the same path; a GET alone connects nothing.',
    responses: { 200: { description: 'HTML' }, 302: { description: 'Declined: back to the web app or `webbites://import/raindrop`' } },
  },
})

export default defineHandler(async (event) => {
  const { code, state } = connectAnswer(getQuery(event))
  const pending = await peekOAuthState(state)
  if (!pending) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link has expired — start again from Import.' })

  const cancel = raindropReturnUrl(pending.client, 'denied')
  if (!code) {
    await takeOAuthState(state)
    return sendRedirect(event, cancel)
  }
  return connectPage(event, { service: 'Raindrop.io', gives: 'read and import all of your Raindrop.io bookmarks', userId: pending.userId, code, state, cancel })
})
