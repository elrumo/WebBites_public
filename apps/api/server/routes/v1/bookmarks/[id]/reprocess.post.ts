import { requireCap } from '#root/server/utils/usageCap';
import { HTTPError, defineHandler, getRouterParam } from 'nitro/h3';
import Parse from 'parse/node.js';
import { initParseForBoards, requireAuth } from '#root/server/utils/boardUtils';
import { enqueueEnrichment } from '#root/server/utils/jobs/processJob.js';
import { defineRouteMeta } from 'nitro';

/**
 * Run the save pipeline again on a bookmark: fetch the page afresh, take a new
 * screenshot, write a new summary and tags, then run the automations (and so
 * the smart boards) on the result.
 *
 * It is the save's own enrichment with `reprocess` set (see
 * `enrichmentContext`), so it queues the same messages a save does and returns
 * at once; the row updates as each stage lands.
 */
defineRouteMeta({
  openAPI: {
    tags: ['Bookmarks'],
    summary: 'Reprocess a bookmark',
    description:
      'Queues the page fetch, screenshot, summary, tags and automations again for one bookmark. '
      + 'Returns at once; the bookmark updates as each stage finishes.',
    responses: {
      '200': { description: '{ success }' },
      '404': { description: 'No such bookmark, or it is not the caller’s' },
      '415': { description: 'The bookmark is not a web page' },
    },
  },
});

// Rows with no page behind them: the save pipeline ends before enrichment for
// these, and the others never had one.
const NOT_A_PAGE = new Set(['textNote', 'image', 'pdf', 'audio', 'movie', 'game', 'drawing']);

export default defineHandler(async (event) => {
  initParseForBoards();
  const auth = await requireAuth(event);
  const id = getRouterParam(event, 'id');
  if (!id) throw new HTTPError({ statusCode: 400, statusMessage: 'id is required' });

  // Scoped to the caller: the id comes from the client, and the work is paid for by the owner.
  const query = new Parse.Query('websites');
  query.equalTo('objectId', id);
  query.equalTo('user', auth.user);
  query.notEqualTo('isDeleted', true);
  const website = await query.first({ useMasterKey: true });
  if (!website) throw new HTTPError({ statusCode: 404, statusMessage: 'Bookmark not found' });

  const url = String(website.get('url') || '');
  if (NOT_A_PAGE.has(website.get('type')) || !/^https?:\/\//i.test(url)) {
    throw new HTTPError({ statusCode: 415, statusMessage: 'That bookmark is not a web page' });
  }

  await requireCap('reprocess', auth.userId, 'You have reprocessed a lot of bookmarks today. Try again tomorrow.');
  await enqueueEnrichment(website.id as string, { url, userId: auth.user.id as string, reprocess: true });
  return { success: true };
});
