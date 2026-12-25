import { describe, expect, test } from 'bun:test'
import { documentToNotes, notesToDocument } from './notesDocument'
import { linkTags, referencesInHtml } from './noteReferences'

const kept = (text) => documentToNotes(notesToDocument(text))

describe('the notes field', () => {
  test('text comes back as it was', () => {
    for (const text of [
      '', 'plain', 'two\nlines\n\nand a gap', 'issue #12 and a@b.c/#top', '[a link](https://example.com)',
      'see [A \\[draft\\]](https://webbites.io/app?bookmarkId=Ab12Cd34Ef) and [Board](https://webbites.io/app?board=Bo12Cd34Ef)',
      '#one #two/three, (#four)', '[#two words](https://webbites.io/app?tag=two%20words)',
    ]) expect(kept(text)).toBe(text)
  })

  test('references are nodes', () => {
    const [{ content }] = notesToDocument('#idea in [A](https://webbites.io/app?bookmarkId=Ab12Cd34Ef)').content
    expect(content).toEqual([
      { type: 'noteTag', attrs: { tag: 'idea' } },
      { type: 'text', text: ' in ' },
      { type: 'noteMention', attrs: { id: 'Ab12Cd34Ef', title: 'A' } },
    ])
  })

  test('a tag against a word stays that tag', () => {
    const document = { content: [{ content: [{ type: 'noteTag', attrs: { tag: 'idea' } }, { type: 'text', text: 's' }] }] }
    expect(notesToDocument(documentToNotes(document)).content[0].content[0]).toEqual({ type: 'noteTag', attrs: { tag: 'idea' } })
  })
})

describe('typed #tags in a note become links', () => {
  const tags = (html) => referencesInHtml(linkTags(html)).map(({ id }) => id)

  test('at the start of a word', () => {
    expect(tags('<p>#one and (#two)</p><p>#three-</p>')).toEqual(['one', 'two', 'three'])
    expect(linkTags('<p>#one</p>')).toBe('<p><a href="https://webbites.io/app?tag=one" data-tag="one">#one</a></p>')
  })

  test('not in links, code, numbers or the middle of a word', () => {
    const html = '<p><a href="https://x.y/#a">#a</a> <code>#b</code> #12 x#c d<b>#e</b> &#39;</p>'
    expect(linkTags(html)).toBe(html)
  })
})
