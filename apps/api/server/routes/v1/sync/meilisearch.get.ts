import { defineHandler } from 'nitro/h3'
import { describeRun, latestRun } from '#root/server/services/meilisearchSync'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Sync'],
    description: 'The latest Meilisearch sync run: status, progress and counts per instance.',
    responses: { 200: { description: '`{ run }`, null before the first run' } },
  },
})

export default defineHandler(async () => ({ run: describeRun(await latestRun()) }))
