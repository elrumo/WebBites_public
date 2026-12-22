/**
 * Run with:  npm run test:boardItems
 *
 * A board sends a note's text to the person who wrote it and to nobody else.
 */
import assert from 'node:assert/strict'
import Parse from 'parse/node.js'
import { serializeBoardItems } from './boardUtils'

const user = (id: string) => Parse.User.createWithoutData(id) as Parse.User
const viewer = user('viewer')
const entry = (author: Parse.User) => new Parse.Object('boardBookmarks', {
  owner: viewer,
  website: new Parse.Object('websites', { type: 'textNote', url: ' ', user: author, textNote: '<h1>Plan</h1>' }),
})

async function main() {
  const [mine, theirs] = await serializeBoardItems([entry(viewer), entry(user('someoneElse'))], viewer)
  assert.equal(mine.website?.textNote, '<h1>Plan</h1>', 'the viewer gets their own note')
  assert.equal(theirs.website?.type, 'textNote')
  assert.ok(!JSON.stringify(theirs).includes('Plan'), "another member's note text is not sent")
  console.log('boardItems: all passed')
}

main().catch((error) => { console.error(error); process.exit(1) })
