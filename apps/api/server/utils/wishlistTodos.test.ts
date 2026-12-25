/** Which wishlist events move a bookmark's to-do state. Run with: npm run test:wishlistTodos */
import assert from 'node:assert/strict';
import { wishlistTransition as next } from './wishlistTodos';

// On the wishlist: a to-do, unless the person already said something about it.
assert.deepEqual(next({}, 'listed'), { status: 'todo', source: 'wishlist' });
assert.equal(next({ status: 'done' }, 'listed'), null);
assert.equal(next({ status: 'todo' }, 'listed'), null, 'their own to-do stays theirs');

// Off it: only what the wishlist set goes.
assert.deepEqual(next({ status: 'todo', source: 'wishlist' }, 'unlisted'), { status: null, source: null });
assert.equal(next({ status: 'todo' }, 'unlisted'), null);
assert.equal(next({ status: 'done', source: 'gift' }, 'unlisted'), null, 'a gift that was given stays done');

// Gifted: done. Taken back: to do again, unless the person marked it done.
assert.deepEqual(next({ status: 'todo', source: 'wishlist' }, 'gifted'), { status: 'done', source: 'gift' });
assert.deepEqual(next({ status: 'todo' }, 'gifted'), { status: 'done', source: 'gift' });
assert.equal(next({}, 'gifted'), null, 'they took it off their to-dos');
assert.deepEqual(next({ status: 'done', source: 'gift' }, 'ungifted'), { status: 'todo', source: 'wishlist' });
assert.equal(next({ status: 'done' }, 'ungifted'), null);

console.log('wishlistTodos tests passed');
process.exit(0);
