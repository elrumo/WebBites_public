import { describe, expect, test } from 'bun:test'
import {
  backlinksTo, boardLinkHref, isBareTag, referenceFromHref, referenceToText, referencesInHtml, referencesInText,
  referencesOf, splitTextReferences, tagLinkHref, tagsAfterEdit,
} from './noteReferences'

const note = (id, title = 'A note') => `<a href="https://webbites.io/app?bookmarkId=${id}" data-note-id="${id}">${title}</a>`
const tag = (name) => `<a href="${tagLinkHref(name)}" data-tag="${name}">#${name}</a>`

describe('hrefs', () => {
  test('a bookmark, a board and a tag', () => {
    expect(referenceFromHref('https://webbites.io/app?bookmarkId=abc123XYZ0')).toEqual({ kind: 'note', id: 'abc123XYZ0' })
    expect(referenceFromHref(boardLinkHref('board12345'))).toEqual({ kind: 'board', id: 'board12345' })
    expect(referenceFromHref(tagLinkHref('two words & más/ideas'))).toEqual({ kind: 'tag', id: 'two words & más/ideas' })
  })

  test('a self-hosted origin counts only on that copy', () => {
    const href = 'https://bites.example.org/app?board=board12345'
    expect(referenceFromHref(href)).toBeNull()
    expect(referenceFromHref(href, 'https://bites.example.org')).toEqual({ kind: 'board', id: 'board12345' })
  })

  test('other links are just links', () => {
    for (const href of ['https://example.com/app?bookmarkId=abc123XYZ0', 'https://webbites.io/blog?tag=news', 'https://webbites.io/app',
      'https://webbites.io/app?board=<script>', 'https://webbites.io/app?tag=', 'nonsense', null]) {
      expect(referenceFromHref(href)).toBeNull()
    }
  })
})

describe('text notes', () => {
  test('references come out in order, once each', () => {
    const html = `<p>See ${note('abc123XYZ0', 'Ideas &amp; <strong>plans</strong>')} and ${tag('design')}.</p>`
      + `<p><a href="${boardLinkHref('board12345')}">Kitchen</a> ${tag('Design')} <a href="https://example.com">x</a></p>`
    expect(referencesInHtml(html)).toEqual([
      { kind: 'note', id: 'abc123XYZ0', label: 'Ideas & plans' },
      { kind: 'tag', id: 'design', label: 'design' },
      { kind: 'board', id: 'board12345', label: 'Kitchen' },
    ])
  })

  test('an escaped query string and single quotes still parse', () => {
    expect(referencesInHtml(`<a class="x" href='https://webbites.io/app?feed=all&amp;tag=a%26b'>#a&amp;b</a>`))
      .toEqual([{ kind: 'tag', id: 'a&b', label: 'a&b' }])
  })

  test('a plain # in a note is not a tag', () => {
    expect(referencesInHtml('<p>#fff and #design</p>')).toEqual([])
  })
})

describe('the notes field', () => {
  const ids = (text) => referencesInText(text).map(({ kind, id }) => `${kind}:${id}`)

  test('bare tags', () => {
    expect(ids('#design, (#ux/research) and\n#日本語 #under_score- #2024plan')).toEqual(['tag:design', 'tag:ux/research', 'tag:日本語', 'tag:under_score', 'tag:2024plan'])
    expect(ids('issue #12, a#b, example.com/#top, ##x')).toEqual([])
  })

  test('Markdown links, with tags that have spaces', () => {
    const text = `Read [Plans \\[v2\\]](https://webbites.io/app?bookmarkId=abc123XYZ0) for ${referenceToText({ kind: 'tag', id: 'two words' })}, not [this](https://example.com)`
    expect(referencesInText(text)).toEqual([
      { kind: 'note', id: 'abc123XYZ0', label: 'Plans [v2]' },
      { kind: 'tag', id: 'two words', label: 'two words' },
    ])
  })

  test('writing then reading gives the same reference back', () => {
    for (const reference of [
      { kind: 'tag', id: 'design', label: 'design' },
      { kind: 'tag', id: '2024', label: '2024' },
      { kind: 'tag', id: 'a (b) [c]', label: 'a (b) [c]' },
      { kind: 'board', id: 'board12345', label: 'Kitchen (2)' },
      { kind: 'note', id: 'abc123XYZ0', label: 'Back\\slash ]' },
    ]) expect(referencesInText(referenceToText(reference))).toEqual([reference])
  })

  test('splitting loses no text', () => {
    const text = 'a #b [c](https://webbites.io/app?tag=d) e [f](https://x.com)'
    expect(splitTextReferences(text).map((part) => part.text)).toEqual(['a ', '#b', ' ', 'c', ' e [f](https://x.com)'])
  })

  test('which tags need no link', () => {
    expect(['design', 'ux/a-b', 'é1'].every(isBareTag)).toBe(true)
    expect(['two words', '12', 'a-', '-a', ''].some(isBareTag)).toBe(false)
  })
})

describe('a bookmark', () => {
  test('its note, its notes field and its tags, without itself', () => {
    const bookmark = { objectId: 'self123456', textNote: note('self123456') + tag('one'), siteNotes: '#two', tags: ['One', { label: 'three' }] }
    expect(referencesOf(bookmark).map(({ id }) => id)).toEqual(['one', 'two', 'three'])
  })

  test('an edited note is read again', () => {
    const bookmark = { objectId: 'self123456', textNote: tag('one') }
    referencesOf(bookmark)
    bookmark.textNote = tag('two')
    expect(referencesOf(bookmark).map(({ id }) => id)).toEqual(['two'])
  })

  test('backlinks, not from the trash', () => {
    const rows = [
      { objectId: 'aaaaaaaaaa', textNote: note('target1234') },
      { objectId: 'bbbbbbbbbb', textNote: note('target1234'), isDeleted: true },
      { objectId: 'cccccccccc', siteNotes: 'nothing' },
    ]
    expect(backlinksTo({ kind: 'note', id: 'target1234' }, rows).map((row) => row.objectId)).toEqual(['aaaaaaaaaa'])
  })
})

describe('tags follow the content', () => {
  test('typed in, taken out', () => {
    expect(tagsAfterEdit(['kept'], '', `<p>${tag('new')}</p>`)).toEqual(['kept', 'new'])
    expect(tagsAfterEdit(['kept', 'Old'], `<p>${tag('old')}</p>`, '<p></p>')).toEqual(['kept'])
  })

  test('nothing to do returns the same list', () => {
    const tags = ['Design', 'x']
    expect(tagsAfterEdit(tags, '', tag('design'))).toBe(tags)
    expect(tagsAfterEdit(tags, tag('design'), `<p>${tag('design')} more</p>`)).toBe(tags)
  })

  test('a tag still written elsewhere on the bookmark stays', () => {
    expect(tagsAfterEdit(['old'], '#old', '', { isHtml: false, elsewhere: ['OLD'] })).toEqual(['old'])
  })
})
