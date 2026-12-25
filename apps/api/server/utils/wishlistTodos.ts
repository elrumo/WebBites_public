/**
 * A wishlist's bookmarks are to-dos by themselves: "to do" while they are wished for, "done" once someone
 * gives them.
 *
 * Only bookmarks that belong to the board's owner are touched: an editor's bookmark on someone else's
 * wishlist is the editor's own, and their to-do list is theirs. What this file sets is marked with
 * `todoSource`, and a status the person chose is never overruled (see `wishlistTransition`).
 *
 * The gift itself stays a surprise. The owner may not know what was gifted until the board's `giftRevealAt`
 * (`giftsHiddenFrom`), and a to-do that ticks itself off would tell them, so nothing is marked done before
 * then: gifts said before the date are settled by the `boards:wishlistTodos` task once it passes, later
 * ones at once. A wishlist without a reveal date never marks anything done by itself.
 *
 * Two flags on the board say what the task has still to do: `wishlistTodosAt` (its bookmarks were made
 * to-dos; missing on wishlists from before this existed) and `giftsSettledAt` (its gifts were marked done).
 */

import Parse from 'parse/node.js';
import { giftsHiddenFrom } from './boardAccessRules';
import { giftsOnBoard } from './boardGifts';

export type TodoStatus = 'todo' | 'done';
export type TodoSource = 'wishlist' | 'gift';
export interface TodoState { status?: TodoStatus | null; source?: TodoSource | null }
export type WishlistEvent = 'listed' | 'unlisted' | 'gifted' | 'ungifted';

/**
 * The state a bookmark moves to, or null to leave it alone.
 *
 * Only a bookmark with no status becomes a to-do, so "done" and a to-do of the person's own stay theirs;
 * leaving the wishlist takes back only what the wishlist set; and a gift ticks off whatever is still to do.
 */
export function wishlistTransition({ status, source }: TodoState, event: WishlistEvent): TodoState | null {
  switch (event) {
    case 'listed': return status ? null : { status: 'todo', source: 'wishlist' };
    case 'unlisted': return status === 'todo' && source === 'wishlist' ? { status: null, source: null } : null;
    case 'gifted': return status === 'todo' ? { status: 'done', source: 'gift' } : null;
    case 'ungifted': return status === 'done' && source === 'gift' ? { status: 'todo', source: 'wishlist' } : null;
  }
}

const BATCH = 100;
const websitePointer = (objectId: string) => ({ __type: 'Pointer', className: 'websites', objectId });
const boardPointer = (objectId: string) => ({ __type: 'Pointer', className: 'boards', objectId });
const ownerOf = (board: Parse.Object): string | undefined => board.get('owner')?.id;

/** Moves the owner's bookmarks among `websiteIds` through `event`. Returns how many changed. */
async function applyToBookmarks(ownerId: string, websiteIds: string[], event: WishlistEvent): Promise<number> {
  let changed = 0;
  for (let i = 0; i < websiteIds.length; i += BATCH) {
    const query = new Parse.Query('websites');
    query.containedIn('objectId', websiteIds.slice(i, i + BATCH));
    query.equalTo('user', { __type: 'Pointer', className: '_User', objectId: ownerId });
    query.select('todoStatus', 'todoSource');
    query.limit(BATCH);
    const moved: Parse.Object[] = [];
    for (const row of await query.find({ useMasterKey: true })) {
      const next = wishlistTransition({ status: row.get('todoStatus'), source: row.get('todoSource') }, event);
      if (!next) continue;
      if (next.status) row.set('todoStatus', next.status); else row.unset('todoStatus');
      if (next.source) row.set('todoSource', next.source); else row.unset('todoSource');
      moved.push(row);
    }
    if (moved.length) await Parse.Object.saveAll(moved, { useMasterKey: true });
    changed += moved.length;
  }
  return changed;
}

/** The ids of every bookmark on a board, in pages. */
async function websiteIdsOnBoard(boardId: string): Promise<string[]> {
  const ids: string[] = [];
  for (let skip = 0; ; skip += 1000) {
    const query = new Parse.Query('boardBookmarks');
    query.equalTo('board', boardPointer(boardId));
    query.notEqualTo('isDeleted', true);
    query.select('website');
    query.ascending('createdAt');
    query.limit(1000);
    query.skip(skip);
    const rows = await query.find({ useMasterKey: true });
    for (const row of rows) if (row.get('website')?.id) ids.push(row.get('website').id);
    if (rows.length < 1000) return ids;
  }
}

/** Those of `websiteIds` that are not on any (other) live wishlist of the owner's. */
async function onNoWishlist(ownerId: string, websiteIds: string[]): Promise<string[]> {
  const wishlists = new Parse.Query('boards');
  wishlists.equalTo('owner', { __type: 'Pointer', className: '_User', objectId: ownerId });
  wishlists.equalTo('wishlist', true);
  wishlists.notEqualTo('isDeleted', true);
  wishlists.select('objectId');
  wishlists.limit(1000);
  const boards = await wishlists.find({ useMasterKey: true });
  if (!boards.length) return websiteIds;

  const kept = new Set<string>();
  for (let i = 0; i < websiteIds.length; i += BATCH) {
    const query = new Parse.Query('boardBookmarks');
    query.containedIn('website', websiteIds.slice(i, i + BATCH).map(websitePointer));
    query.containedIn('board', boards.map((board) => boardPointer(board.id!)));
    query.notEqualTo('isDeleted', true);
    query.select('website');
    query.limit(1000);
    for (const row of await query.find({ useMasterKey: true })) kept.add(row.get('website')?.id);
  }
  return websiteIds.filter((id) => !kept.has(id));
}

