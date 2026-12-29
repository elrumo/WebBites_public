import { defineHandler, getRouterParam, getQuery } from 'nitro/h3';
import Parse from 'parse/node.js';
import {
  initParseForBoards, openSharedBoard, getBoardBookmarkEntries, countBoardBookmarks, publicBoard,
} from '#root/server/utils/boardUtils';
import { canSeeGifts, giftsOnBoard } from '#root/server/utils/boardGifts';
import { displayNames } from '#root/server/utils/boardSharing';
import { safeLink, withSafeLinks } from '#root/server/utils/safeLink';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Board Sharing'],
    summary: 'Access a shared board (public)',
    description: 'Retrieves a shared board via its publicSlug. Access depends on visibility: link (token in query param), email_list (auth + email check), email_domain (auth + domain check). Private boards always return 403. On a wishlist each item carries `gifted`, except for the signed-in owner before `giftRevealAt` (then `giftsHidden` is true); the owner also gets `gift` (who, when) once revealed. The first page (skip 0) carries `live`: ids of `boardPulses` rows to subscribe to over Parse LiveQuery (by objectId); one moves whenever the board or its bookmarks (`items`) or its gifts (`gifts`, only to those who may see gifts) change, and the page then refetches.',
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
  const [entries, total, gifts, live] = await Promise.all([
    getBoardBookmarkEntries(board.id, limit, skip, ['siteLogo']),
    countBoardBookmarks(board.id),
    showGifts ? giftsOnBoard(board.id) : null,
    skip === 0 ? livePulses(board.id, showGifts) : undefined,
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
        url: safeLink(website.get('url')),
        siteTitle: website.get('siteTitle'),
        siteDescription: website.get('siteDescription'),
        OGImage: website.get('OGImageFile')?.url() || website.get('OGImage'),
        siteLogo: website.get('siteLogo') || null,
        type: website.get('type'),
        // Only when the owner chose to show them: tags can be personal.
        tags: board.get('shareShowTags') ? website.get('tags') : [],
        // A shop page's picture, name and price, for its product card.
        book: withSafeLinks(website.get('book')) || null,
        place: withSafeLinks(website.get('place')) || null,
        productCard: withSafeLinks(website.get('productCard')) || null,
      } : null,
    };
  });

  const ownerName = (await displayNames([ownerId])).get(ownerId) ?? 'Someone';
  return {
    board: publicBoard(board),
    ownerName,
    items,
    totalBookmarks: total,
    isOwner,
    giftsHidden: !!board.get('wishlist') && !showGifts,
    ...(live ? { live } : {}),
  };
});

/**
 * The `boardPulses` rows a visitor may watch (apps/parse cloud/boardPulses.js),
 * made on the board's first view. Without them the page still works, only
 * not live, so a failure here never fails the board.
 */
async function livePulses(boardId: string, withGifts: boolean) {
  try {
    const [items, gifts] = await Promise.all([pulseId(boardId, 'items'), withGifts ? pulseId(boardId, 'gifts') : null]);
    return { items, gifts };
  } catch (error: any) {
    console.error('[public board] live pulses unavailable:', error?.message || error);
    return undefined;
  }
}

async function pulseId(boardId: string, kind: 'items' | 'gifts'): Promise<string> {
  const board = { __type: 'Pointer', className: 'boards', objectId: boardId };
  const found = await new Parse.Query('boardPulses').equalTo('board', board).equalTo('kind', kind).first({ useMasterKey: true });
  if (found) return found.id;
  // ponytail: two first views at once can make two rows; the triggers move every match, so both stay live.
  const pulse = new Parse.Object('boardPulses', { board, kind, rev: 0 });
  const acl = new Parse.ACL();
  acl.setPublicReadAccess(true);
  pulse.setACL(acl);
  await pulse.save(null, { useMasterKey: true });
  return pulse.id;
}
