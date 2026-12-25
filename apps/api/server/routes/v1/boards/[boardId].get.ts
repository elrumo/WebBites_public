import Parse from 'parse/node.js';
import { defineHandler, getRouterParam, getQuery } from 'nitro/h3';
import {
  initParseForBoards, requireAuthOrKey, getBoardAccessOrThrow, serializeBoardItems, VIEWER_FIELDS,
  getBoardBookmarkEntries, countBoardBookmarks, sanitizeBoard, syncBoardBookmarkCount,
} from '#root/server/utils/boardUtils';
import { requireUserId } from '#root/server/utils/requireUser';
import { canSeeGifts, giftsOnBoard } from '#root/server/utils/boardGifts';
import { assertBoardReadable } from '#root/server/utils/boardPrivacy';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'Get a board with its bookmarks',
    description: 'Returns a board and its bookmarks with pagination, to its owner or anyone it is shared with. `role` is the caller\'s; each item carries `addedBy`, and on a wishlist `gift` (who, when, or null) unless the caller is the owner and `giftRevealAt` has not passed.',
    parameters: [
      { name: 'boardId', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'limit', in: 'query', schema: { type: 'number', default: 50 } },
      { name: 'skip', in: 'query', schema: { type: 'number', default: 0 } },
    ],
    responses: {
      '200': { description: 'Board with bookmarks' },
      '404': { description: 'Board not found' },
      '423': { description: 'The board has a password and the request carries no valid `x-board-unlock` token (see POST /v1/boards/{boardId}/unlock)' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const viewer = Parse.User.createWithoutData(await requireUserId(event)) as Parse.User;
  const boardId = getRouterParam(event, 'boardId')!;
  const query = getQuery(event);
  const limit = Math.min(parseInt(query.limit as string) || 50, 500);
  const skip = parseInt(query.skip as string) || 0;

  // The access check, and the caller's own row (for their name), run alongside
  // the page fetch; a 401 or 404 still rejects the whole call before anything
  // is returned.
  const [auth, { board, role }, entries, total] = await Promise.all([
    requireAuthOrKey(event),
    getBoardAccessOrThrow(viewer, boardId),
    getBoardBookmarkEntries(boardId, limit, skip, VIEWER_FIELDS),
    countBoardBookmarks(boardId),
  ]);
  assertBoardReadable(event, board, auth.userId);
  syncBoardBookmarkCount(board, total);

  const items: any[] = await serializeBoardItems(entries, auth.user);
  if (canSeeGifts(board, auth.userId)) {
    const gifts = await giftsOnBoard(board.id);
    for (const item of items) item.gift = (item.website && gifts.get(item.website.id)) || null;
  }

  return { success: true, board: sanitizeBoard(board, { role }), role, items, totalBookmarks: total };
});
