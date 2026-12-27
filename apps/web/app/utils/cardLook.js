/**
 * A board's own card look (`board.cardLook`): null is the card as it is everywhere else.
 *
 * The apps wrote the shape (`CardLook` in webbites-native): an object with only what differs from the card
 * as it comes. These are the looks both offer, so one picked here is the one the apps show as picked.
 */
export const cardLookPresets = {
  classic: {},
  gallery: { imageInset: 10, cornerRadius: 20, tint: 0, shadowIntensity: 0.08, shadowBlur: 8, shadowDistance: 2 },
  poster: {
    textPlacement: 'overPicture', pictureScale: 1.25, shadowIntensity: 0.14, shadowBlur: 14, shadowDistance: 4,
    fadeLength: 96, fadeBlur: 14, showsTypeBadge: false,
  },
  photo: {
    imageInset: 6, cornerRadius: 24, tint: 0, shadowIntensity: 0.08, shadowBlur: 8, shadowDistance: 2,
    showsLogo: false, showsDomain: false, showsTitle: false, showsDate: false, showsTypeBadge: false,
  },
  album: { imageInset: 12, ratio: 'square', textAlignment: 'center', tint: 0, showsDate: false, showsTypeBadge: false },
  plain: { shadowIntensity: 0, shadowBlur: 0, shadowDistance: 0, tint: 0, cornerRadius: 12, fadeLength: 40, fadeBlur: 0 },
}

/** The preset a look is, `custom` for one of the reader's own making, or null for none. */
export function cardLookName(look) {
  if (!look) return null
  const keys = Object.keys(look)
  return Object.keys(cardLookPresets).find((name) => {
    const preset = cardLookPresets[name]
    return keys.length === Object.keys(preset).length && keys.every(key => look[key] === preset[key])
  }) ?? 'custom'
}

const px = number => `${number}px`

/**
 * `class` and `style` for the element around the cards; the rules they switch on are in BookmarkGroup.vue.
 *
 * ponytail: the plate's tint and the picture's blurred hand-over to the words have no counterpart in this
 * card, so `tint`, `shadowTintStrength` and `fade*` are left to the apps.
 */
export function cardLookAttrs(look) {
  if (!look) return {}
  const has = key => Number.isFinite(look[key])
  const shows = key => look[key] !== false
  const style = {}

  if (has('spacing')) style['--look-gap'] = style['--gutter-size'] = px(look.spacing)
  if (has('cornerRadius')) style['--look-corner'] = px(look.cornerRadius)
  const isFramed = look.imageInset > 0
  if (isFramed) {
    style['--look-inset'] = px(look.imageInset)
    // Concentric with the card's.
    style['--look-picture-corner'] = px(Math.max(2, (look.cornerRadius ?? 22) - look.imageInset))
  }
  const hasShadow = ['shadowIntensity', 'shadowBlur', 'shadowDistance'].some(has)
  if (hasShadow) {
    // A SwiftUI shadow's radius is half of what CSS calls its blur.
    style['--look-shadow'] = `0 ${px(look.shadowDistance ?? 3)} ${px((look.shadowBlur ?? 10) * 2)} rgb(0 0 0 / ${look.shadowIntensity ?? 0.1})`
  }
  // The whole tile's shape, not the picture's: a row here is one height.
  if (look.ratio === 'square') style['--look-aspect'] = '1'
  else if (look.ratio === 'wide') style['--look-aspect'] = '16 / 9'
  else if (look.pictureScale > 0) style['--look-aspect'] = String(Math.round(4 / 3 / look.pictureScale * 1000) / 1000)
  if (has('titleScale')) style['--look-title-scale'] = String(look.titleScale)
  if (has('wordsGap')) style['--look-words-gap'] = px(look.wordsGap)

  const hasWords = ['showsLogo', 'showsDomain', 'showsTitle', 'showsDate'].some(shows)
  return {
    style,
    class: ['card-look', {
      'look-shadow': hasShadow,
      'look-framed': isFramed,
      'look-over': hasWords && look.textPlacement === 'overPicture',
      'look-centered': look.textAlignment === 'center',
      'look-no-words': !hasWords,
      'look-no-title': hasWords && !shows('showsTitle'),
      'look-no-logo': !shows('showsLogo'),
      'look-no-domain': !shows('showsDomain'),
      'look-no-date': !shows('showsDate'),
      'look-no-badge': !shows('showsTypeBadge'),
    }],
  }
}
