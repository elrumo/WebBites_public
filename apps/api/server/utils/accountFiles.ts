/**
 * Deleting an account's files, and what happens when the file store will not.
 *
 * The store can be down, or its access key can have expired, and neither is a reason to refuse
 * someone the deletion of their account. So a request the store does not answer is written down
 * (`PendingFileDeletion`, master key only) and the deletion carries on; the scheduled task
 * `files:deletePending` removes the files once the store works again.
 *
 * Written down first, on purpose: the rows that say which files were whose are destroyed next, so
 * if the note cannot be saved this throws and the account deletion stops there.
 */

import Parse from 'parse/node.js';
import * as Minio from 'minio';
import { captureException } from '#root/server/utils/sentry.js';
import { s3Settings } from '#root/server/utils/storage/config';
import { userStoragePrefixes } from '#root/server/utils/userStorageKeys';

const CLASS_NAME = 'PendingFileDeletion';

/** While someone waits for their account to go: a store that stalls is treated as one that is down. */
const DELETE_TIMEOUT_MS = 20_000;
/** In the scheduled task, where a very large library may take its time. */
const RETRY_TIMEOUT_MS = 10 * 60_000;
/** Notes handled per run of the scheduled task. */
const RETRY_BATCH = 100;

export interface UserStorage {
    client: Pick<Minio.Client, 'removeObjects' | 'listObjectsV2'>;
    bucket: string;
    /** Set by the first request that failed; the rest of this deletion does not ask again. */
    failure?: unknown;
}

/** The bucket every upload lands in, or null where files are not kept in S3. */
export function userStorage(): UserStorage | null {
    const settings = s3Settings();
    if (!settings) return null;

    const client = new Minio.Client({
        endPoint: settings.endPoint,
        port: settings.port,
        useSSL: settings.useSSL,
        accessKey: settings.accessKey,
        secretKey: settings.secretKey,
        region: settings.region,
    });
    return { client, bucket: settings.bucket };
}

/** Remove these objects now, or leave them to the scheduled task. Returns how many went now. */
export async function removeKeysOrDefer(storage: UserStorage, userId: string, keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    try {
        if (storage.failure) throw storage.failure;
        await withTimeout(removeKeys(storage, keys), DELETE_TIMEOUT_MS);
        return keys.length;
    } catch (error) {
        await defer(storage, userId, error, { keys });
        return 0;
    }
}

/** Remove everything under the user's own prefixes now, or leave it to the scheduled task. */
export async function sweepUserFilesOrDefer(storage: UserStorage, userId: string): Promise<number> {
    try {
        if (storage.failure) throw storage.failure;
        return await withTimeout(sweepUserFiles(storage, userId), DELETE_TIMEOUT_MS);
    } catch (error) {
        await defer(storage, userId, error, { sweep: true });
        return 0;
    }
}

/**
 * The scheduled task: delete what earlier account deletions could not.
 *
 * Stops at the first failure, since the store is most likely still down. The note that failed goes
 * to the back of the queue (its `updatedAt` moves), so one bad file never holds up the rest.
 */
export async function retryPendingFileDeletions(
    storage: UserStorage | null = userStorage()
): Promise<{ done: number; accountsStillHere: number; failed: boolean }> {
    const result = { done: 0, accountsStillHere: 0, failed: false };
    if (!storage) return result;

    const query = new Parse.Query(CLASS_NAME);
    query.ascending('updatedAt');
    query.limit(RETRY_BATCH);
    const notes = await query.find({ useMasterKey: true });

    for (const note of notes) {
        const userId: string = note.get('userId');
        try {
            // A deletion that failed later on left the account in place, and its files are still in use.
            if (await accountExists(userId)) {
                result.accountsStillHere++;
                note.increment('attempts');
                await note.save(null, { useMasterKey: true });
                continue;
            }
            await withTimeout((async () => {
                await removeKeys(storage, note.get('keys') ?? []);
                if (note.get('sweep')) await sweepUserFiles(storage, userId);
            })(), RETRY_TIMEOUT_MS);
            await note.destroy({ useMasterKey: true });
            result.done++;
        } catch (error) {
            result.failed = true;
            console.error('[accountFiles] The file store still refuses to delete the files of deleted accounts:', error);
            captureException(error);
            note.increment('attempts');
            note.set('lastError', describe(error));
            await note.save(null, { useMasterKey: true })
                .catch((saveError) => console.error('[accountFiles] Could not update the note:', saveError));
            break;
        }
    }
    return result;
}

async function defer(storage: UserStorage, userId: string, error: unknown, what: { keys?: string[]; sweep?: boolean }) {
    // Reported once per deletion: every later file fails for the same reason.
    if (!storage.failure) {
        storage.failure = error;
        console.error(`[accountFiles] The file store did not delete the files of ${userId}; leaving them to files:deletePending:`, error);
        captureException(error);
    }

    const note = new Parse.Object(CLASS_NAME);
    note.setACL(new Parse.ACL());
    await note.save({
        userId,
        keys: what.keys ?? [],
        sweep: what.sweep === true,
        attempts: 0,
        lastError: describe(error),
    }, { useMasterKey: true });
}

async function accountExists(userId: string): Promise<boolean> {
    const query = new Parse.Query(Parse.User);
    query.equalTo('objectId', userId);
    return (await query.count({ useMasterKey: true })) > 0;
}

/**
 * Remove objects by key, failing if the store refused any of them.
 *
 * `removeObjects` sends the batch in quiet mode and *resolves* with whatever
 * the store would not delete, so without the check a denied key reads as done
 * and the file stays for good. A key that is already gone counts as deleted.
 */
async function removeKeys(storage: UserStorage, keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const refused = await storage.client.removeObjects(storage.bucket, keys);
    if (refused.length > 0) {
        throw new Error(`Storage refused to delete ${refused.length} of ${keys.length} files, e.g. ${JSON.stringify(refused[0])}`);
    }
}

/**
 * Two writers, two shapes. Parse Server's S3 adapter keys uploads
 * `parse/user/<id>/…` (`generateKey` in apps/parse/src/files.js), while the
 * backend's own `uploadToS3` wrote `/userFiles/<id>/…` — with the leading
 * slash it passed, hence both spellings.
 */
async function sweepUserFiles(storage: UserStorage, userId: string): Promise<number> {
    const names: string[] = [];
    for (const prefix of userStoragePrefixes(userId)) {
        const found: string[] = await new Promise((resolve, reject) => {
            const keys: string[] = [];
            const stream = storage.client.listObjectsV2(storage.bucket, prefix, true);
            stream.on('data', (item) => { if (item.name) keys.push(item.name); });
            stream.on('end', () => resolve(keys));
            stream.on('error', reject);
        });
        names.push(...found);
    }

    await removeKeys(storage, names);
    return names.length;
}

function describe(error: unknown): string {
    return String((error as Error)?.message || error).slice(0, 500);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`The file store did not answer within ${ms / 1000} seconds`)), ms);
    });
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
