import { defineRouteMeta } from 'nitro'
import { defineHandler, sendRedirect, HTTPError } from 'nitro/h3'
import { raindropExchangeCode, raindropReturnUrl, storeConnectorToken, takeOAuthState } from '#root/server/utils/importConnectors'
import { connectForm } from '#root/server/utils/connectConfirm'

defineRouteMeta({
  openAPI: {
    tags: ['Bookmark Import'],
    summary: 'Finish connecting Raindrop',
    description: 'The button on the callback page. The token is kept for an hour and the browser is sent back to the app that started the flow.',
    responses: { 302: { description: 'Back to the web app or `webbites://import/raindrop`' } },
  },
})

export default defineHandler(async (event) => {
  const { code, state } = await connectForm(event)
  const pending = await takeOAuthState(state)
  if (!pending) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link has expired — start again from Import.' })
  await storeConnectorToken('raindrop', pending.userId, await raindropExchangeCode(code))
  return sendRedirect(event, raindropReturnUrl(pending.client), 303)
})
