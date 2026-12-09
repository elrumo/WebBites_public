/**
 * Gifts on a wishlist board: "I'll get this", said by anyone the board is
 * shared with, and kept from its owner until the board's `giftRevealAt` (see
 * `giftsHiddenFrom` in boardAccessRules.ts).
 *
 * One `boardGifts` row per board and bookmark (`giftKey`), master key only. A
 * giver has no account here, so taking a gift back is proved with
 * `claimToken`: a random secret only their browser keeps. Only its SHA-256 is
 * stored.
 */

import Parse from 'parse/node.js';
import crypto from 'crypto';
import { HTTPError } from 'nitro/h3';
import { buildMembershipKey } from './boardUtils';
import { cleanGiverName, giftsHiddenFrom } from './boardAccessRules';

const BoardGifts = Parse.Object.extend('boardGifts');

export type Gift = { name: string | null; at: string };

const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');
const giftKey = (boardId: string, websiteId: string) => `${boardId}:${websiteId}`;
const giftQuery = (key: string) => new Parse.Query(BoardGifts).equalTo('giftKey', key);

/** Whether `viewerId` (null: a visitor with no session) may see the gifts on `board` now. */
export function canSeeGifts(board: Parse.Object, viewerId: string | null | undefined): boolean {
  if (!board.get('wishlist')) return false;
  const viewerIsOwner = !!viewerId && board.get('owner')?.id === viewerId;
  return !giftsHiddenFrom(viewerIsOwner, board.get('giftRevealAt'));
}

/** The gifts on a board, by bookmark id. */
export async function giftsOnBoard(boardId: string): Promise<Map<string, Gift>> {
  const query = new Parse.Query(BoardGifts);
  query.equalTo('board', { __type: 'Pointer', className: 'boards', objectId: boardId });
  query.select('websiteId', 'name');
  // ponytail: one page of 1000; a wishlist past that would need paging here.
  query.limit(1000);
  const rows = await query.find({ useMasterKey: true });
  return new Map(rows.map((row) => [
    row.get('websiteId') as string,
    { name: row.get('name') || null, at: row.createdAt!.toISOString() },
  ]));
}

/**
 * Mark a bookmark on the board as gifted. Returns the token that takes it back.
 * 404 for anything not shown on the board, 409 when someone got there first.
 */
export async function claimGift(board: Parse.Object, websiteId: string, name: unknown): Promise<string> {
  const entry = await new Parse.Query('boardBookmarks')
    .equalTo('membershipKey', buildMembershipKey(board.id, websiteId))
    .notEqualTo('isDeleted', true)
    .include('website')
    .select('website.isDeleted', 'website.hiddenFrom')
    .first({ useMasterKey: true });
  const website = entry?.get('website');
  if (!website || website.get('isDeleted') || website.get('hiddenFrom') === 'everywhere') {
    throw new HTTPError({ statusCode: 404, statusMessage: 'That item is not on this wishlist' });
  }

  const key = giftKey(board.id, websiteId);
  const taken = () => new HTTPError({ statusCode: 409, statusMessage: 'Someone is already getting this' });
  if (await giftQuery(key).first({ useMasterKey: true })) throw taken();

  const claimToken = crypto.randomBytes(24).toString('hex');
  const row = new BoardGifts();
  row.set('board', { __type: 'Pointer', className: 'boards', objectId: board.id });
  row.set('websiteId', websiteId);
  row.set('giftKey', key);
  row.set('claimTokenHash', sha256(claimToken));
  const giver = cleanGiverName(name);
  if (giver) row.set('name', giver);
  row.setACL(new Parse.ACL()); // nobody but the master key
  await row.save(null, { useMasterKey: true });

  // Two givers at the same moment both pass the check above: the first row wins.
  const first = await giftQuery(key).ascending('createdAt').addAscending('objectId').first({ useMasterKey: true });
  if (first && first.id !== row.id) {
    await row.destroy({ useMasterKey: true });
    throw taken();
  }
  return claimToken;
}

/** Take a gift back. Only with the token it was claimed with; gone already is fine. */
export async function unclaimGift(board: Parse.Object, websiteId: string, claimToken: unknown): Promise<void> {
  const row = await giftQuery(giftKey(board.id, websiteId)).first({ useMasterKey: true });
  if (!row) return;
  if (typeof claimToken !== 'string' || !claimToken || row.get('claimTokenHash') !== sha256(claimToken)) {
    throw new HTTPError({ statusCode: 403, statusMessage: 'Only whoever said they would get this can undo it' });
  }
  await row.destroy({ useMasterKey: true });
}
