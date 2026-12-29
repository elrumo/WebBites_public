import { HTTPError, getHeader } from 'nitro/h3';
import Parse from 'parse/node.js';
import { markHiddenInMeilisearch } from './meilisearchTrash';
import { saveWebsiteToSearchIndices } from './serverUtils.js';
import { clearCap, requireCap } from './usageCap';
import {
    UNLOCK_HEADER, keepsOutOfEverything, nextHiddenFrom, verifyBoardPassword, verifyUnlockToken,
} from './boardLock';

/**
 * The Parse side of locked boards and "Show in Everything" (the rules
 * themselves are in `boardLock.ts`).
 *
 * A bookmark in a board that is locked or kept out of Everything carries
 * `hiddenFrom: "board"`. That reuses everything `hiddenFrom` already does: the
 * search filter, the type/tag/colour listings, MCP and the digest all treat a
 * non-empty value as "not in the library", while the board itself still lists
 * the bookmark and the Private section (`library`/`everywhere` only) does not.
 */

const BoardBookmarks = Parse.Object.extend('boardBookmarks');
const Websites = Parse.Object.extend('websites');
const BoardLocks = Parse.Object.extend('boardLocks');

/** The key unlock tokens are signed with. Falls back like the share-link secret does. */
export function unlockSecret(): string {
    const secret = process.env.BOARD_LOCK_SECRET || process.env.SHARE_LINK_SECRET || process.env.VITE_PARSE_MASTER_KEY;
    if (!secret) throw new HTTPError({ statusCode: 500, statusMessage: 'Board locks are not configured' });
    return secret;
}

export const boardLockType = (board: Parse.Object) => (board.get('lockType') as string | undefined) || null;
export const boardLockVersion = (board: Parse.Object) => Number(board.get('lockVersion')) || 0;
export const boardKeepsOutOfEverything = (board: Parse.Object) =>
    keepsOutOfEverything(board.get('hideFromEverything'), board.get('lockType'));

/**
 * Throws 423 unless the request may read this board's bookmarks: the board is
 * not password-locked, or the request carries a valid unlock token. A
 * biometric lock is the device's to enforce, so it passes here.
 */
export function assertBoardReadable(event: any, board: Parse.Object, userId: string): void {
    if (boardLockType(board) !== 'password') return;
    const token = getHeader(event, UNLOCK_HEADER);
    if (verifyUnlockToken(unlockSecret(), token, userId, board.id, boardLockVersion(board))) return;
    throw new HTTPError({
        statusCode: 423,
        statusMessage: 'This board is locked',
        // Which one: deleting a folder can meet a locked board further down.
        data: { errorCode: 'BOARD_LOCKED', lockType: 'password', board: { id: board.id, name: board.get('name') } },
    });
}

// ─── The password's hash ─────────────────────────────────────────────────────

/** Held in its own class, with no ACL, so only the server's master key can read it. */
export async function getLockHash(boardId: string): Promise<string | null> {
    const row = await new Parse.Query(BoardLocks).equalTo('boardId', boardId).first({ useMasterKey: true });
    return (row?.get('hash') as string | undefined) ?? null;
}

/**
 * Throws unless `password` is the board's. The guess is counted before it is checked (guesses sent
 * together would otherwise all see the same count), and the right one clears the count.
 */
export async function requireBoardPassword(board: Parse.Object, userId: string, password: unknown): Promise<void> {
    const who = `${userId}:${board.id}`;
    await requireCap('boardPassword', who, 'Too many wrong passwords. Try again in a few minutes.');
    const ok = typeof password === 'string' && await verifyBoardPassword(password, await getLockHash(board.id));
    if (!ok) {
        throw new HTTPError({ statusCode: 400, statusMessage: 'That is not the board\'s password', data: { errorCode: 'WRONG_PASSWORD' } });
    }
    await clearCap('boardPassword', who);
}

export async function saveLockHash(boardId: string, ownerId: string, hash: string): Promise<void> {
    const row = (await new Parse.Query(BoardLocks).equalTo('boardId', boardId).first({ useMasterKey: true })) ?? new BoardLocks();
    row.set('boardId', boardId);
    row.set('user', { __type: 'Pointer', className: '_User', objectId: ownerId });
    row.set('hash', hash);
    row.setACL(new Parse.ACL());
    await row.save(null, { useMasterKey: true });
}

