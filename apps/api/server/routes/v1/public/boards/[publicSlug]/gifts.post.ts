import { defineHandler, getRouterParam, readBody, HTTPError } from 'nitro/h3';
import { initParseForBoards, openSharedBoard } from '#root/server/utils/boardUtils';
import { claimGift } from '#root/server/utils/boardGifts';
import { wishlistGiftChanged } from '#root/server/utils/wishlistTodos';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Board Sharing'],
    summary: 'Say you will get an item on a wishlist (public)',
    description: 'Marks a bookmark on a shared wishlist board as gifted, so other visitors do not buy it too. The board owner is not told until the board\'s `giftRevealAt`. Keep the returned `claimToken`: it is the only way to undo the claim.',
    security: [],
    parameters: [{ name: 'publicSlug', in: 'path', required: true, schema: { type: 'string' } }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['websiteId'],
            properties: {
              token: { type: 'string', description: 'Share token for link-visibility boards' },
              websiteId: { type: 'string' },
              name: { type: 'string', description: 'Who is giving it, shown to the owner once gifts are revealed. Optional.' },
            },
          },
        },
      },
    },
    responses: {
      '200': { description: '`{ claimToken }`' },
      '403': { description: 'No access, or the owner trying to claim on their own wishlist' },
      '404': { description: 'Not a wishlist, or the item is not on it' },
      '409': { description: 'Someone is already getting it' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const body = await readBody(event) || {};
  const { board, viewerId } = await openSharedBoard(event, getRouterParam(event, 'publicSlug'), String(body.token || ''));
  if (!board.get('wishlist')) throw new HTTPError({ statusCode: 404, statusMessage: 'This board is not a wishlist' });
  // A 409 would tell the owner what is already taken.
  if (viewerId && viewerId === board.get('owner')?.id) {
    throw new HTTPError({ statusCode: 403, statusMessage: 'This is your own wishlist' });
  }
  if (typeof body.websiteId !== 'string' || !body.websiteId) {
    throw new HTTPError({ statusCode: 400, statusMessage: 'websiteId is required' });
  }
  const claimToken = await claimGift(board, body.websiteId, body.name);
  await wishlistGiftChanged(board, body.websiteId, 'gifted');
  return { success: true, claimToken };
});
