'use strict';
// Run: node test/passwordChange.test.js
// A new password ends the account's sign-in keys at the API, and nothing else does.
const assert = require('node:assert/strict');
const Parse = require('parse/node');
Parse.initialize('test', 'test', 'test');

const { notePasswordChange, endSignInKeys } = require('../src/cloud/passwordChange');

process.env.BACKEND_URL = 'http://api.test';
process.env.CUSTOM_API_KEY = 'internal';

const stored = () => Parse.Object.fromJSON({ className: '_User', objectId: 'u1', username: 'me' });
const calls = [];
const api = (status) => async (url, options) => { calls.push({ url, options }); return { ok: status < 400, status }; };

(async () => {
  // A changed password on an existing account.
  let object = stored();
  object.set('password', 'a new one');
  let request = { object, original: stored(), context: {} };
  notePasswordChange(request);
  assert.equal(await endSignInKeys(request, api(200)), true);
  assert.equal(calls[0].url, 'http://api.test/v1/triggers/users/passwordChanged');
  assert.equal(calls[0].options.headers.Authorization, 'internal');
  assert.deepEqual(JSON.parse(calls[0].options.body), { userId: 'u1' });

  // The API being down does not undo the change.
  assert.equal(await endSignInKeys(request, api(503)), false);
  assert.equal(await endSignInKeys(request, async () => { throw new Error('down'); }), false);

  // Any other save, and a new account.
  calls.length = 0;
  object = stored();
  object.set('name', 'Me');
  request = { object, original: stored(), context: {} };
  notePasswordChange(request);
  assert.equal(await endSignInKeys(request, api(200)), false);
  object = new Parse.User({ username: 'new', password: 'first' });
  request = { object, context: {} };
  notePasswordChange(request);
  assert.equal(await endSignInKeys(request, api(200)), false);
  assert.equal(calls.length, 0);

  console.log('passwordChange: ok');
})().catch((error) => { console.error(error); process.exit(1); });
