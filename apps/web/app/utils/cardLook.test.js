import { expect, test } from 'bun:test'
import { cardLookAttrs, cardLookName, cardLookPresets } from './cardLook'

const on = look => Object.entries(cardLookAttrs(look).class[1]).filter(([, isOn]) => isOn).map(([name]) => name)

test('a board without a look leaves the card alone', () => {
  expect(cardLookAttrs(null)).toEqual({})
  expect(cardLookName(null)).toBe(null)
  expect(cardLookAttrs({}).style).toEqual({})
  expect(on({})).toEqual([])
})

test('a preset is known by what it changes, whatever order the keys came back in', () => {
  for (const [name, look] of Object.entries(cardLookPresets)) {
    expect(cardLookName(Object.fromEntries(Object.entries(look).reverse()))).toBe(name)
  }
  expect(cardLookName({ ...cardLookPresets.photo, showsTitle: true })).toBe('custom')
  expect(cardLookName({ showsTitle: false })).toBe('custom')
})

test('Photo is the picture in a thin frame, and no words', () => {
  expect(on(cardLookPresets.photo)).toEqual([
    'look-shadow', 'look-framed', 'look-no-words', 'look-no-logo', 'look-no-domain', 'look-no-date', 'look-no-badge',
  ])
  expect(cardLookAttrs(cardLookPresets.photo).style).toMatchObject({
    '--look-inset': '6px', '--look-corner': '24px', '--look-picture-corner': '18px',
    '--look-shadow': '0 2px 16px rgb(0 0 0 / 0.08)',
  })
})

test('one thing hidden hides only that', () => {
  expect(on({ showsTitle: false })).toEqual(['look-no-title'])
  expect(on({ textPlacement: 'overPicture' })).toEqual(['look-over'])
  expect(cardLookAttrs({ pictureScale: 1.25 }).style['--look-aspect']).toBe('1.067')
})
