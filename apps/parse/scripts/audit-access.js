#!/usr/bin/env node
'use strict';
// Looks through the database for things that should not be there, and changes nothing unless told to:
//
//   docker compose exec parse node scripts/audit-access.js          a report
//   docker compose exec parse node scripts/audit-access.js --fix    also give ownerless permissions back to the owner
//
// It lists
//   1. every administrator, to check that you know them all;
//   2. rows anyone could read or write because they were saved without permissions (an ACL);
//   3. webhooks, automations and similar rows the API did not make itself (the API always sets their owner's
//      permissions, so one without them came from somewhere else). --fix does not touch these: look at them first.
//
// --fix sets the owner's ACL on the rows of (2) and takes public access off user accounts. Runs inside the
// Parse container and talks to MongoDB directly (DATABASE_URI).
const { MongoClient } = require('mongodb');

/** Rows that belong to one person, by the pointer that says who. */
const PERSONAL = { websites: 'user', userOptions: 'user', bookmarksToImport: 'user', ImportSession: 'user', files: 'user' };
/** Rows the API acts on for their owner, always saved with the owner's ACL. */
const TRUSTED = {
  apiWebhooks: 'user', automations: 'owner', boards: 'owner', boardBookmarks: 'owner',
  digestSettings: 'user', digestDevices: 'user', rssPublicFeeds: 'user', rssSubscriptions: 'user',
};

/** Parse stores an ACL as the ids that may read (`_rperm`) and write (`_wperm`). No list at all means everyone. */
const OPEN = { $or: [{ _rperm: { $exists: false } }, { _wperm: { $exists: false } }, { _rperm: '*' }, { _wperm: '*' }] };
const ownedBy = (field) => ({ [`_p_${field}`]: { $regex: '^_User\\$' } });

/** The id in a stored pointer (`_User$abc` → `abc`). A bare '$' would be read as a field path. */
const ownerId = (field) => ({ $arrayElemAt: [{ $split: [{ $ifNull: [`$_p_${field}`, ''] }, { $literal: '$' }] }, 1] });

/** The update that makes the owner the only one with access. */
function ownerOnly(field) {
  const id = ownerId(field);
  return [{ $set: {
    _rperm: [id], _wperm: [id],
    _acl: { $arrayToObject: [[{ k: id, v: { r: true, w: true } }]] },
  } }];
}

/** Rows that somebody other than their owner may change, or everyone. */
const notOwnersOwn = (field) => ({ $or: [...OPEN.$or, {
  $expr: { $ne: ['$_wperm', [ownerId(field)]] },
}] });

async function audit(db, { fix = false, log = console.log } = {}) {
  const found = { admins: [], open: {}, untrusted: {}, publicUsers: 0, fixed: {} };

  const roles = await db.collection('_Role').find({ name: 'admin' }).toArray();
  const members = await db.collection('_Join:users:_Role').find({ owningId: { $in: roles.map((r) => r._id) } }).toArray();
  found.admins = await db.collection('_User')
    .find({ $or: [{ _p_role: { $in: roles.map((r) => `_Role$${r._id}`) } }, { _id: { $in: members.map((m) => m.relatedId) } }] },
      { projection: { username: 1, email: 1, _created_at: 1 } }).toArray();
  log(`Administrators: ${found.admins.length}`);
  for (const a of found.admins) log(`  ${a._id}  ${a.email || '(no email)'}  username "${a.username}"  since ${a._created_at?.toISOString?.() || '?'}`);

  log('\nPersonal rows anyone could read or change:');
  for (const [name, field] of Object.entries(PERSONAL)) {
    const rows = db.collection(name);
    const count = await rows.countDocuments(OPEN);
    if (!count) continue;
    const orphans = count - await rows.countDocuments({ $and: [OPEN, ownedBy(field)] });
    found.open[name] = count;
    log(`  ${name}: ${count}${orphans ? ` (${orphans} without an owner, which --fix leaves alone)` : ''}`);
    if (fix) {
      const result = await rows.updateMany({ $and: [OPEN, ownedBy(field)] }, ownerOnly(field));
      found.fixed[name] = result.modifiedCount;
      log(`    fixed ${result.modifiedCount}`);
    }
  }
  const publicUser = { $or: [{ _rperm: '*' }, { _wperm: '*' }, { _rperm: { $exists: false } }, { _wperm: { $exists: false } }] };
  found.publicUsers = await db.collection('_User').countDocuments(publicUser);
  if (found.publicUsers) {
    log(`  _User: ${found.publicUsers} accounts`);
    if (fix) {
      const result = await db.collection('_User').updateMany(publicUser, [{ $set: {
        _rperm: ['$_id'], _wperm: ['$_id'], _acl: { $arrayToObject: [[{ k: '$_id', v: { r: true, w: true } }]] },
      } }]);
      found.fixed._User = result.modifiedCount;
      log(`    fixed ${result.modifiedCount}`);
    }
  }
  if (!Object.keys(found.open).length && !found.publicUsers) log('  none');

  log('\nRows the API acts on that it did not make itself:');
  for (const [name, field] of Object.entries(TRUSTED)) {
    const rows = await db.collection(name).find(notOwnersOwn(field), { projection: { [`_p_${field}`]: 1, url: 1, _created_at: 1 } }).limit(50).toArray();
    if (!rows.length) continue;
    found.untrusted[name] = rows.map((r) => r._id);
    log(`  ${name}: ${rows.length}${rows.length === 50 ? ' or more' : ''}`);
    for (const r of rows.slice(0, 20)) log(`    ${r._id}  ${r[`_p_${field}`] || '(no owner)'}  ${r.url || ''}  ${r._created_at?.toISOString?.() || ''}`);
  }
  if (!Object.keys(found.untrusted).length) log('  none');
  return found;
}

module.exports = { audit };

if (require.main === module) {
  (async () => {
    if (!process.env.DATABASE_URI) { console.error('DATABASE_URI is not set.'); process.exit(2); }
    const fix = process.argv.includes('--fix');
    const client = new MongoClient(process.env.DATABASE_URI);
    try {
      await client.connect();
      await audit(client.db(), { fix });
      if (!fix) console.log('\nNothing was changed. Run again with --fix to give personal rows back to their owners.');
    } finally {
      await client.close();
    }
  })().catch((e) => { console.error('Failed:', e.message); process.exit(1); });
}
