// node --test app/composables/useWishlistGifts.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reactive } from 'vue'
import { useWishlistGifts } from './useWishlistGifts.js'

const item = (id, gifted) => ({ website: { id }, ...(gifted === undefined ? {} : { gifted }) })
const setup = (overrides = {}) => {
  const props = reactive({
    board: { wishlist: true }, giftsHidden: false, isOwner: false,
    items: [item('available', false), item('taken', true)], ...overrides
  })
  return { props, ...useWishlistGifts(props) }
}
const ids = state => state.visibleItems.value.map(item => item.website.id)

test('another visitor sees claimed gifts only while the toggle is enabled', () => {
  const state = setup()
  assert.deepEqual(ids(state), ['available'])
  assert.equal(state.stateOf(state.props.items[1]), 'gifted')
  state.showGifted.value = true
  assert.deepEqual(ids(state), ['available', 'taken'])
  state.showGifted.value = false
  assert.deepEqual(ids(state), ['available'])
})

test('own claims stay accessible for undo, including after reload', () => {
  const state = setup()
  state.mine.taken = 'saved-undo-token'
  assert.deepEqual(ids(state), ['available', 'taken'])
  assert.equal(state.stateOf(state.props.items[1]), 'mine')
  state.mine.available = 'new-undo-token'
  state.changed.available = true
  assert.deepEqual(ids(state), ['available', 'taken'])
  delete state.mine.available
  state.changed.available = false
  assert.equal(state.stateOf(state.props.items[0]), 'open')
})

test('a claim conflict hides the item immediately; undo makes it available again', () => {
  const state = setup()
  state.changed.available = true // POST returned 409
  assert.deepEqual(ids(state), [])
  state.showGifted.value = true
  assert.equal(state.stateOf(state.props.items[0]), 'gifted')
  state.showGifted.value = false
  state.changed.available = false
  assert.deepEqual(ids(state), ['available'])
})

test('live refreshes and additional pages use the same filter', () => {
  const state = setup()
  state.props.items = [item('available', true), item('taken', false)]
  assert.deepEqual(ids(state), ['taken'])
  state.props.items.push(item('next-open', false), item('next-taken', true))
  assert.deepEqual(ids(state), ['taken', 'next-open'])
})

test('owner surprises and ordinary shared boards never expose claim state', () => {
  for (const overrides of [
    { isOwner: true, giftsHidden: true },
    { board: { wishlist: false } }
  ]) {
    const state = setup(overrides)
    state.mine.taken = 'old-signed-out-token'
    state.changed.available = true
    assert.deepEqual(ids(state), ['available', 'taken'])
    assert.equal(state.stateOf(state.props.items[1]), 'open')
  }
  const owner = setup({ isOwner: true, giftsHidden: true, items: [item('secret')] })
  assert.deepEqual(ids(owner), ['secret'])
})

test('after reveal, the owner can toggle gifts without using remembered claims', () => {
  const state = setup({ isOwner: true })
  state.mine.taken = 'old-signed-out-token'
  assert.deepEqual(ids(state), ['available'])
  state.showGifted.value = true
  assert.equal(state.stateOf(state.props.items[1]), 'gifted')
  assert.deepEqual(ids(state), ['available', 'taken'])
})
