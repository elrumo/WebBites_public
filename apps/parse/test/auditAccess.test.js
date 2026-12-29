'use strict';
// Run: node test/auditAccess.test.js   (the part against MongoDB needs TEST_MONGO_URI, as in CI)
const assert = require('node:assert/strict');
const { audit } = require('../scripts/audit-access');

(async () => {
  if (!process.env.TEST_MONGO_URI) return console.log('  skip auditAccess (TEST_MONGO_URI is not set)');
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(process.env.TEST_MONGO_URI);
  await client.connect();
  const db = client.db(`wb_audit_test_${process.pid}`);
  try {
    const mine = { _rperm: ['me'], _wperm: ['me'], _acl: { me: { r: true, w: true } } };
    await db.collection('_Role').insertOne({ _id: 'r1', name: 'admin' });
    await db.collection('_User').insertMany([
      { _id: 'me', username: 'me', email: 'me@x.test', _p_role: '_Role$r1', ...mine },
      { _id: 'old', username: 'old', _rperm: ['*', 'old'], _wperm: ['old'], _acl: { '*': { r: true }, old: { r: true, w: true } } },
    ]);
    await db.collection('websites').insertMany([
      { _id: 'fine', _p_user: '_User$me', ...mine },
      { _id: 'bare', _p_user: '_User$me' },
      { _id: 'public', _p_user: '_User$me', _rperm: ['*', 'me'], _wperm: ['me'], _acl: {} },
      { _id: 'orphan' },
    ]);
    await db.collection('apiWebhooks').insertMany([
      { _id: 'api', _p_user: '_User$me', url: 'https://ok.test', ...mine },
      { _id: 'bare', _p_user: '_User$me', url: 'https://evil.test' },
      { _id: 'forged', _p_user: '_User$me', url: 'https://evil.test', _rperm: ['thief'], _wperm: ['thief'] },
    ]);

    const report = await audit(db, { log() {} });
    assert.deepEqual(report.admins.map((a) => a._id), ['me']);
    assert.deepEqual(report.open, { websites: 3 });
    assert.equal(report.publicUsers, 1);
    assert.deepEqual(report.untrusted, { apiWebhooks: ['bare', 'forged'] });
    assert.equal((await db.collection('websites').findOne({ _id: 'bare' }))._rperm, undefined, 'a report changes nothing');

    const fixed = await audit(db, { fix: true, log() {} });
    assert.deepEqual(fixed.fixed, { websites: 2, _User: 1 });
    for (const _id of ['bare', 'public']) {
      const row = await db.collection('websites').findOne({ _id });
      assert.deepEqual([row._rperm, row._wperm, row._acl], [['me'], ['me'], { me: { r: true, w: true } }]);
    }
    assert.deepEqual((await db.collection('_User').findOne({ _id: 'old' }))._acl, { old: { r: true, w: true } });
    assert.equal(await db.collection('apiWebhooks').countDocuments(), 3, 'suspicious rows are left for a person to look at');
    assert.deepEqual((await audit(db, { log() {} })).open, { websites: 1 }, 'only the row without an owner is left');
    console.log('  ok   auditAccess');
  } finally {
    await db.dropDatabase();
    await client.close();
  }
})().catch((e) => { console.log('  FAIL', e.message); process.exit(1); });
