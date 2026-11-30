import { expect, test } from 'bun:test'
import { aiInline, aiTextToBlocks, aiTextToContent, cleanPartialAiText } from './aiText'

test('plain text is one text node', () => {
  expect(aiInline('Hello there.')).toEqual([{ type: 'text', text: 'Hello there.' }])
})

test('bold, italic and code become marks', () => {
  expect(aiInline('a **b** *c* `d` e')).toEqual([
    { type: 'text', text: 'a ' },
    { type: 'text', text: 'b', marks: [{ type: 'bold' }] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'c', marks: [{ type: 'italic' }] },
    { type: 'text', text: ' ' },
    { type: 'text', text: 'd', marks: [{ type: 'code' }] },
    { type: 'text', text: ' e' },
  ])
})

test('a lone asterisk is just an asterisk', () => {
  expect(aiInline('5 * 3 = 15')).toEqual([{ type: 'text', text: '5 * 3 = 15' }])
})

test('HTML in an answer stays text', () => {
  const blocks = aiTextToBlocks('<script>alert(1)</script>')
  expect(blocks).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: '<script>alert(1)</script>' }] }])
})

test('paragraphs, one per line', () => {
  const blocks = aiTextToBlocks('First.\n\nSecond.\nThird.')
  expect(blocks.map((b) => b.content[0].text)).toEqual(['First.', 'Second.', 'Third.'])
})

test('bullets and numbered steps group into lists', () => {
  const blocks = aiTextToBlocks('- one\n- two\n\n1. a\n2) b')
  expect(blocks.map((b) => b.type)).toEqual(['bulletList', 'orderedList'])
  expect(blocks[0].content).toHaveLength(2)
  expect(blocks[1].content[1].content[0].content[0].text).toBe('b')
})

test('a bullet list followed straight by numbers is two lists', () => {
  const blocks = aiTextToBlocks('- one\n1. two')
  expect(blocks.map((b) => b.type)).toEqual(['bulletList', 'orderedList'])
})

test('headings cap at level 3', () => {
  const blocks = aiTextToBlocks('# Title\n#### Deep')
  expect(blocks.map((b) => b.attrs.level)).toEqual([1, 3])
})

test('quotes merge, code fences keep their text verbatim', () => {
  const blocks = aiTextToBlocks('> a\n> b\n```js\nconst x = **1**\n```')
  expect(blocks[0].type).toBe('blockquote')
  expect(blocks[0].content).toHaveLength(2)
  expect(blocks[1]).toEqual({ type: 'codeBlock', content: [{ type: 'text', text: 'const x = **1**' }] })
})

test('an unclosed fence still yields its code', () => {
  expect(aiTextToBlocks('```\nx')).toEqual([{ type: 'codeBlock', content: [{ type: 'text', text: 'x' }] }])
})

test('empty answer is one empty paragraph', () => {
  expect(aiTextToBlocks('')).toEqual([{ type: 'paragraph' }])
})

test('a one-paragraph answer inserts inline', () => {
  expect(aiTextToContent('Better **words**.')).toEqual([
    { type: 'text', text: 'Better ' },
    { type: 'text', text: 'words', marks: [{ type: 'bold' }] },
    { type: 'text', text: '.' },
  ])
})

test('a longer answer inserts blocks', () => {
  expect(aiTextToContent('One.\n\nTwo.')).toHaveLength(2)
  expect(aiTextToContent('- a')[0].type).toBe('bulletList')
})

test('to-dos become a task list, ticked or not', () => {
  const blocks = aiTextToBlocks('- [ ] Send the deck (Ana, Fri)\n- [x] Book the room\n- plain bullet')
  expect(blocks.map((b) => b.type)).toEqual(['taskList', 'bulletList'])
  expect(blocks[0].content.map((item) => item.attrs.checked)).toEqual([false, true])
  expect(blocks[0].content[0].content[0].content[0].text).toBe('Send the deck (Ana, Fri)')
})

test('a streaming answer hides reasoning, finished or not', () => {
  expect(cleanPartialAiText('<think>hmm</think>Hello')).toBe('Hello')
  expect(cleanPartialAiText('Hi <think>still thinking')).toBe('Hi ')
  expect(cleanPartialAiText('leaked</think>\nAnswer')).toBe('Answer')
  expect(cleanPartialAiText('Plain so far')).toBe('Plain so far')
})
