// node app/composables/useViewCache.test.js
//
// The cases worth pinning: an answer that changes nothing must hand back the
// same list (or every card is drawn again), and nothing deleted, hidden or left
// by another user may come out of a copy.
import assert from 'node:assert/strict'
import { reactive } from 'vue'

const storage = new Map()
globalThis.localStorage = { removeItem: (name) => storage.delete(name) }

const {
  EVERYWHERE, HIDDEN_PLACES, allowItems, clearViewCache, forgetItems, forgetViews, isGone, isIn,
  noteAdded, noteChanged, recallView, recentlyAdded, reconcileList, saveView, wasAdded, withChanges
} = await import('./useViewCache.js')

const site = (objectId, more = {}) => ({ objectId, siteTitle: objectId, tags: ['x'], ...more })
const ids = (list) => list?.map(item => item.objectId ?? item.customId) ?? null

// --- reconcileList -----------------------------------------------------------

const state = reactive({ list: [site('a'), site('b'), site('c')] })

// Nothing changed: the very same list, though every object in the answer is new.
assert.equal(reconcileList(state.list, [site('a'), site('b'), site('c')]), state.list)

// One card changed, one is new, one is gone, and the order is the server's.
const [a, b] = state.list
const next = reactive(reconcileList(state.list, [site('new'), site('b'), site('a', { siteTitle: 'edited' })]))
assert.deepEqual(ids(next), ['new', 'b', 'a'])
assert.equal(next[1], b)
assert.notEqual(next[2], a)
assert.equal(next[2].siteTitle, 'edited')

// The index runs behind: a copy updated live since then is kept, an older one is not.
const live = site('a', { siteTitle: 'live', updatedAt: new Date('2026-01-02') })
assert.equal(reconcileList([live], [site('a', { updatedAt: '2026-01-01T00:00:00Z' })])[0], live)
assert.notEqual(reconcileList([live], [site('a', { updatedAt: '2026-01-03T00:00:00Z' })])[0], live)

// Saves the server does not list yet stay on their side of the list, once.
const pending = { customId: 'p', isPlaceholder: true }
assert.deepEqual(ids(reconcileList([pending, site('a')], [site('a')], { extra: [pending] })), ['p', 'a'])
assert.deepEqual(ids(reconcileList([site('a'), site('n')], [site('a')], { extra: [site('n')], extraLast: true })), ['a', 'n'])
const second = { customId: 'q', isPlaceholder: true }
assert.deepEqual(ids(reconcileList([pending, second], [site('a')], { extra: [pending, second] })), ['p', 'q', 'a'])
assert.deepEqual(ids(reconcileList([], [site('n'), site('n'), site('a')], { extra: [site('n')] })), ['n', 'a'])

// --- copies ------------------------------------------------------------------

saveView('u1 library []', [site('a'), site('b'), site('c')])
saveView('u1 board 1', [site('a'), site('b')])
saveView('u1 board 12', [site('a')])

// Hidden from the library only: its boards still list it.
forgetItems(['a'], HIDDEN_PLACES.library)
assert.deepEqual(ids(recallView('u1 library []')), ['b', 'c'])
assert.deepEqual(ids(recallView('u1 board 1')), ['a', 'b'])
assert.ok(isGone('a', 'library []') && !isGone('a', 'board 1') && !isGone('a', 'private'))

// Taken off one board, not the one whose id starts the same.
forgetItems(['a'], ['board 1'])
assert.deepEqual(ids(recallView('u1 board 1')), ['b'])
assert.deepEqual(ids(recallView('u1 board 12')), ['a'])
assert.ok(isIn('board 1', ['board']) && !isIn('board 12', ['board 1']))

// Deleted: out of every copy, and out of an answer that still has it.
forgetItems(['b'])
assert.deepEqual(ids(recallView('u1 library []')), ['c'])
assert.deepEqual(ids(recallView('u1 board 1')), [])
assert.ok(['library []', 'board 9', 'private'].every(name => isGone('b', name)))
// An update of it that was already on its way does not bring it back; an undo does.
forgetItems(['b'], HIDDEN_PLACES[''])
assert.ok(isGone('b', 'library []'))
allowItems(['b'])
assert.ok(!isGone('b', 'library []'))

// A copy the caller changes is not the copy kept.
recallView('u1 library []').pop()
assert.deepEqual(ids(recallView('u1 library []')), ['c'])

// The oldest view makes room for the newest.
for (let i = 0; i < 20; i++) saveView(`u1 feed ${i}`, [])
assert.equal(recallView('u1 board 12'), null)

// --- users -------------------------------------------------------------------

// A copy belongs to one user, and a view without a key has none.
saveView('u1 library []', [site('a')])
assert.equal(recallView('u2 library []'), null)
assert.equal(recallView(null), null)

noteAdded(site('n'))
noteAdded(site('n', { siteTitle: 'enriched' }))
assert.ok(wasAdded('n'))
assert.deepEqual(recentlyAdded().map(item => item.siteTitle), ['enriched'])

// The search index lists a bookmark as it was before the change made just now.
noteChanged('c', { todoStatus: 'todo', remindAt: 'then' })
noteChanged('c', { todoStatus: 'done', remindAt: undefined })
assert.deepEqual(withChanges(site('c', { todoStatus: '', remindAt: 'then' })), site('c', { todoStatus: 'done', remindAt: undefined }))
assert.deepEqual(withChanges(site('d')), site('d'))
noteChanged('c', null)
assert.equal(withChanges(site('c', { todoStatus: '' })).todoStatus, '')
noteChanged('e', { todoStatus: 'done' })

// The live connection dropped: no copy, but what was deleted here still is.
forgetItems(['z'])
forgetViews()
assert.equal(recallView('u1 library []'), null)
assert.ok(isGone('z', 'library []'))

// Sign-out leaves nothing, nor the copy older versions kept in the browser.
storage.set('filteredSites', '[]')
saveView('u1 library []', [site('a')])
clearViewCache()
assert.equal(recallView('u1 library []'), null)
assert.equal(withChanges(site('e')).todoStatus, undefined)
assert.ok(!wasAdded('n') && !isGone('z', 'library []') && storage.size === 0)

console.log('useViewCache: ok')
