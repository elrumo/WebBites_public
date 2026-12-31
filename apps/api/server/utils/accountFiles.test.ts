/**
 * A file store that is down must not stop an account from being deleted, and
 * must not lose track of the files either. Run with:
 *
 *   npm run test:accountFiles
 */

import { EventEmitter } from 'node:events';
import Parse from 'parse/node.js';
import { removeKeysOrDefer, retryPendingFileDeletions, sweepUserFilesOrDefer, type UserStorage } from './accountFiles';

let pass = 0, fail = 0;
const check = (name: string, cond: boolean, got?: unknown) => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.error(`  FAIL ${name}`, got === undefined ? '' : JSON.stringify(got)); }
};

/** Just enough of Parse to keep `PendingFileDeletion` rows and answer "does this account exist?". */
interface Row { id: string; data: Record<string, any>; updatedAt: number }
let rows: Row[] = [];
let accounts = new Set<string>();
let clock = 0;
let refuseSaves = false;

Parse.initialize('app', 'js', 'master');
(Parse as any).CoreManager.setRESTController({
    ajax: () => Promise.reject(new Error('not used')),
    request: async (method: string, path: string, body: any) => {
        const id = path.split('/')[2];
        if (path === 'classes/_User') return { results: [], count: accounts.has(body.where.objectId) ? 1 : 0 };
        if (!path.startsWith('classes/PendingFileDeletion')) throw new Error(`unexpected ${method} ${path}`);
        if (method === 'GET') {
            const sorted = [...rows].sort((a, b) => a.updatedAt - b.updatedAt).slice(0, body.limit);
            return { results: sorted.map((row) => ({ objectId: row.id, ...structuredClone(row.data) })) };
        }
        if (method === 'DELETE') { rows = rows.filter((row) => row.id !== id); return {}; }
        if (refuseSaves) throw new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'no');
        const { _method, _ApplicationId, ...fields } = body;
        if (method === 'POST') {
            rows.push({ id: `n${++clock}`, data: fields, updatedAt: clock });
            return { objectId: `n${clock}`, createdAt: new Date().toISOString() };
        }
        const row = rows.find((r) => r.id === id)!;
        for (const [key, value] of Object.entries<any>(fields)) {
            row.data[key] = value?.__op === 'Increment' ? (row.data[key] ?? 0) + value.amount : value;
        }
        row.updatedAt = ++clock;
        return { updatedAt: new Date().toISOString() };
    },
});

/** A bucket in memory that can be made to refuse its key. */
function store(objects: string[]) {
    const state = { objects: new Set(objects), down: false, denied: new Set<string>(), calls: 0 };
    const refuse = () => Object.assign(new Error('The Access Key Id you provided does not exist in our records.'), { code: 'InvalidAccessKeyId' });
    const storage = (): UserStorage => ({
        bucket: 'webbites',
        client: {
            removeObjects: async (_bucket: string, keys: string[]) => {
                state.calls++;
                if (state.down) throw refuse();
                const denied = keys.filter((key) => state.denied.has(key));
                for (const key of keys) if (!state.denied.has(key)) state.objects.delete(key);
                return denied.map((Key) => ({ Error: { Key, Code: 'AccessDenied' } }));
            },
            listObjectsV2: (_bucket: string, prefix: string) => {
                state.calls++;
                const stream = new EventEmitter();
                setImmediate(() => {
                    if (state.down) return stream.emit('error', refuse());
                    for (const name of state.objects) if (name.startsWith(prefix)) stream.emit('data', { name });
                    stream.emit('end');
                });
                return stream;
            },
        } as unknown as UserStorage['client'],
    });
    return { state, storage };
}

(async () => {
    const quiet = console.error;
    console.error = (...args: unknown[]) => { if (String(args[0]).includes('FAIL')) quiet(...args); };

    const mine = ['parse/user/u1/a.png', '/userFiles/u1/b.png'];
    const stray = 'parse/device-screenshot-24d96deb-36ab-4742-b8b7-256081def525.png';
    const other = 'parse/user/u2/c.png';

    // The store works: files go at once and nothing is left to do.
    let { state, storage } = store([...mine, stray, other]);
    let s = storage();
    check('stray files go now', (await removeKeysOrDefer(s, 'u1', [stray])) === 1);
    check('the sweep goes now', (await sweepUserFilesOrDefer(s, 'u1')) === 2);
    check('nothing written down', rows.length === 0 && !s.failure);
    check("another user's files stay", [...state.objects].join() === other, [...state.objects]);

    // The store refuses its key: the deletion carries on and every file is written down.
    ({ state, storage } = store([...mine, stray, other]));
    state.down = true;
    s = storage();
    check('a refused key does not throw', (await removeKeysOrDefer(s, 'u1', [stray])) === 0);
    check('the store is not asked again', (await sweepUserFilesOrDefer(s, 'u1')) === 0 && state.calls === 1, state.calls);
    check('the stray key and the sweep are both written down', rows.length === 2 && rows[0].data.keys[0] === stray && rows[1].data.sweep === true, rows);
    check('no client can read the note', JSON.stringify(rows[0].data.ACL) === '{}', rows[0].data.ACL);

    // Still down: the task leaves the notes in place, and the one that failed goes to the back.
    let result = await retryPendingFileDeletions(storage());
    check('still down: nothing is lost', result.failed && result.done === 0 && rows.length === 2, result);
    check('still down: the note moves to the back', rows[0].updatedAt > rows[1].updatedAt && rows[0].data.attempts === 1, rows);

    // Works again, but the account was never deleted: its files are in use.
    state.down = false;
    accounts = new Set(['u1']);
    result = await retryPendingFileDeletions(storage());
    check('an account that still exists keeps its files', result.accountsStillHere === 2 && state.objects.size === 4 && rows.length === 2, result);

    // Works again and the account is gone.
    accounts = new Set();
    result = await retryPendingFileDeletions(storage());
    check('the files go and so do the notes', result.done === 2 && !result.failed && rows.length === 0, result);
    check("only the deleted account's files went", [...state.objects].join() === other, [...state.objects]);

    // One object the store will not delete does not read as done.
    ({ state, storage } = store([stray]));
    state.denied.add(stray);
    s = storage();
    await removeKeysOrDefer(s, 'u1', [stray]);
    check('a denied object is written down', rows.length === 1 && Boolean(s.failure), rows);
    rows = [];

    // The note cannot be saved: the deletion has to stop while the rows still say whose files they are.
    ({ state, storage } = store([stray]));
    state.down = true;
    refuseSaves = true;
    const threw = await removeKeysOrDefer(storage(), 'u1', [stray]).then(() => false, () => true);
    check('throws when the note cannot be saved', threw);

    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
})();