export async function deleteLockHash(boardId: string): Promise<void> {
    const row = await new Parse.Query(BoardLocks).equalTo('boardId', boardId).first({ useMasterKey: true });
    if (row) await row.destroy({ useMasterKey: true });
}

// ─── Keeping bookmarks out of Everything ─────────────────────────────────────

const CHUNK = 100;

/**
 * Brings `hiddenFrom` in line with the boards for these bookmarks: `board` on
 * the ones sitting in a board that is locked or kept out of Everything, cleared
 * on the ones that no longer are. A bookmark the user hid themselves is left
 * as it is. Idempotent, so any route that changes a membership or a board's
 * settings can just call it for what it touched.
 */
export async function reconcileEverything(userId: string, websiteIds: string[]): Promise<void> {
    const ids = [...new Set(websiteIds)].filter(Boolean);
    for (let i = 0; i < ids.length; i += CHUNK) {
        await reconcileChunk(userId, ids.slice(i, i + CHUNK));
    }
}

async function reconcileChunk(userId: string, ids: string[]): Promise<void> {
    const memberships = await new Parse.Query(BoardBookmarks)
        .containedIn('website', ids.map((objectId) => ({ __type: 'Pointer', className: 'websites', objectId })))
        .notEqualTo('isDeleted', true)
        .include('board')
        .select('website', 'board.lockType', 'board.hideFromEverything', 'board.isDeleted')
        .limit(1000)
        .find({ useMasterKey: true });

    const inKeepOut = new Set<string>();
    for (const entry of memberships) {
        const board = entry.get('board');
        if (board && !board.get('isDeleted') && boardKeepsOutOfEverything(board)) inKeepOut.add(entry.get('website')?.id);
    }

    const rows = await new Parse.Query(Websites)
        .containedIn('objectId', ids)
        .equalTo('user', { __type: 'Pointer', className: '_User', objectId: userId })
        .select('hiddenFrom')
        .limit(ids.length)
        .find({ useMasterKey: true });

    const changed: Record<string, string[]> = { board: [], '': [] };
    for (const row of rows) {
        const current = row.get('hiddenFrom') || '';
        const next = nextHiddenFrom(current, inKeepOut.has(row.id));
        if (next === current) continue;
        if (next === '') row.unset('hiddenFrom');
        else row.set('hiddenFrom', next);
        changed[next].push(row.id);
    }
    const dirty = rows.filter((row) => row.dirty());
    if (dirty.length === 0) return;
    await Parse.Object.saveAll(dirty, { useMasterKey: true });

    for (const [value, changedIds] of Object.entries(changed)) {
        if (changedIds.length === 0) continue;
        // Same fallback `visibility.post.ts` has: a missed partial update would
        // leave the bookmark in (or out of) the grid for good.
        const indexed = await markHiddenInMeilisearch(changedIds, value);
        if (!indexed) {
            await Promise.all(changedIds.map((id) =>
                saveWebsiteToSearchIndices(id, 'reconcileEverything')
                    .catch((error: any) => console.error('[boardPrivacy] re-index failed for', id, error?.message || error))));
        }
    }
}

/**
 * Every bookmark in a board, after the board's own settings changed.
 * ponytail: the first 5,000 memberships; a board past that needs a paged job.
 */
export async function reconcileBoard(userId: string, boardId: string): Promise<void> {
    const ids: string[] = [];
    for (let skip = 0; skip < 5000; skip += 1000) {
        const entries = await new Parse.Query(BoardBookmarks)
            .equalTo('board', { __type: 'Pointer', className: 'boards', objectId: boardId })
            .notEqualTo('isDeleted', true)
            .select('website')
            .limit(1000)
            .skip(skip)
            .find({ useMasterKey: true });
        for (const entry of entries) if (entry.get('website')?.id) ids.push(entry.get('website').id);
        if (entries.length < 1000) break;
    }
    await reconcileEverything(userId, ids);
}
