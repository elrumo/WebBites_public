/**
 * A board's own card look: how its bookmarks are drawn, in place of the look the reader has everywhere else.
 *
 * The apps wrote this shape first (`CardLook` in webbites-native), so the keys are theirs. A client reads a
 * missing key as its default, and draws what it can: the website has no picture fade, for one.
 */
const NUMBERS = [
  'imageInset', 'spacing', 'cornerRadius', 'tint', 'shadowIntensity', 'shadowBlur', 'shadowDistance',
  'shadowTintStrength', 'pictureScale', 'wordsGap', 'fadeLength', 'fadeBlur', 'fadeStrength', 'titleScale',
] as const;
const FLAGS = ['showsLogo', 'showsDomain', 'showsTitle', 'showsDate', 'showsTypeBadge'] as const;
const CHOICES = {
  ratio: ['adaptive', 'square', 'wide'],
  textPlacement: ['below', 'overPicture'],
  textAlignment: ['leading', 'center'],
} as const;

/** Far past any slider: it is what keeps a card on the screen, not what a look may be. */
const MAX_NUMBER = 200;

export type CardLook =
  Partial<Record<(typeof NUMBERS)[number], number>>
  & Partial<Record<(typeof FLAGS)[number], boolean>>
  & { [K in keyof typeof CHOICES]?: (typeof CHOICES)[K][number] };

/**
 * The look in a request, or null for "the same as everywhere". Other members of a shared board draw it too, so
 * only known keys with sane values are kept. Throws when it is not a look at all.
 */
export function parseCardLook(value: unknown): CardLook | null {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('cardLook must be an object or null');
  const given = value as Record<string, unknown>;
  const look: Record<string, unknown> = {};
  for (const key of NUMBERS) {
    const number = given[key];
    if (typeof number === 'number' && Number.isFinite(number)) look[key] = Math.min(Math.max(number, 0), MAX_NUMBER);
  }
  for (const key of FLAGS) if (typeof given[key] === 'boolean') look[key] = given[key];
  for (const [key, choices] of Object.entries(CHOICES)) {
    if ((choices as readonly unknown[]).includes(given[key])) look[key] = given[key];
  }
  return look as CardLook;
}
