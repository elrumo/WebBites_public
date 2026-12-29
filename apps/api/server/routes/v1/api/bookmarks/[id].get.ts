import { defineHandler, getRouterParam, HTTPError } from 'nitro/h3'
import Parse from 'parse/node.js'
import { requireApiCaller, serializeBookmark } from '#root/server/utils/publicApi'
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Developer API'],
    summary: 'Get one bookmark',
    parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
    responses: { 200: { description: 'The bookmark' }, 404: { description: 'Not yours or not there' } },
  },
})

export default defineHandler(async (event) => {
  const caller = await requireApiCaller(event)
  const query = new Parse.Query('websites')
  query.equalTo('user', caller.user)
  query.notEqualTo('isDeleted', true)
  // Same as the list route: a hidden bookmark is not reachable by API token,
  // or fetching one by id would be the way around the list filter.
  query.notContainedIn('hiddenFrom', ['library', 'everywhere', 'board'])
  const row = await query.get(String(getRouterParam(event, 'id')), { useMasterKey: true }).catch(() => null)
  if (!row) throw new HTTPError({ statusCode: 404, statusMessage: 'Bookmark not found' })
  // What the reader shows beside the screenshot: the extracted article, as the
  // markup file when there is one and the flat text otherwise.
  return {
    ...serializeBookmark(row),
    extractedFileUrl: row.get('siteBodyFile')?.url?.() ?? null,
    extractedText: String(row.get('siteBody') ?? '').slice(0, 60_000) || null,
  }
})
