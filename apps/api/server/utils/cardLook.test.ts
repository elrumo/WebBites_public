/** Run with:  npm run test:cardLook */
import assert from 'node:assert/strict'
import { parseCardLook } from './cardLook'

assert.equal(parseCardLook(null), null, 'null goes back to the look used everywhere')
assert.deepEqual(
  parseCardLook({ imageInset: 6, cornerRadius: 24, showsTitle: false, ratio: 'square', textAlignment: 'center' }),
  { imageInset: 6, cornerRadius: 24, showsTitle: false, ratio: 'square', textAlignment: 'center' },
)
assert.deepEqual(
  parseCardLook({ imageInset: -4, spacing: 9e9, tint: NaN, showsLogo: 'no', ratio: 'url(evil)', extra: '<script>' }),
  { imageInset: 0, spacing: 200 },
  'unknown keys and wrong values never reach the board',
)
for (const wrong of ['photo', 3, true, [], undefined]) assert.throws(() => parseCardLook(wrong))
console.log('cardLook: all passed')
