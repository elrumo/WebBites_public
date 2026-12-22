'use strict';
// Run: node test/indexes.test.js
const assert = require('node:assert/strict');
const { ensureIndexes, INDEXES } = require('../src/indexes');
const { definitions } = require('../src/schema');

const quiet = { log() {}, warn() {}, error() {} };
/** A stand-in for a MongoDB database: `have` is what each collection has, `fail(name, key, options)` may return an error code. */
const fake = (have = {}, fail = () => null) => {
  const built = [];
  return {
    built,
    collection: (name) => ({
      async indexes() {
        if (!have[name]) throw Object.assign(new Error('ns does not exist'), { code: 26 });
        return have[name];
      },
      async createIndex(key, options) {
        const code = fail(name, key, options);
        if (code) throw Object.assign(new Error('refused'), { code });
        built.push([name, key, Boolean(options?.unique)]);
      },
    }),
  };
};

(async () => {
  // A new install has no collections yet: everything is built.
  let db = fake();
  await ensureIndexes(db, quiet);
  assert.equal(db.built.length, Object.values(INDEXES).flat().length);

  // An index someone made by hand, under another name or without `unique`, is left alone.
  const wanted = { c: [[{ a: 1 }, { unique: true }], [{ a: 1, b: -1 }]] };
  db = fake({ c: [{ name: '_id_', key: { _id: 1 } }, { name: 'mine', key: { a: 1 } }] });
  await ensureIndexes(db, quiet, wanted);
  assert.deepEqual(db.built, [['c', { a: 1, b: -1 }, false]]);

  // Duplicate rows: a plain index instead of the unique one. Any other failure skips that index only.
  db = fake({ c: [] }, (_, key, options) => (options?.unique ? 11000 : null));
  await ensureIndexes(db, quiet, wanted);
  assert.deepEqual(db.built, [['c', { a: 1 }, false], ['c', { a: 1, b: -1 }, false]]);
  db = fake({ c: [] }, (_, key) => (key.b ? null : 85));
  await ensureIndexes(db, quiet, wanted);
  assert.deepEqual(db.built, [['c', { a: 1, b: -1 }, false]]);

  // schema.js: MongoDB stores a pointer as `_p_<field>`, so an index on the bare name is never used.
  for (const { className, fields, indexes = {} } of definitions) {
    for (const key of Object.values(indexes).flatMap(Object.keys)) {
      assert.notEqual(fields[key]?.type, 'Pointer', `${className}: index ${key} by its column, _p_${key}`);
    }
  }

  console.log('  ok   indexes');
})().catch((e) => { console.log('  FAIL', e.message); process.exit(1); });
