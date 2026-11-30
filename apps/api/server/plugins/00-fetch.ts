import { definePlugin } from 'nitro'
import { ofetch } from 'ofetch'

// Nitro 2 provided `$fetch` as a global; Nitro 3 does not, and server code still calls it.
declare global {
  // eslint-disable-next-line no-var
  var $fetch: typeof ofetch
}

export default definePlugin(() => {
  globalThis.$fetch ??= ofetch
})
