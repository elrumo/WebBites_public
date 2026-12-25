import { describe, expect, test } from 'bun:test'
import { hasContentChanged, mergeTags, mergeText, mergeTextNote, noteBlocks } from './noteMerge'

const p = (...lines) => lines.map((line) => `<p>${line}</p>`).join('')

describe('blocks', () => {
  test('paragraphs, voids, lists by item, nested markup and loose text', () => {
    const html = '<h1>T</h1><p>a <strong>b</strong></p><hr><ul data-type="taskList"><li data-checked="true"><p>x</p><ul><li>y</li></ul></li><li>z</li></ul>loose<img src="a>b.png">'
    expect(noteBlocks(html).map((block) => block.html)).toEqual([
      '<h1>T</h1>', '<p>a <strong>b</strong></p>', '<hr>',
      '<li data-checked="true"><p>x</p><ul><li>y</li></ul></li>', '<li>z</li>', 'loose', '<img src="a>b.png">',
    ])
  })
})

describe('two edits of one note', () => {
  test('different paragraphs: both apply, with their formatting and links', () => {
    const link = '<a href="https://webbites.io/app?bookmarkId=abc123XYZ0" data-note-id="abc123XYZ0" data-note-style="card">N</a>'
    expect(mergeTextNote(p('one', 'two', 'three'), p('one', `two ${link}`, 'three'), p('<em>ONE</em>', 'two', 'three', 'four')))
      .toEqual({ merged: p('<em>ONE</em>', `two ${link}`, 'three', 'four'), hadConflict: false })
  })

  test('the same paragraph: both versions stay, ours first', () => {
    expect(mergeTextNote(p('a', 'b'), p('a', 'mine'), p('a', 'theirs'))).toEqual({ merged: p('a', 'mine', 'theirs'), hadConflict: true })
  })

  test('items added to one list from both sides stay in one list', () => {
    const list = (...items) => `<ul>${items.map((item) => `<li><p>${item}</p></li>`).join('')}</ul>`
    expect(mergeTextNote(list('milk'), list('milk', 'eggs'), list('bread', 'milk'))).toEqual({ merged: list('bread', 'milk', 'eggs'), hadConflict: false })
  })

  test('ticking a task on one side and editing another on the other', () => {
    const task = (done, text) => `<li data-checked="${done}" data-type="taskItem"><p>${text}</p></li>`
    const tasks = (...items) => `<ul data-type="taskList">${items.join('')}</ul>`
    expect(mergeTextNote(tasks(task(false, 'a'), task(false, 'b')), tasks(task(true, 'a'), task(false, 'b')), tasks(task(false, 'a'), task(false, 'B'))).merged)
      .toBe(tasks(task(true, 'a'), task(false, 'B')))
  })

  test('deleting here what nobody touched there', () => {
    expect(mergeTextNote(p('a', 'b', 'c'), p('a', 'c'), p('a', 'b', 'c', 'd')).merged).toBe(p('a', 'c', 'd'))
  })

  test('only one side changed: that side, untouched', () => {
    const odd = '<p>a</p>\n  <div>odd</div>'
    expect(mergeTextNote(p('a'), odd, p('a')).merged).toBe(odd)
    expect(mergeTextNote(p('a'), p('a'), odd).merged).toBe(odd)
    expect(mergeTextNote('', '', p('new')).merged).toBe(p('new'))
  })

  test('another editor writing the same content is not a change', () => {
    expect(hasContentChanged('<p><a target="_blank" href="https://x.com" rel="noopener">x</a></p>', '<p><a href="https://x.com">x</a></p>')).toBe(false)
    expect(hasContentChanged('<p><a href="https://x.com">x</a></p>', '<p><a href="https://y.com">x</a></p>')).toBe(true)
  })

  test('a note too long to align is not merged', () => {
    const long = p(...Array.from({ length: 1300 }, (_, index) => `line ${index}`))
    expect(mergeTextNote(long, `${long}<p>mine</p>`, `<p>theirs</p>${long}`)).toEqual({ merged: null, hadConflict: true })
  })
})

test('plain text merges by line', () => {
  expect(mergeText('a\nb', 'a\nb\nc', 'A\nb')).toEqual({ merged: 'A\nb\nc', hadConflict: false })
  expect(mergeText('', 'mine', 'theirs')).toEqual({ merged: 'mine\ntheirs', hadConflict: false })
})

test('tags merge as additions and removals', () => {
  expect(mergeTags(['a', 'b'], ['b', 'c'], ['A', 'b', 'd'])).toEqual(['b', 'd', 'c'])
  expect(mergeTags(undefined, ['x'], undefined)).toEqual(['x'])
})
