'use strict';
// Run: node test/notifications.test.js
// The waitlist invite and the feedback emails, against a stubbed Parse and mailer.
const assert = require('node:assert/strict');
const path = require('node:path');

const sent = [];
const mailerPath = require.resolve('../src/mailer');
require.cache[mailerPath] = {
  id: mailerPath, filename: mailerPath, loaded: true,
  exports: {
    appName: () => 'TestApp', siteUrl: () => 'https://example.test',
    sendMail: async (m) => { sent.push(m); return { success: true }; },
  },
};

const hooks = {};
const users = { u1: { email: 'author@example.test', username: 'Ann <b>' }, u2: { email: 'other@example.test', username: 'Bo' } };
const rows = { w1: { email: 'new@example.test', name: '<script>x</script>', canCreateAccount: true } };
const obj = (data, id) => ({ id, get: (k) => data[k], set: (k, v) => { data[k] = v; }, save: async () => {} });
class Query {
  constructor(cls) { this.cls = cls; this.where = {}; }
  equalTo(k, v) { this.where[k] = v; return this; }
  containedIn(k, v) { this.where[k] = v; return this; }
  async get(id) { return obj(this.cls === 'waitlist' ? rows[id] : users[id], id); }
  async first() { return null; }
  async each(fn) {
    if (this.cls === Parse.User) for (const id of this.where.objectId) await fn(obj(users[id], id));
  }
}
const Parse = global.Parse = { User: 'User', Query, Cloud: { afterSave: (cls, fn) => { hooks[cls] = fn; } } };
// Parse.Query.get on a user looks the row up by id too
Query.prototype.get = async function (id) { return obj(this.cls === 'waitlist' ? rows[id] : users[id], id); };

require(path.join('..', 'src', 'cloud', 'notifications.js'));

(async () => {
  // waitlist invite: sent once, name escaped
  await hooks.waitlist({ object: { id: 'w1' } });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'new@example.test');
  assert.ok(sent[0].html.includes('&lt;script&gt;'));
  assert.ok(!sent[0].html.includes('<script>'));
  console.log('  ok   waitlist invite');

  // feedback status change: author gets one escaped email; backlog/closed send none
  sent.length = 0;
  const feedback = (status, comments) => obj({ status, title: '<i>t</i>', createdBy: { id: 'u1' }, comments }, 'f1');
  const before = obj({ status: 'open', comments: [] }, 'f1');
  await hooks.feedback({ object: feedback('planned', []), original: before });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].html.includes('&lt;i&gt;t&lt;/i&gt;'));
  assert.ok(sent[0].html.includes('https://example.test/feedback?feedbackId=f1'));
  sent.length = 0;
  await hooks.feedback({ object: feedback('closed', []), original: before });
  assert.equal(sent.length, 0);
  console.log('  ok   feedback status');

  // new comment: everyone on the thread except its author
  sent.length = 0;
  const thread = [{ user: { userId: 'u1' } }, { user: { userId: 'u2' } }];
  await hooks.feedback({ object: feedback('open', thread), original: obj({ status: 'open', comments: [thread[0]] }, 'f1') });
  assert.deepEqual(sent.map((m) => m.to), ['author@example.test']);
  console.log('  ok   feedback comment');

  // a brand-new row has no `original`
  sent.length = 0;
  await hooks.feedback({ object: feedback('open', []), original: undefined });
  assert.equal(sent.length, 0);
  console.log('  ok   new feedback row');
})().catch((e) => { console.log('  FAIL', e.message); process.exit(1); });
