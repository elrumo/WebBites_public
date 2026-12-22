import { definePlugin } from 'nitro'
import { useKeepAliveParse } from '#root/server/utils/parseTransport'

// Before 00-settings: that one already reads from Parse.
export default definePlugin(() => {
  useKeepAliveParse()
})
