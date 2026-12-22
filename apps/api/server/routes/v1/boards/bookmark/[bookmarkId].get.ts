import { defineHandler, getRouterParam } from 'nitro/h3';
import {
  initParseForBoards, requireAuthId, getBookmarkBoardMemberships, sanitizeBoard,
} from '#root/server/utils/boardUtils';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'Get boards for a bookmark',
    description: 'Returns all boards that a specific bookmark belongs to.',
    parameters: [{ name: 'bookmarkId', in: 'path', required: true, schema: { type: 'string' } }],
    responses: {
      '200': { description: 'Boards for bookmark' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const userId = await requireAuthId(event);
  const bookmarkId = getRouterParam(event, 'bookmarkId')!;

  const memberships = await getBookmarkBoardMemberships(bookmarkId, userId);

  const boards = memberships.map((m) => {
    const board = m.get('board');
    return {
      ...sanitizeBoard(board),
      source: m.get('source'),
      aiTopic: m.get('aiTopic') || null,
      addedAt: m.createdAt,
    };
  });

  return { success: true, boards };
});
