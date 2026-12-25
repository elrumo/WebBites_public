/** Whether this server is there. The app asks before it goes back online (utils/offline/connection.js). */
export default defineEventHandler((event) => {
  setHeader(event, 'cache-control', 'no-store')
  return { ok: true }
})
