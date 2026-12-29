'use strict';
// Run: node test/cloudGuards.test.js
// The owner guards, the sign-up rule and who may become administrator, with Parse's SDK but no server.
const assert = require('node:assert/strict');
const Parse = require('parse/node');
Parse.initialize('test', 'test', 'test');
global.Parse = Parse;
const triggers = {};
Parse.Cloud = new Proxy({}, { get: (_t, kind) => (name, handler) => { triggers[`${kind}:${typeof name === 'string' ? name : name.className}`] = handler; } });

const { guardOwnedSave, guardOwnedDelete, limitToOwner } = require('../src/cloud/ownership');
const { signupAllowed } = require('../src/cloud/signupPolicy');
const instance = require('../src/cloud/instance');

const user = (id) => Parse.User.createWithoutData(id);
const row = (fields) => { const o = new Parse.Object('websites'); o.set(fields); return o; };
/** A stored row: no pending changes. */
const stored = (fields) => Parse.Object.fromJSON({ className: 'websites', objectId: 'w1', ...fields });
const pointer = (id) => ({ __type: 'Pointer', className: '_User', objectId: id });
const refuses = (work, code) => assert.throws(work, (e) => e.code === code);

// New rows.
let object = row({ url: 'https://a.test', user: user('me') });
guardOwnedSave({ object, user: user('me'), master: false });
assert.deepEqual(object.getACL().permissionsById, { me: { read: true, write: true } }, 'the owner alone');
object = row({ url: 'https://a.test' });
guardOwnedSave({ object, user: user('me'), master: false });
assert.equal(object.get('user').id, 'me', 'a row without an owner is yours');
refuses(() => guardOwnedSave({ object: row({ user: user('you') }), user: user('me'), master: false }), 119);
refuses(() => guardOwnedSave({ object: row({ user: user('you') }), master: false }), 119);

// Links.
for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x']) {
  refuses(() => guardOwnedSave({ object: row({ url }), user: user('me'), master: false }), 142);
}
for (const url of ['https://a.test', 'a.test', '', 'webbites://note/1']) guardOwnedSave({ object: row({ url }), user: user('me'), master: false });
object = row({ user: user('you') });
guardOwnedSave({ object, master: true });
assert.equal(object.getACL(), null, 'the servers are not limited');

// Stored files: markup is shown without scripts or an origin, everything else as it is.
const { fileHeaders } = require('../src/cloud/fileHeaders');
for (const name of ['page.html', 'x.HTM', 'icon.svg', 'parseUser=a_fileName=b.html', 'feed.xml']) {
  assert.match(fileHeaders(name)['Content-Security-Policy'], /^sandbox; default-src 'none'/, name);
}
for (const name of ['photo.png', 'paper.pdf', 'html', '', undefined]) assert.equal(fileHeaders(name)['Content-Security-Policy'], undefined);
assert.equal(fileHeaders('photo.png')['X-Content-Type-Options'], 'nosniff');

// Existing rows.
const original = stored({ user: pointer('me') });
object = stored({ user: pointer('me') });
object.set('siteTitle', 'New');
guardOwnedSave({ object, original, user: user('me'), master: false });
refuses(() => guardOwnedSave({ object, original, user: user('you'), master: false }), 101);
refuses(() => guardOwnedSave({ object, original: stored({}), user: user('you'), master: false }), 101);
object.set('user', user('you'));
refuses(() => guardOwnedSave({ object, original, user: user('me'), master: false }), 119);
object = stored({ user: pointer('me') });
const everyone = new Parse.ACL(); everyone.setPublicReadAccess(true); everyone.setPublicWriteAccess(true);
object.setACL(everyone);
guardOwnedSave({ object, original, user: user('me'), master: false });
assert.deepEqual(object.getACL().permissionsById, { me: { read: true, write: true } }, 'a client cannot open a row up');
guardOwnedDelete({ object: original, user: user('me'), master: false });
refuses(() => guardOwnedDelete({ object: original, user: user('you'), master: false }), 101);
refuses(() => guardOwnedDelete({ object: original, master: false }), 101);

// Queries.
const where = (request) => { const query = new Parse.Query('websites').equalTo('user', user('you')); limitToOwner({ query, ...request }); return query.toJSON().where; };
assert.equal(where({ user: user('me') }).user.objectId, 'me');
assert.deepEqual(where({}).objectId, { $in: [] });
assert.equal(where({ master: true }).user.objectId, 'you');
for (const name of ['beforeFind:websites', 'beforeSubscribe:websites', 'beforeSave:userOptions', 'beforeDelete:files', 'beforeSave:feedback']) assert.ok(triggers[name], name);
assert.ok(!triggers['beforeSave:websites'], 'newMain.js registers that one');

// Sign-ups: the same answers as apps/api/server/utils/signupPolicy.ts.
assert.equal(signupAllowed('a@x.com', undefined, ''), true);
assert.equal(signupAllowed('a@x.com', 'closed', 'a@x.com'), false);
assert.equal(signupAllowed('A@X.com', 'allowlist', 'b@y.org, a@x.com'), true);
assert.equal(signupAllowed('any@y.org', 'allowlist', '@y.org'), true);
assert.equal(signupAllowed('any@evil-y.org', 'allowlist', '@y.org'), false);
assert.equal(signupAllowed(undefined, 'allowlist', '@y.org a@x.com'), false);
assert.equal(signupAllowed('a@x.com', 'nonsense', ''), false);

// Administrator: the email address, never the username, and only while there is none.
(async () => {
  const run = async ({ wanted, email, username, admins = false }) => {
    process.env.INITIAL_ADMIN_EMAIL = wanted;
    let made = false;
    const first = Parse.Query.prototype.first;
    const save = Parse.Object.prototype.save;
    Parse.Query.prototype.first = async function () { return this.className === '_Role' ? new Parse.Role('admin', new Parse.ACL()) : (admins ? user('boss') : undefined); };
    Parse.Object.prototype.save = async function () { if (this.className === '_User' && this.get('role')) made = true; return this; };
    const account = new Parse.User(); account.id = 'new'; account.set({ email, username });
    const log = console.log; console.log = () => {};
    try { await instance.assignAdminToNewUser(account); } finally {
      console.log = log; Parse.Query.prototype.first = first; Parse.Object.prototype.save = save; delete process.env.INITIAL_ADMIN_EMAIL;
    }
    return made;
  };
  assert.equal(await run({ wanted: 'owner@x.com', email: 'Owner@x.com', username: 'o' }), true);
  assert.equal(await run({ wanted: 'owner@x.com', username: 'owner@x.com' }), false, 'a username is not an address');
  assert.equal(await run({ wanted: 'owner@x.com', email: 'owner@x.com', username: 'o', admins: true }), false, 'one is enough');
  assert.equal(await run({ wanted: 'none', email: 'none', username: 'none' }), false);
  console.log('  ok   cloudGuards');
})().catch((e) => { console.log('  FAIL', e.message); process.exit(1); });
