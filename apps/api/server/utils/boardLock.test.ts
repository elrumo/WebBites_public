import assert from 'node:assert/strict';
import {
    AttemptLimiter, hashBoardPassword, keepsOutOfEverything, nextHiddenFrom, parseBoardPassword, parseLockType,
    signUnlockToken, verifyBoardPassword, verifyUnlockToken, UNLOCK_TTL_MS,
} from './boardLock';

let passed = 0;
let failed = 0;
const test = async (name: string, run: () => void | Promise<void>) => {
    try { await run(); passed++; console.log(`  ok  ${name}`); }
    catch (error: any) { failed++; console.log(`  FAIL ${name}\n       ${error.message}`); }
};

const secret = 'test-secret';

async function main() {

await test('parseLockType accepts the two types and "no lock"', () => {
    assert.equal(parseLockType('password'), 'password');
    assert.equal(parseLockType('biometric'), 'biometric');
    for (const none of ['none', '', null, undefined]) assert.equal(parseLockType(none), null);
    assert.throws(() => parseLockType('pin'));
});

await test('parseBoardPassword enforces a length', () => {
    assert.equal(parseBoardPassword('abcd'), 'abcd');
    assert.throws(() => parseBoardPassword('abc'));
    assert.throws(() => parseBoardPassword('x'.repeat(129)));
    assert.throws(() => parseBoardPassword(1234));
});

await test('a password verifies against its hash and nothing else', async () => {
    const hash = await hashBoardPassword('open sesame');
    assert.ok(hash.startsWith('scrypt$'));
    assert.equal(await verifyBoardPassword('open sesame', hash), true);
    assert.equal(await verifyBoardPassword('open sesamE', hash), false);
    assert.equal(await verifyBoardPassword('open sesame', 'garbage'), false);
    assert.equal(await verifyBoardPassword('open sesame', undefined), false);
});

await test('equal passwords store differently', async () => {
    assert.notEqual(await hashBoardPassword('same'), await hashBoardPassword('same'));
});

await test('an unlock token is good for its user, board and lock version only', () => {
    const now = 1_000_000;
    const { token } = signUnlockToken(secret, 'u1', 'b1', 3, now);
    assert.equal(verifyUnlockToken(secret, token, 'u1', 'b1', 3, now + 1000), true);
    assert.equal(verifyUnlockToken(secret, token, 'u2', 'b1', 3, now + 1000), false);
    assert.equal(verifyUnlockToken(secret, token, 'u1', 'b2', 3, now + 1000), false);
    // A new password bumps the version, which ends the unlock.
    assert.equal(verifyUnlockToken(secret, token, 'u1', 'b1', 4, now + 1000), false);
    assert.equal(verifyUnlockToken('other', token, 'u1', 'b1', 3, now + 1000), false);
});

await test('an unlock token expires and a forged one fails', () => {
    const now = 1_000_000;
    const { token, expiresAt } = signUnlockToken(secret, 'u1', 'b1', 0, now);
    assert.equal(expiresAt, now + UNLOCK_TTL_MS);
    assert.equal(verifyUnlockToken(secret, token, 'u1', 'b1', 0, expiresAt + 1), false);
    const forged = `${expiresAt + 99999}.${token.split('.')[1]}`;
    assert.equal(verifyUnlockToken(secret, forged, 'u1', 'b1', 0, now), false);
    for (const bad of [undefined, '', 'nope', '.abc', '12.']) assert.equal(verifyUnlockToken(secret, bad, 'u1', 'b1', 0, now), false);
});

await test('the attempt limiter stops after five misses and forgets them after the window', () => {
    const limiter = new AttemptLimiter(5, 1000);
    for (let i = 0; i < 5; i++) { assert.equal(limiter.allowed('k', 0), true); limiter.fail('k', 0); }
    assert.equal(limiter.allowed('k', 500), false);
    assert.equal(limiter.allowed('other', 500), true);
    assert.equal(limiter.allowed('k', 1001), true);
    limiter.fail('k', 2000);
    limiter.clear('k');
    assert.equal(limiter.allowed('k', 2000), true);
});

await test('a board keeps its bookmarks out of Everything when hidden or locked', () => {
    assert.equal(keepsOutOfEverything(undefined, undefined), false);
    assert.equal(keepsOutOfEverything(false, null), false);
    assert.equal(keepsOutOfEverything(true, undefined), true);
    assert.equal(keepsOutOfEverything(undefined, 'password'), true);
    assert.equal(keepsOutOfEverything(false, 'biometric'), true);
});

await test('the board hide never overrides the Private section', () => {
    assert.equal(nextHiddenFrom('', true), 'board');
    assert.equal(nextHiddenFrom(undefined, true), 'board');
    assert.equal(nextHiddenFrom('board', true), 'board');
    assert.equal(nextHiddenFrom('board', false), '');
    assert.equal(nextHiddenFrom('library', true), 'library');
    assert.equal(nextHiddenFrom('everywhere', false), 'everywhere');
    assert.equal(nextHiddenFrom('', false), '');
});

}

main().then(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    if (failed) process.exit(1);
});
