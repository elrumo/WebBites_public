import { getResponseStatus, setResponseHeader } from 'h3'
import { defineNitroPlugin } from 'nitropack/runtime'

declare const __I18N_LOCALE_HASHES__: Record<string, string>

/**
 * The browser asks for a language's messages before it can make the page interactive. Their address
 * holds a hash of what is in them, yet @nuxtjs/i18n lets them be kept for 10 seconds, so nearly
 * every visit downloaded them again.
 *
 * Only an address with this build's own hash is kept: the route answers any hash with the messages
 * it has, so during a deploy the previous server would otherwise have its old messages cached under
 * the new address.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('beforeResponse', (event) => {
    const [, hash, locale] = event.path.match(/^\/_i18n\/([^/]+)\/([^/]+)\/messages\.json$/) ?? []
    if (hash && getResponseStatus(event) === 200 && hash === __I18N_LOCALE_HASHES__[locale!]) {
      setResponseHeader(event, 'cache-control', 'public, max-age=31536000, immutable')
    }
  })
})
