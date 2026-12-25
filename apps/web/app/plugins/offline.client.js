import Parse from 'parse'

/**
 * Puts `useOffline` between the app and the server: `fetch('/api/…')` on one
 * side, the Parse SDK's REST calls on the other. While the server answers, both
 * go straight through.
 *
 * `fetch` and not `$fetch`: Nuxt's is taken by whoever imports it before any
 * plugin runs, and asks for the global `fetch` again on every call.
 */
export default defineNuxtPlugin({
  name: 'offline',
  setup(nuxtApp) {
    const offline = useOffline()
    const { connection } = offline
    const ask = globalThis.fetch.bind(globalThis)

    /** An `/api/…` call straight to the server: its answer, or an error with its status. */
    async function api({ method, path, query = {}, body }) {
      const isForm = body instanceof FormData
      const response = await ask(addressOf({ path, query }), {
        method,
        ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
        ...(body === undefined || isForm ? {} : { headers: { 'content-type': 'application/json' } }),
        // An upload takes as long as it takes.
        ...(isForm ? {} : { signal: AbortSignal.timeout(60_000) }),
      })
      const text = await response.text()
      const answer = text && /json/.test(response.headers.get('content-type') || '') ? JSON.parse(text) : text || null
      if (!response.ok) throw Object.assign(new Error(answer?.statusMessage || answer?.message || response.statusText), { statusCode: response.status, data: answer })
      return answer
    }

    globalThis.fetch = async (input, init = {}) => {
      const address = typeof input === 'string' ? input : input instanceof URL ? input.href : ''
      const path = address.startsWith(`${location.origin}/api/`) ? address.slice(location.origin.length) : address
      if (!path.startsWith('/api/') || !connection.userId) return ask(input, init)

      const url = new URL(path, location.origin)
      const body = typeof init.body === 'string' ? parsed(init.body) : init.body ?? undefined
      const call = { method: init.method || 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), body }
      try {
        const answer = await connection.api(call, async (now) => {
          const response = now === call
            ? await ask(input, init)
            : await ask(addressOf(now), { ...init, ...(typeof init.body === 'string' ? { body: JSON.stringify(now.body) } : {}) })
          // The proxy in front of a server that is not there.
          if ([502, 503, 504].includes(response.status)) throw Object.assign(new Error('unreachable'), { statusCode: response.status, response })
          return response
        })
        if (answer instanceof Response) return answer
        return answer === null ? new Response(null, { status: 204 }) : Response.json(answer)
      } catch (error) {
        if (error.response) return error.response
        // Put the way the server puts its refusals, so what shows those shows this.
        const status = error.offline ? 503 : error.statusCode
        if (!status) throw error
        return Response.json({ statusCode: status, statusMessage: error.message, message: error.message, offline: Boolean(error.offline) }, { status })
      }
    }

    const rest = Parse.CoreManager.getRESTController()
    Parse.CoreManager.setRESTController({
      ...rest,
      async request(method, path, data, options = {}) {
        let isHere = true
        const answer = await connection.parse({ method, path, data }, (call) => {
          isHere = false
          return rest.request(call.method, call.path, call.data, options)
        })
        // The SDK wants the status next to the columns when it saves.
        return options.returnStatus && isHere ? { ...answer, _status: method === 'POST' ? 201 : 200 } : answer
      },
    })

    offline.setup({
      ask, api,
      parse: ({ method, path, data }) => rest.request(method, path, data, {}),
    }, (key) => nuxtApp.$i18n.t(key))

    window.addEventListener('online', () => connection.check())
    window.addEventListener('offline', () => connection.lost())
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return
      if (connection.mode === 'offline') connection.check()
      else connection.pullLater(2_000)
    })
  },
})

function addressOf({ path, query }) {
  const url = new URL(path, location.origin)
  for (const [key, value] of Object.entries(query || {})) if (value !== undefined && value !== null) url.searchParams.set(key, value)
  return url.pathname + url.search
}

function parsed(text) {
  try { return JSON.parse(text) } catch { return text }
}
