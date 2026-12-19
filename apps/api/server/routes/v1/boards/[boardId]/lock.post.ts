import { defineHandler, readBody, getRouterParam, getHeader, HTTPError } from 'nitro/h3';
import { initParseForBoards, requireAuth, getOwnedBoardOrThrow, sanitizeBoard } from '#root/server/utils/boardUtils';
import { boardsWithMembers } from '#root/server/utils/boardSharing';
import {
  UNLOCK_HEADER, hashBoardPassword, parseBoardPassword, parseLockType, verifyBoardPassword, verifyUnlockToken,
} from '#root/server/utils/boardLock';
import {
  boardLockType, boardLockVersion, deleteLockHash, getLockHash, passwordAttempts, reconcileBoard, saveLockHash, unlockSecret,
} from '#root/server/utils/boardPrivacy';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'Lock, change or unlock a board',
    description:
      'Sets how a board is locked. `password` gives it a password of its own, which the server checks '
      + '(its bookmarks are then served only with an `x-board-unlock` token from `POST /v1/boards/{boardId}/unlock`). '
      + '`biometric` marks it as one the apps and the web page open with Face ID, Touch ID or the device\'s own check; '
      + 'the device enforces that one, not the API. `none` removes the lock. A locked board keeps its bookmarks out of '
      + 'Everything, and cannot be shared. Changing or removing a password lock needs `currentPassword` (or an unlock token).',
    parameters: [{ name: 'boardId', in: 'path', required: true, schema: { type: 'string' } }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['type'],
            properties: {
              type: { type: 'string', enum: ['password', 'biometric', 'none'] },
              password: { type: 'string', description: 'The new password, for `password`. 4 to 128 characters.' },
              currentPassword: { type: 'string', description: 'The board\'s current password, when it has one.' },
            },
          },
        },
      },
    },
    responses: {
      '200': { description: '{ success, board }' },
      '400': { description: 'Bad type or password, or the current password is wrong (`errorCode: WRONG_PASSWORD`)' },
      '409': { description: 'The board is shared or a wishlist (`errorCode: BOARD_SHARED`)' },
      '429': { description: 'Too many wrong passwords; try again in a few minutes' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const auth = await requireAuth(event);
  const boardId = getRouterParam(event, 'boardId')!;
  const body = (await readBody(event).catch(() => ({}))) || {};

  let type;
  try { type = parseLockType(body.type); } catch (error: any) {
    throw new HTTPError({ statusCode: 400, statusMessage: error.message });
  }

  const board = await getOwnedBoardOrThrow(auth.user, boardId);

  // Changing or taking off a password is for someone who knows it, not just
  // someone holding a signed-in device.
  if (boardLockType(board) === 'password') {
    const key = `${auth.userId}:${board.id}`;
    const unlocked = verifyUnlockToken(unlockSecret(), getHeader(event, UNLOCK_HEADER), auth.userId, board.id, boardLockVersion(board));
    if (!unlocked) {
      if (!passwordAttempts.allowed(key)) {
        throw new HTTPError({ statusCode: 429, statusMessage: 'Too many wrong passwords. Try again in a few minutes.' });
      }
      const known = typeof body.currentPassword === 'string'
        && await verifyBoardPassword(body.currentPassword, await getLockHash(board.id));
      if (!known) {
        passwordAttempts.fail(key);
        throw new HTTPError({ statusCode: 400, statusMessage: 'That is not the board\'s password', data: { errorCode: 'WRONG_PASSWORD' } });
      }
      passwordAttempts.clear(key);
    }
  }

  if (type) {
    // A lock is for a board only you see. A shared board would be open to
    // everyone it is shared with, and a wishlist exists to be shared.
    const shared = (board.get('visibility') || 'private') !== 'private'
      || board.get('wishlist') === true
      || (await boardsWithMembers([board.id])).has(board.id);
    if (shared) {
      throw new HTTPError({ statusCode: 409, statusMessage: 'Stop sharing this board before locking it', data: { errorCode: 'BOARD_SHARED' } });
    }
  }

  let password = '';
  if (type === 'password') {
    try { password = parseBoardPassword(body.password); } catch (error: any) {
      throw new HTTPError({ statusCode: 400, statusMessage: error.message });
    }
  }

  if (type === 'password') await saveLockHash(board.id, auth.userId, await hashBoardPassword(password));
  else await deleteLockHash(board.id);

  if (type) board.set('lockType', type);
  else board.unset('lockType');
  // Ends every unlock already out there: they were signed against the old version.
  board.set('lockVersion', boardLockVersion(board) + 1);
  await board.save(null, { useMasterKey: true });

  await reconcileBoard(auth.userId, board.id);
  return { success: true, board: sanitizeBoard(board) };
});
