import { defineHandler, readBody, getRouterParam, HTTPError } from 'nitro/h3';
import { initParseForBoards, requireAuth, getOwnedBoardOrThrow } from '#root/server/utils/boardUtils';
import { signUnlockToken, verifyBoardPassword } from '#root/server/utils/boardLock';
import { boardLockType, boardLockVersion, getLockHash, passwordAttempts, unlockSecret } from '#root/server/utils/boardPrivacy';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
  openAPI: {
    tags: ['Boards'],
    summary: 'Unlock a password-locked board',
    description:
      'Checks the board\'s password and returns a token good for 30 minutes. Send it as the `x-board-unlock` header '
      + 'on `GET /v1/boards/{boardId}` and `GET /v1/boards/{boardId}/bookmarks`. Five wrong passwords in five minutes '
      + 'pause further tries.',
    parameters: [{ name: 'boardId', in: 'path', required: true, schema: { type: 'string' } }],
    requestBody: {
      required: true,
      content: { 'application/json': { schema: { type: 'object', required: ['password'], properties: { password: { type: 'string' } } } } },
    },
    responses: {
      '200': { description: '{ success, token, expiresAt } (expiresAt in ms since the epoch)' },
      '400': { description: 'Wrong password (`errorCode: WRONG_PASSWORD`), or the board has no password' },
      '429': { description: 'Too many wrong passwords; try again in a few minutes' },
    },
  },
});

export default defineHandler(async (event) => {
  initParseForBoards();
  const auth = await requireAuth(event);
  const boardId = getRouterParam(event, 'boardId')!;
  const body = (await readBody(event).catch(() => ({}))) || {};

  const board = await getOwnedBoardOrThrow(auth.user, boardId);
  if (boardLockType(board) !== 'password') {
    throw new HTTPError({ statusCode: 400, statusMessage: 'This board does not have a password' });
  }

  const key = `${auth.userId}:${board.id}`;
  if (!passwordAttempts.allowed(key)) {
    throw new HTTPError({ statusCode: 429, statusMessage: 'Too many wrong passwords. Try again in a few minutes.' });
  }
  const ok = typeof body.password === 'string' && await verifyBoardPassword(body.password, await getLockHash(board.id));
  if (!ok) {
    passwordAttempts.fail(key);
    throw new HTTPError({ statusCode: 400, statusMessage: 'That is not the board\'s password', data: { errorCode: 'WRONG_PASSWORD' } });
  }
  passwordAttempts.clear(key);

  const { token, expiresAt } = signUnlockToken(unlockSecret(), auth.userId, board.id, boardLockVersion(board));
  return { success: true, token, expiresAt };
});