/** A to-do that could not be set must never fail the filing, the gift or the board edit it came with. */
async function quietly<T>(what: string, work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work();
  } catch (error: any) {
    console.error(`[wishlist] ${what} failed:`, error?.message || error);
    return undefined;
  }
}

/** A bookmark was filed on `board`. */
export async function wishlistItemAdded(board: Parse.Object | string, websiteId: string, addedBy: string): Promise<void> {
  if (typeof board === 'string' || board.get('wishlist') !== true || ownerOf(board) !== addedBy) return;
  await quietly('making a new item a to-do', () => applyToBookmarks(addedBy, [websiteId], 'listed'));
}

/** Bookmarks left `board`: taken off it, or the board was deleted. Call it once they are gone from it. */
export async function wishlistItemsRemoved(board: Parse.Object, websiteIds: string[]): Promise<void> {
  const ownerId = ownerOf(board);
  if (board.get('wishlist') !== true || !ownerId || !websiteIds.length) return;
  await quietly('taking back the to-dos of removed items', async () =>
    applyToBookmarks(ownerId, await onNoWishlist(ownerId, websiteIds), 'unlisted'));
}

/** The board became a wishlist, or stopped being one. Call it once the board is saved. */
export async function wishlistToggled(board: Parse.Object): Promise<void> {
  const ownerId = ownerOf(board);
  if (!ownerId) return;
  await quietly('switching a wishlist', async () => {
    if (board.get('wishlist') === true) return listWholeBoard(board);
    await applyToBookmarks(ownerId, await onNoWishlist(ownerId, await websiteIdsOnBoard(board.id!)), 'unlisted');
    // So that switching it on again starts over.
    board.unset('wishlistTodosAt');
    board.unset('giftsSettledAt');
    await board.save(null, { useMasterKey: true });
  });
}

async function listWholeBoard(board: Parse.Object): Promise<number> {
  const changed = await applyToBookmarks(ownerOf(board)!, await websiteIdsOnBoard(board.id!), 'listed');
  board.set('wishlistTodosAt', new Date());
  await board.save(null, { useMasterKey: true });
  return changed;
}

/** Marks what was gifted as done, once the owner may know. Safe to call on any wishlist at any time. */
export async function settleGifts(board: Parse.Object, now = new Date()): Promise<number> {
  const ownerId = ownerOf(board);
  if (board.get('wishlist') !== true || !ownerId || giftsHiddenFrom(true, board.get('giftRevealAt'), now)) return 0;
  const changed = await applyToBookmarks(ownerId, [...(await giftsOnBoard(board.id!)).keys()], 'gifted');
  board.set('giftsSettledAt', now);
  await board.save(null, { useMasterKey: true });
  return changed;
}

/** The reveal date moved. Settles the gifts now if that date has passed, else leaves them to the task. */
export async function giftRevealChanged(board: Parse.Object): Promise<void> {
  await quietly('settling gifts', () => settleGifts(board));
}

/** Someone said they will get an item, or took it back. Nothing happens while the owner may not know. */
export async function wishlistGiftChanged(board: Parse.Object, websiteId: string, event: 'gifted' | 'ungifted'): Promise<void> {
  const ownerId = ownerOf(board);
  if (!ownerId || giftsHiddenFrom(true, board.get('giftRevealAt'))) return;
  await quietly('updating a gifted item', () => applyToBookmarks(ownerId, [websiteId], event));
}

/** What the scheduled task does: wishlists whose items are not to-dos yet, and gifts whose date has come. */
export async function runWishlistTodos(now = new Date(), limit = 200): Promise<{ listed: number; settled: number; failed: number }> {
  const wishlists = () => {
    const query = new Parse.Query('boards');
    query.equalTo('wishlist', true);
    query.notEqualTo('isDeleted', true);
    query.limit(limit);
    return query;
  };
  const result = { listed: 0, settled: 0, failed: 0 };
  const each = async (boards: Parse.Object[], work: (board: Parse.Object) => Promise<unknown>, key: 'listed' | 'settled') => {
    for (const board of boards) {
      try {
        await work(board);
        result[key]++;
      } catch (error: any) {
        result.failed++;
        console.error(`[wishlist] board ${board.id} failed:`, error?.message || error);
      }
    }
  };
  // First, so a gift on a wishlist from before this existed finds its to-do.
  await each(await wishlists().doesNotExist('wishlistTodosAt').find({ useMasterKey: true }), listWholeBoard, 'listed');
  await each(
    await wishlists().lessThanOrEqualTo('giftRevealAt', now).doesNotExist('giftsSettledAt').find({ useMasterKey: true }),
    (board) => settleGifts(board, now), 'settled',
  );
  return result;
}
