import { defineHandler, getRouterParam, readBody } from 'nitro/h3';
import { initParseForBoards, openSharedBoard } from '#root/server/utils/boardUtils';
import { unclaimGift } from '#root/server/utils/boardGifts';
import { wishlistGiftChanged } from '#root/server/utils/wishlistTodos';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Board Sharing'],
    summary: 'Take back a wishlist claim (public)',
    description: 'Undoes "I\'ll get this" on a shared wishlist, with the `claimToken` the claim returned.',
    security: [],
    parameters: [
      { name: 'publicSlug', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'websiteId', in: 'path', required: true, schema: { type: 'string' } },
    ],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['claimToken'],
            properties: { token: { type: 'string' }, claimToken: { type: 'string' } },
          },
        },
      },
    },
    responses: {
      '200': { description: 'Undone (or there was nothing to undo)' },
      '403': { description: 'No access, or not the token it was claimed with' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const body = await readBody(event) || {};
  const { board } = await openSharedBoard(event, getRouterParam(event, 'publicSlug'), String(body.token || ''));
  const websiteId = getRouterParam(event, 'websiteId')!;
  await unclaimGift(board, websiteId, body.claimToken);
  await wishlistGiftChanged(board, websiteId, 'ungifted');
  return { success: true };
});
