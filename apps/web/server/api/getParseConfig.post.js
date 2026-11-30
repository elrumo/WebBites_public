import { ensureParseInitialized } from '../utils/parseRuntime'

// /app's server render asks for Parse Config on every load, and it only
// changes when someone edits it in the dashboard. One fetch a minute per server
// process instead of one round trip to Parse per page view.
const TTL_MS = 60 * 1000
let cached = null
let cachedAt = 0

export default defineEventHandler(async () => {
    if (cached && Date.now() - cachedAt < TTL_MS) return cached

    try {
        cached = await ensureParseInitialized().Config.get();
        cachedAt = Date.now()
        return cached
    } catch (error) {
        console.log("Error gettng parse config: ", error);
        return {error}
    }
})
