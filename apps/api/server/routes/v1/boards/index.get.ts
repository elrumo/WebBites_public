import { defineHandler, getQuery } from 'nitro/h3';
import Parse from 'parse/node.js';
import { initParseForBoards, getBoardsForUser, requireAuthOrKey } from '#root/server/utils/boardUtils';
import { requireUserId } from '#root/server/utils/requireUser';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'List user boards',
    description: 'Returns all non-deleted, non-archived boards for the authenticated user, sorted by most recently updated, followed by the boards shared with them. Each board carries its parentId, ancestor path and sortIndex, so the client can build the tree without a second call; `role` (owner, editor, viewer), `shared` and, for a shared-with-you board, `ownerName` say how it is shared.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'number', default: 200 } },
      {
        name: 'includeArchived',
        in: 'query',
        schema: { type: 'boolean', default: false },
        description: 'Archived collections are left out unless this is set.',
      },
    ],
    responses: {
      '200': { description: 'Boards listed successfully' },
      '401': { description: 'Unauthorized' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  // Only the id is needed: a session, or a key (the Kobo app).
  const user = Parse.User.createWithoutData(await requireUserId(event)) as Parse.User;
  const query = getQuery(event);
  const limit = Math.min(parseInt(query.limit as string) || 200, 500);
  const includeArchived = query.includeArchived === 'true' || query.includeArchived === true;

  const boards = await getBoardsForUser(user, limit, { includeArchived, beforeWrite: () => requireAuthOrKey(event) });
  return { success: true, boards, total: boards.length };
});
