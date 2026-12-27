/**
 * Run with:  npm run test:boardItems
 *
 * A board sends a note's text, and a bookmark's to-do state, to the person whose it is and to nobody else.
 */
import assert from 'node:assert/strict'
import Parse from 'parse/node.js'
import { contentsOf, serializeBoardItems } from './boardUtils'

const user = (id: string) => Parse.User.createWithoutData(id) as Parse.User
const viewer = user('viewer')
const entry = (author: Parse.User) => new Parse.Object('boardBookmarks', {
  owner: viewer,
  website: new Parse.Object('websites', { type: 'textNote', url: ' ', user: author, textNote: '<h1>Plan</h1>', todoStatus: 'todo', remindAt: new Date('2026-12-31T09:00:00Z'), remindVia: 'email' }),
})

async function main() {
  const [mine, theirs] = await serializeBoardItems([entry(viewer), entry(user('someoneElse'))], viewer)
  assert.equal(mine.website?.textNote, '<h1>Plan</h1>', 'the viewer gets their own note')
  assert.equal(theirs.website?.type, 'textNote')
  assert.ok(!JSON.stringify(theirs).includes('Plan'), "another member's note text is not sent")
  assert.deepEqual(
    [mine.website?.opened, mine.website?.todoStatus, mine.website?.remindAt, mine.website?.remindVia],
    [false, 'todo', '2026-12-31T09:00:00.000Z', 'email'],
  )
  assert.ok(!/todo|remind|opened/.test(JSON.stringify(theirs)), "another member's to-dos are not sent")

  // The filters over a board: what is on it, and only the viewer's own to-dos.
  const holding = (fields: Record<string, unknown>) => new Parse.Object('boardBookmarks', { website: new Parse.Object('websites', fields) })
  assert.deepEqual(
    contentsOf([
      holding({ type: 'website', subType: ['social', 'instagram'] }),
      holding({ type: 'website', subType: ['social'] }),
      holding({ type: 'image', user: viewer, todoStatus: 'done' }),
      holding({ type: 'pdf', isDeleted: true }),
      holding({ type: 'audio', hiddenFrom: 'everywhere' }),
      new Parse.Object('boardBookmarks', {}),
    ], 'viewer'),
    { types: ['website', 'image'], subTypes: ['social', 'instagram'], hasTodos: true },
  )
  assert.equal(contentsOf([entry(user('someoneElse'))], 'viewer').hasTodos, false)
  console.log('boardItems: all passed')
}

main().catch((error) => { console.error(error); process.exit(1) })
