// node app/utils/boardEmoji.test.js
import assert from 'node:assert/strict'
import { suggestBoardEmoji } from './boardEmoji.js'

const cases = {
  'Regalos Mami': '🎁', // a gift before a person
  'Mami': '👩',
  'Cumpleaños de Ana': '🎂',
  'Recipes': '🍳',
  'Travelling 2027': '✈️',
  'Workout plans': '🏋️', // not work
  'Work': '💼',
  'AI models': '🤖',
  'Art': '🎨',
  'Articles to read': '📰', // "art" is not a prefix match
  'Bookmarks': '',
  'Random stuff': '',
  '': '',
  '旅行': '✈️',
  'プレゼント候補': '🎁',
  '선물 목록': '🎁',
  '日本のレシピ': '🍳',
  'Idées déco': '💡',
  'Geschenke für Oma': '🎁',
  'Família': '👨‍👩‍👧'
}
for (const [name, emoji] of Object.entries(cases)) assert.equal(suggestBoardEmoji(name), emoji, name)
console.log('boardEmoji ok')
