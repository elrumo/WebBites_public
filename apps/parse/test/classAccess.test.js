'use strict';
// Run: node test/classAccess.test.js
const assert = require('node:assert/strict');
const { applyClassAccess, tightened, SERVER_CLASSES, SIGNED_IN, OPS } = require('../src/classAccess');

const ALL = { '*': true };
const open = () => Object.fromEntries(OPS.map((op) => [op, ALL]));
const quiet = () => { const lines = []; return { lines, log: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) }; };

// A stand-in for Parse.Schema over a map of class name to permissions.
const fake = (db) => {
  class Schema {
    static async all() { return Object.entries(db).map(([className, classLevelPermissions]) => ({ className, classLevelPermissions })); }
    constructor(name) { this.name = name; }
    setCLP(clp) { this.clp = clp; }
    async save() { assert.ok(!(this.name in db), `${this.name} exists already`); db[this.name] = this.clp; }
    async update() { if (db[this.name].broken) throw new Error('no'); db[this.name] = this.clp; }
  }
  return { Schema };
};

(async () => {
  // "Everybody" becomes "signed in", with whatever else was allowed kept; a tighter one is not loosened.
  assert.deepEqual(tightened({ find: ALL }, { find: SIGNED_IN }), { find: SIGNED_IN });
  assert.deepEqual(tightened({ find: { '*': true, 'role:admin': true } }, { find: SIGNED_IN }), { find: { 'role:admin': true, ...SIGNED_IN } });
  assert.equal(tightened({ find: {} }, { find: SIGNED_IN }), null);
  assert.equal(tightened({ find: { 'role:admin': true } }, { find: SIGNED_IN }), null);
  // No permissions recorded means everybody.
  assert.deepEqual(tightened(undefined, { find: SIGNED_IN, create: {} }), { find: SIGNED_IN, create: {} });
  assert.equal(tightened({ create: {} }, { create: {} }), null);

  // A fresh database: every server class exists afterwards, closed.
  let db = {};
  await applyClassAccess(fake(db), quiet());
  for (const name of SERVER_CLASSES) assert.deepEqual(db[name], Object.fromEntries(OPS.map((op) => [op, {}])), name);

  // An old one: everything open.
  db = { apiWebhooks: open(), websites: open(), plans: open(), waitlist: open(), analytics: open(), _Role: open(), mine: open(),
    protected: { find: {}, get: {}, create: {}, update: {}, delete: {} } };
  let out = quiet();
  let result = await applyClassAccess(fake(db), out);
  for (const op of OPS) { assert.deepEqual(db.apiWebhooks[op], {}); assert.deepEqual(db.waitlist[op], {}); assert.deepEqual(db.analytics[op], {}); }
  assert.deepEqual(db.websites.find, SIGNED_IN);
  assert.deepEqual(db.websites.addField, ALL, "addField is clientSchema.js's");
  assert.deepEqual(db.plans.find, ALL, 'the price list stays readable');
  assert.deepEqual(db.plans.update, {});
  assert.deepEqual(db._Role.create, {});
  assert.deepEqual(db.mine, open(), 'a class nobody listed is not changed');
  assert.deepEqual(result.open, ['mine']);
  assert.ok(out.lines.some((l) => l.includes('mine')), 'but it is reported');

  // Running again changes nothing, and other settings in the permissions survive.
  db.apiWebhooks.protectedFields = { '*': ['secret'] };
  result = await applyClassAccess(fake(db), quiet());
  assert.deepEqual(result.changed, []);
  assert.deepEqual(db.apiWebhooks.protectedFields, { '*': ['secret'] });

  // One class that fails does not leave the others open.
  db = { boards: { ...open(), broken: true }, waitlist: open() };
  out = quiet();
  await applyClassAccess(fake(db), out);
  assert.deepEqual(db.waitlist.find, {});
  assert.ok(out.lines.some((l) => l.includes('boards')));

  console.log('  ok   classAccess');
})().catch((e) => { console.log('  FAIL', e.message); process.exit(1); });
