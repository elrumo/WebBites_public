import { defineHandler } from 'nitro/h3'
import { requireAdmin } from '#root/server/utils/requireAdmin'
import { parseStatus } from '#root/server/utils/settings/parseControl'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Admin'],
    summary: 'Are the services up, and did Parse start with the saved settings? (admins only)',
    responses: { 200: { description: '`{ api, parse }`' } },
  },
})

export default defineHandler(async (event) => {
  await requireAdmin(event)
  return { api: { up: true, uptimeSeconds: Math.round(process.uptime()) }, parse: await parseStatus() }
})
