import { expect, test } from 'bun:test'
import {
  bookmarkExcerpt,
  bookmarkIcon,
  bookmarkSubtitle,
  bookmarkTitle,
  isNoteLinkStyle,
  noteIdFromHref,
  noteLinkHref,
} from './noteLinks'

test('a note link is a real WebBites URL that round-trips its id', () => {
  const href = noteLinkHref('Ab12Cd34Ef')
  expect(href).toBe('https://webbites.io/app?bookmarkId=Ab12Cd34Ef')
  expect(noteIdFromHref(href)).toBe('Ab12Cd34Ef')
})

test('the id is read from WebBites links on any path, and from this origin', () => {
  expect(noteIdFromHref('https://www.webbites.io/?bookmarkId=Ab12Cd34Ef&x=1')).toBe('Ab12Cd34Ef')
  expect(noteIdFromHref('http://localhost:3004/app?bookmarkId=Ab12Cd34Ef', 'http://localhost:3004')).toBe('Ab12Cd34Ef')
  expect(noteIdFromHref('/app?bookmarkId=Ab12Cd34Ef', 'http://localhost:3004')).toBe('Ab12Cd34Ef')
})

test('other sites, missing ids and odd ids are not note links', () => {
  expect(noteIdFromHref('https://evil.example/app?bookmarkId=Ab12Cd34Ef')).toBeNull()
  expect(noteIdFromHref('https://webbites.io/app')).toBeNull()
  expect(noteIdFromHref('https://webbites.io/app?bookmarkId=../../x')).toBeNull()
  expect(noteIdFromHref('javascript:alert(1)')).toBeNull()
  expect(noteIdFromHref(null)).toBeNull()
})

test('styles', () => {
  expect(['link', 'mention', 'card', 'preview'].every(isNoteLinkStyle)).toBe(true)
  expect(isNoteLinkStyle('banner')).toBe(false)
})

test('a note is titled by its first line; a site by its title or host', () => {
  expect(bookmarkTitle({ textNote: '<h1>Trip plan</h1><p>Day one</p>' })).toBe('Trip plan')
  expect(bookmarkTitle({ siteTitle: 'Hello', textNote: '<p>x</p>' })).toBe('Hello')
  expect(bookmarkTitle({ url: 'https://www.example.com/a' })).toBe('example.com')
  expect(bookmarkTitle({ textNote: '<p>&amp; more</p>' })).toBe('& more')
  expect(bookmarkTitle(null)).toBe('')
})

test('excerpt skips the line used as the title, and is clipped', () => {
  expect(bookmarkExcerpt({ textNote: '<h1>Trip plan</h1><p>Day one</p><p>Day two</p>' })).toBe('Day one Day two')
  expect(bookmarkExcerpt({ siteDescription: 'x'.repeat(300) }, 20)).toHaveLength(20)
})

test('icons and subtitles by kind', () => {
  expect(bookmarkIcon('textNote')).toBe('i-lucide-file-text')
  expect(bookmarkIcon('anything')).toBe('i-lucide-globe')
  expect(bookmarkSubtitle({ type: 'website', url: 'https://www.github.com/x' })).toBe('github.com')
  expect(bookmarkSubtitle({ type: 'textNote' })).toBe('')
})
