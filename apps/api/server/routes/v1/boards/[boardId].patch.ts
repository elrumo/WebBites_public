import { defineHandler, readBody, getRouterParam, HTTPError } from 'nitro/h3';
import {
  initParseForBoards, requireAuth, getOwnedBoardOrThrow, isFolder,
  validateMode, validateVisibility, cleanVisibilityConfig, sanitizeBoard, moveBoard, normalizeSmartRules, randomBoardColor,
} from '#root/server/utils/boardUtils';
import { syncBoardAutomation, parseBoardRule } from '#root/server/utils/automations';
import { parseRevealAt } from '#root/server/utils/boardAccessRules';
import { parseCardLook } from '#root/server/utils/cardLook';
import { reconcileBoard } from '#root/server/utils/boardPrivacy';
import { wishlistToggled, giftRevealChanged } from '#root/server/utils/wishlistTodos';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'Update a board',
    description: 'Updates board properties. Only the board owner can update it.',
    parameters: [{ name: 'boardId', in: 'path', required: true, schema: { type: 'string' } }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              description: { type: 'string' },
              mode: { type: 'string', enum: ['manual', 'smart', 'mixed'] },
              smartRules: { type: 'object' },
              rule: { type: 'object', description: 'Exact conditions for a smart board: { match, conditions }.' },
              visibility: { type: 'string', enum: ['private', 'link', 'email_list', 'email_domain'] },
              visibilityConfig: { type: 'object' },
              color: { type: 'string' },
              icon: { type: 'string' },
              parentId: {
                type: 'string',
                nullable: true,
                description: 'Move into a folder, or null to move to the top level. Only folders can be parents.',
              },
              sortIndex: { type: 'number', description: 'Manual ordering among siblings.' },
              wishlist: {
                type: 'boolean',
                description: 'A gift wishlist: people it is shared with can mark what they will buy, hidden from the owner until giftRevealAt.',
              },
              giftRevealAt: {
                type: 'string',
                format: 'date-time',
                nullable: true,
                description: 'When the owner gets to see what was gifted. null keeps it hidden.',
              },
              shareStyle: {
                type: 'string',
                enum: ['classic', 'modern'],
                description: 'How the shared page looks; modern is the wishlist page\'s look. A wishlist always uses modern.',
              },
              shareTitle: { type: 'string', nullable: true, description: 'Shown on the shared page in place of the name. Empty shows the name.' },
              shareDescription: { type: 'string', nullable: true, description: 'Shown on the shared page in place of the description. Empty shows the description.' },
              shareShowTags: { type: 'boolean', description: 'The shared page shows each bookmark\'s tags on hover. Off by default.' },
              showInEverything: {
                type: 'boolean',
                description: 'Off keeps the board\'s bookmarks out of Everything (and search, tags and types); they stay in the board. A locked board is always kept out.',
              },
              cardLook: {
                type: 'object',
                nullable: true,
                description: 'How this board\'s cards are drawn, for everyone who opens it: the picture\'s frame and shape, where the words go and which of them show (`showsTitle`, `showsDomain`…). A key left out is at its default. null draws them the way each reader has their cards everywhere else.',
              },
              archived: {
                type: 'boolean',
                description: 'Archive or restore. An archived collection keeps its contents and leaves the sidebar.',
              },
            },
          },
        },
      },
    },
    responses: {
      '200': { description: 'Board updated' },
      '400': { description: 'Invalid move — a cycle, or past the depth cap' },
      '404': { description: 'Board not found' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const auth = await requireAuth(event);
  const boardId = getRouterParam(event, 'boardId')!;
  const body = await readBody(event);

  const board = await getOwnedBoardOrThrow(auth.user, boardId, { allowFolder: true });
  const folder = isFolder(board);
  // A folder is only a name, colour, icon and place: nothing to smart-file or share.
  if (folder) for (const key of ['mode', 'smartRules', 'rule', 'visibility', 'visibilityConfig', 'wishlist', 'giftRevealAt', 'shareStyle', 'shareTitle', 'shareDescription', 'shareShowTags', 'showInEverything', 'cardLook']) delete body[key];
  const rule = body.rule ? parseBoardRule(body.rule) : undefined;

  if (body.name !== undefined) board.set('name', String(body.name).trim().substring(0, 100));
  if (body.description !== undefined) board.set('description', String(body.description).trim().substring(0, 1000));
  if (body.mode !== undefined) {
    validateMode(body.mode);
    board.set('mode', body.mode);
  }
  if (body.smartRules !== undefined) {
    if (body.smartRules) board.set('smartRules', normalizeSmartRules(body.smartRules));
    else board.unset('smartRules');
  }
  if (body.visibility !== undefined) {
    validateVisibility(body.visibility, body.visibilityConfig);
    board.set('visibility', body.visibility);
    // Sharing has its own route; here a client may set the lists but never the link token.
    if (body.visibilityConfig) {
      board.set('visibilityConfig', { ...(board.get('visibilityConfig') || {}), ...cleanVisibilityConfig(body.visibilityConfig) });
    }
  }
  if (body.color !== undefined) board.set('color', body.color || randomBoardColor());
  if (body.icon !== undefined) board.set('icon', body.icon);
  if (body.sortIndex !== undefined) board.set('sortIndex', Number(body.sortIndex) || 0);
  const wishlistChanges = body.wishlist !== undefined && !!body.wishlist !== (board.get('wishlist') === true);
  if (body.wishlist !== undefined) board.set('wishlist', !!body.wishlist);
  if (body.giftRevealAt !== undefined) {
    let revealAt: Date | null;
    try { revealAt = parseRevealAt(body.giftRevealAt); } catch (error: any) {
      throw new HTTPError({ statusCode: 400, statusMessage: error.message });
    }
    if (revealAt) board.set('giftRevealAt', revealAt);
    else board.unset('giftRevealAt');
    board.unset('giftsSettledAt'); // the gifts are marked done when the new date passes
  }
  if (body.shareStyle !== undefined) {
    if (body.shareStyle !== 'classic' && body.shareStyle !== 'modern') {
      throw new HTTPError({ statusCode: 400, statusMessage: 'shareStyle must be classic or modern' });
    }
    board.set('shareStyle', body.shareStyle);
  }
  if (body.shareTitle !== undefined) board.set('shareTitle', String(body.shareTitle ?? '').trim().substring(0, 100));
  if (body.shareDescription !== undefined) board.set('shareDescription', String(body.shareDescription ?? '').trim().substring(0, 1000));
  if (body.shareShowTags !== undefined) board.set('shareShowTags', !!body.shareShowTags);
  if (body.cardLook !== undefined) {
    let look: ReturnType<typeof parseCardLook>;
    try { look = parseCardLook(body.cardLook); } catch (error: any) {
      throw new HTTPError({ statusCode: 400, statusMessage: error.message });
    }
    if (look) board.set('cardLook', look);
    else board.unset('cardLook');
  }
  if (body.archived !== undefined) {
    board.set('archivedAt', body.archived ? new Date() : null);
  }
  // Stored only when off, so every board from before this setting shows in Everything.
  if (body.showInEverything !== undefined) {
    if (body.showInEverything) board.unset('hideFromEverything');
    else board.set('hideFromEverything', true);
  }

  // The move last, and on its own save: it rewrites the `path` of every
  // descendant too, so it either goes through for the whole subtree or throws
  // before any of the edits above are committed.
  if (body.parentId !== undefined) {
    await moveBoard(auth.user, board, body.parentId || null);
  } else {
    await board.save(null, { useMasterKey: true });
  }
  if (body.mode !== undefined || body.smartRules !== undefined || rule) {
    await syncBoardAutomation(board, auth.userId, rule);
  }
  if (wishlistChanges) await wishlistToggled(board);
  if (wishlistChanges || body.giftRevealAt !== undefined) await giftRevealChanged(board);
  // Its bookmarks leave or return to Everything before the answer, so the
  // library the client loads next is already right.
  if (body.showInEverything !== undefined) await reconcileBoard(auth.userId, board.id);

  return { success: true, board: sanitizeBoard(board) };
});
