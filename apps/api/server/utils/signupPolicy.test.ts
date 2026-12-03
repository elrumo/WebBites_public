// Run: bun server/utils/signupPolicy.test.ts
import assert from 'node:assert/strict';
import { signupAllowed } from './signupPolicy';
import { validateChanges } from './settings/registry';

assert.equal(signupAllowed('a@x.com', undefined, undefined), true, 'unset means open');
assert.equal(signupAllowed('a@x.com', 'open', ''), true);
assert.equal(signupAllowed('a@x.com', 'closed', 'a@x.com'), false, 'closed ignores the list');
assert.equal(signupAllowed('A@X.com ', 'allowlist', 'b@y.com, a@x.com'), true, 'exact address, any case');
assert.equal(signupAllowed('z@x.com', 'allowlist', 'b@y.com\n@x.com'), true, 'domain entry');
assert.equal(signupAllowed('z@evilx.com', 'allowlist', '@x.com'), false, 'domain must match whole');
assert.equal(signupAllowed('z@sub.x.com', 'allowlist', '@x.com'), false, 'no subdomains');
assert.equal(signupAllowed('a@x.com', 'allowlist', ''), false, 'empty list lets nobody in');
assert.equal(signupAllowed('a@x.com', 'bogus', 'a@x.com'), false, 'unknown mode fails closed');

// The admin page validates the list before it is stored.
const ok = validateChanges({ SIGNUP_MODE: 'allowlist', SIGNUP_ALLOWLIST: 'a@x.com, @y.org;b@z.io' });
assert.equal(ok.ok, true, JSON.stringify(ok.errors));
assert.equal(validateChanges({ SIGNUP_ALLOWLIST: 'a@x.com, not-an-email' }).ok, false);
assert.equal(validateChanges({ SIGNUP_MODE: 'everyone' }).ok, false);
assert.equal(validateChanges({ SIGNUP_ALLOWLIST: `${'a'.repeat(20)}@x.com,`.repeat(100) }).ok, true, 'long lists fit');
console.log('signupPolicy: ok');
