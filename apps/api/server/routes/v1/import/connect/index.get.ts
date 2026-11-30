import { defineHandler } from 'nitro/h3'
import { CONNECTORS } from '#root/server/utils/importConnectors'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Bookmark Import'],
    summary: 'Services bookmarks can be imported from directly',
    responses: { 200: { description: '`{ services: [{ id, name, auth, hint, note, available }] }`' } },
  },
})

export default defineHandler(() => ({
  services: CONNECTORS.map((c) => ({
    ...c,
    available:
      c.auth !== 'unavailable' && (c.id !== 'raindrop' || Boolean(process.env.RAINDROP_CLIENT_ID && process.env.RAINDROP_CLIENT_SECRET)),
  })),
}))
