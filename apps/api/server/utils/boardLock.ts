/**
 * Locked boards, kept free of Parse and h3 so the rules can be tested alone.
 *
 * A board is locked in one of two ways, and the two are not equally strong:
 *
 * - `password`: the board has a password of its own. Only a scrypt hash is
 *   stored (in `boardLocks`, which no client can read), and the board's
 *   bookmarks are served only to a request that carries an unlock token the
 *   server minted after seeing the password. This one is enforced here.
 * - `biometric`: the device decides (Face ID, Touch ID, Windows Hello). The
 *   server cannot see a fingerprint, so this is a gate in the apps and the web
 *   page, not a check the API makes. It keeps a board away from whoever picks
 *   up an unlocked phone; it does not stop a script holding the account's
 *   session.
 *
 * Either way a locked board's bookmarks stay out of Everything, see
 * `boardPrivacy.ts`.
 */

import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const LOCK_TYPES = ['password', 'biometric'] as const;
export type LockType = (typeof LOCK_TYPES)[number];

/** Header the apps send the unlock token in. */
export const UNLOCK_HEADER = 'x-board-unlock';
/** How long an unlock lasts. The apps lock again on their own sooner than this. */
export const UNLOCK_TTL_MS = 30 * 60 * 1000;
export const MIN_BOARD_PASSWORD = 4;
export const MAX_BOARD_PASSWORD = 128;

/** Wrong guesses allowed per person and board inside the window. */
export const MAX_FAILED_ATTEMPTS = 5;
export const ATTEMPT_WINDOW_MS = 5 * 60 * 1000;

export const isLockType = (value: unknown): value is LockType =>
    value === 'password' || value === 'biometric';

/**
 * A client's `type`: a lock type, or `none` / empty / null for "no lock".
 * Throws a plain `Error` fit for a 400 on anything else.
 */
export function parseLockType(raw: unknown): LockType | null {
    if (raw === null || raw === undefined || raw === '' || raw === 'none') return null;
    if (isLockType(raw)) return raw;
    throw new Error('type must be password, biometric or none');
}

/** A board password as typed: a string of a usable length. Throws a plain `Error` fit for a 400. */
export function parseBoardPassword(raw: unknown): string {
    if (typeof raw !== 'string') throw new Error('password is required');
    if (raw.length < MIN_BOARD_PASSWORD) throw new Error(`The password needs at least ${MIN_BOARD_PASSWORD} characters`);
    if (raw.length > MAX_BOARD_PASSWORD) throw new Error(`The password can have at most ${MAX_BOARD_PASSWORD} characters`);
    return raw;
}

const SCRYPT_KEYLEN = 32;

const scryptAsync = (password: string, salt: Buffer): Promise<Buffer> =>
    new Promise((resolve, reject) =>
        scrypt(password, salt, SCRYPT_KEYLEN, (error, key) => (error ? reject(error) : resolve(key))));

/** `scrypt$<salt>$<hash>`, hex. A fresh salt every time, so equal passwords store differently. */
export async function hashBoardPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await scryptAsync(password, salt);
    return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

export async function verifyBoardPassword(password: string, stored: unknown): Promise<boolean> {
    if (typeof stored !== 'string') return false;
    const [scheme, saltHex, hashHex] = stored.split('$');
    if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
    const expected = Buffer.from(hashHex, 'hex');
    if (expected.length !== SCRYPT_KEYLEN) return false;
    const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'));
    return timingSafeEqual(actual, expected);
}

const sign = (secret: string, userId: string, boardId: string, version: number, expires: number) =>
    createHmac('sha256', secret).update(`unlock:${userId}:${boardId}:${version}:${expires}`).digest('hex');

/**
 * A token that says "this user entered this board's password". Bound to the
 * board's `lockVersion`, which changes whenever the password does, so setting
 * a new password ends every unlock already out there.
 */
export function signUnlockToken(
    secret: string, userId: string, boardId: string, version: number,
    now = Date.now(), ttlMs = UNLOCK_TTL_MS,
): { token: string; expiresAt: number } {
    const expiresAt = now + ttlMs;
    return { token: `${expiresAt}.${sign(secret, userId, boardId, version, expiresAt)}`, expiresAt };
}

export function verifyUnlockToken(
    secret: string, token: unknown, userId: string, boardId: string, version: number, now = Date.now(),
): boolean {
    if (typeof token !== 'string') return false;
    const dot = token.indexOf('.');
    const expires = Number(token.slice(0, dot));
    if (dot < 1 || !Number.isFinite(expires) || expires < now) return false;
    const given = Buffer.from(token.slice(dot + 1));
    const wanted = Buffer.from(sign(secret, userId, boardId, version, expires));
    return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/**
 * Failed unlock attempts per key, remembered in this process.
 * ponytail: per process, so several API instances each allow their own five
 * guesses; a shared store (Redis) if the API is scaled out and this matters.
 */
export class AttemptLimiter {
    private failures = new Map<string, number[]>();

    constructor(private max = MAX_FAILED_ATTEMPTS, private windowMs = ATTEMPT_WINDOW_MS) {}

    private recent(key: string, now: number): number[] {
        const kept = (this.failures.get(key) ?? []).filter((at) => now - at < this.windowMs);
        if (kept.length) this.failures.set(key, kept);
        else this.failures.delete(key);
        return kept;
    }

    /** Whether one more guess may be tried. */
    allowed(key: string, now = Date.now()): boolean {
        return this.recent(key, now).length < this.max;
    }

    fail(key: string, now = Date.now()): void {
        this.failures.set(key, [...this.recent(key, now), now]);
    }

    clear(key: string): void {
        this.failures.delete(key);
    }
}

/**
 * Whether a board keeps its bookmarks out of Everything: the owner switched
 * "Show in Everything" off, or the board is locked. Takes the two stored
 * values rather than a Parse object.
 */
export function keepsOutOfEverything(hideFromEverything: unknown, lockType: unknown): boolean {
    return hideFromEverything === true || isLockType(lockType);
}

/**
 * The `hiddenFrom` a bookmark should carry given what it already has and
 * whether any board it is in keeps it out of Everything. `library` and
 * `everywhere` are the user's own choice (the Private section) and always win;
 * `board` is the one this module owns, and it is set and cleared with the boards.
 */
export function nextHiddenFrom(current: unknown, inKeepOutBoard: boolean): string {
    if (current === 'library' || current === 'everywhere') return String(current);
    return inKeepOutBoard ? 'board' : '';
}
