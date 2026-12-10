import { defineHandler, getRouterParam, getQuery } from 'nitro/h3';
import {
  initParseForBoards, openSharedBoard, getBoardBookmarkEntries, countBoardBookmarks, sanitizeBoard,
} from '#root/server/utils/boardUtils';
import { canSeeGifts, giftsOnBoard } from '#root/server/utils/boardGifts';
import { displayNames } from '#root/server/utils/boardSharing';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Board Sharing'],
    summary: 'Access a shared board (public)',
    description: 'Retrieves a shared board via its publicSlug. Access depends on visibility: link (token in query param), email_list (auth + email check), email_domain (auth + domain check). Private boards always return 403. On a wishlist each item carries `gifted`, except for the signed-in owner before `giftRevealAt` (then `giftsHidden` is true); the owner also gets `gift` (who, when) once revealed.',
    security: [],
    parameters: [
      { name: 'publicSlug', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'token', in: 'query', required: false, schema: { type: 'string' }, description: 'Share token for link-visibility boards' },
      { name: 'limit', in: 'query', schema: { type: 'number', default: 50 } },
      { name: 'skip', in: 'query', schema: { type: 'number', default: 0 } },
    ],
    responses: {
      '200': { description: 'Shared board data' },
      '403': { description: 'Access denied' },
      '404': { description: 'Board not found' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const query = getQuery(event);
  const { board, viewerId } = await openSharedBoard(event, getRouterParam(event, 'publicSlug'), String(query.token || ''));
  const limit = Math.min(parseInt(query.limit as string) || 50, 500);
  const skip = parseInt(query.skip as string) || 0;

  // ─── Return Board + Bookmarks ──────────────────────────────────
  const ownerId = board.get('owner')?.id as string;
  const isOwner = viewerId === ownerId;
  const showGifts = canSeeGifts(board, viewerId);
  const [entries, total, gifts] = await Promise.all([
    getBoardBookmarkEntries(board.id, limit, skip, ['siteLogo']),
    countBoardBookmarks(board.id),
    showGifts ? giftsOnBoard(board.id) : null,
  ]);

  const items = entries.map((entry) => {
    const website = entry.get('website');
    const gift = website && gifts?.get(website.id);
    return {
      source: entry.get('source') || 'manual',
      aiTopic: entry.get('aiTopic') || null,
      addedAt: entry.createdAt,
      // Wishlists only, and never to the owner before the reveal date. Who it
      // was is for the owner alone; other visitors only learn that it is taken.
      ...(gifts ? { gifted: !!gift } : {}),
      ...(gift && isOwner ? { gift } : {}),
      website: website ? {
        id: website.id,
        url: website.get('url'),
        siteTitle: website.get('siteTitle'),
        siteDescription: website.get('siteDescription'),
        OGImage: website.get('OGImageFile')?.url() || website.get('OGImage'),
        siteLogo: website.get('siteLogo') || null,
        type: website.get('type'),
        tags: website.get('tags'),
        // A shop page's picture, name and price, for its product card.
        productCard: website.get('productCard') || null,
      } : null,
    };
  });

  const ownerName = (await displayNames([ownerId])).get(ownerId) ?? 'Someone';
  return {
    board: sanitizeBoard(board),
    ownerName,
    items,
    totalBookmarks: total,
    isOwner,
    giftsHidden: !!board.get('wishlist') && !showGifts,
  };
});
