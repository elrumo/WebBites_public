'use strict';
// Run: node test/todoState.test.js
const assert = require('node:assert/strict');
const Parse = require('parse/node');
const { normaliseTodoState, openedChanged } = require('../src/todoState');

const now = new Date('2026-12-25T10:00:00Z');
const later = new Date('2026-12-31T09:00:00Z');

/** A saved bookmark with `saved` columns, then `write` on top of it, as beforeSave sees it. */
const save = (saved, write, options = {}) => {
  const website = Parse.Object.fromJSON({ className: 'websites', objectId: 'w1', ...saved });
  for (const [key, value] of Object.entries(write)) (value === null ? website.unset(key) : website.set(key, value));
  normaliseTodoState(website, { now, ...options });
  const read = (key) => website.get(key);
  return {
    todoStatus: read('todoStatus'), doneAt: read('doneAt'), todoSource: read('todoSource'),
    remindAt: read('remindAt'), remindVia: read('remindVia'), dirty: website.dirtyKeys(),
  };
};
const iso = (date) => ({ __type: 'Date', iso: date.toISOString() });

// Marked done: stamped, and its reminder goes.
let row = save({ todoStatus: 'todo', remindAt: iso(later), remindVia: 'email' }, { todoStatus: 'done' });
assert.equal(row.todoStatus, 'done');
assert.deepEqual(row.doneAt, now);
assert.equal(row.remindAt, undefined);
assert.equal(row.remindVia, undefined);

// Back to to do, or no to-do at all: no done date is left behind.
row = save({ todoStatus: 'done', doneAt: iso(now) }, { todoStatus: 'todo' });
assert.equal(row.todoStatus, 'todo');
assert.equal(row.doneAt, undefined);
row = save({ todoStatus: 'done', doneAt: iso(now) }, { todoStatus: null });
assert.equal(row.todoStatus, undefined);
assert.equal(row.doneAt, undefined);
assert.equal(save({}, { todoStatus: 'later' }).todoStatus, undefined);

// A reminder keeps its channel, gets one when the client sent none, and goes as a whole.
assert.equal(save({}, { remindAt: later, remindVia: 'notification' }).remindVia, 'notification');
assert.equal(save({}, { remindAt: later }).remindVia, 'email');
assert.equal(save({}, { remindAt: later, remindVia: 'pigeon' }).remindVia, 'email');
assert.equal(save({ remindAt: iso(later), remindVia: 'email' }, { remindAt: null }).remindVia, undefined);
assert.equal(save({}, { remindVia: 'email' }).remindVia, undefined);
// To do with a reminder, in one save.
row = save({}, { todoStatus: 'todo', remindAt: later, remindVia: 'notification' });
assert.deepEqual([row.todoStatus, row.remindAt, row.remindVia], ['todo', later, 'notification']);

assert.equal(save({}, { remindAt: later, remindVia: 'device' }).remindVia, 'device');

// A reminder makes a to-do, also of something done; no longer a to-do means no reminder.
assert.equal(save({}, { remindAt: later }).todoStatus, 'todo');
row = save({ todoStatus: 'done', doneAt: iso(now) }, { remindAt: later });
assert.deepEqual([row.todoStatus, row.doneAt, row.remindAt], ['todo', undefined, later]);
row = save({ todoStatus: 'todo', remindAt: iso(later), remindVia: 'email' }, { todoStatus: null });
assert.deepEqual([row.todoStatus, row.remindAt, row.remindVia], [undefined, undefined, undefined]);
assert.equal(save({}, { todoStatus: 'done', remindAt: later }).remindAt, undefined);
// The reminder went off: still to do.
row = save({ todoStatus: 'todo', remindAt: iso(now), remindVia: 'email' }, { remindAt: null }, { master: true });
assert.deepEqual([row.todoStatus, row.remindVia], ['todo', undefined]);

// The API marks its own changes; a person's choice takes the mark away, and nobody else can set it.
assert.equal(save({}, { todoStatus: 'todo', todoSource: 'wishlist' }, { master: true }).todoSource, 'wishlist');
assert.equal(save({ todoStatus: 'todo', todoSource: 'wishlist' }, { todoStatus: 'done' }).todoSource, undefined);
assert.equal(save({}, { todoSource: 'gift' }).todoSource, undefined);
assert.equal(save({ todoStatus: 'todo', todoSource: 'wishlist' }, { remindAt: later }).todoSource, undefined);

// Any other save touches none of it.
assert.deepEqual(save({ todoStatus: 'todo', todoSource: 'wishlist' }, { siteTitle: 'x' }).dirty, ['siteTitle']);

assert.equal(openedChanged({}, { openedAt: iso(now) }), true);
assert.equal(openedChanged({ openedAt: iso(now) }, { openedAt: iso(later) }), false);
assert.equal(openedChanged({ openedAt: iso(now) }, {}), true);

console.log('  ok   todoState');
