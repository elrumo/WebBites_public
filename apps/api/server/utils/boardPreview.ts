/**
 * A shared board's link preview (og:image): its first pictures on the board's
 * colour, the way the page itself looks, over the WebBites icon and
 * "WebBites.io". The board's name and who shared it are the preview's title
 * and description; the server has no fonts to draw more text with.
 */
import sharp from 'sharp';
import { ICON_PNG_BASE64, WORDMARK } from './boardPreviewBrand';

export const PREVIEW = { width: 1200, height: 630, pad: 40, gap: 16, radius: 28, max: 3, icon: 52, brandGap: 24 };
/** Where the pictures stop: the brand row sits below, its icon on the bottom padding. */
export const TILES_BOTTOM = PREVIEW.height - PREVIEW.pad - PREVIEW.icon - PREVIEW.brandGap;

/** One picture, and whether it is a product shot to show whole on white. */
export interface PreviewPicture { data: Buffer; whole: boolean }

interface Tile { left: number; top: number; width: number; height: number }

/** 1: the whole frame. 2: side by side. 3: a big one, two stacked beside it. */
export function previewTiles(count: number): Tile[] {
  const { width: W, pad, gap } = PREVIEW;
  const w = W - 2 * pad, h = TILES_BOTTOM - pad;
  if (count <= 0) return [];
  if (count === 1) return [{ left: pad, top: pad, width: w, height: h }];
  if (count === 2) {
    const half = Math.floor((w - gap) / 2);
    return [{ left: pad, top: pad, width: half, height: h }, { left: W - pad - half, top: pad, width: half, height: h }];
  }
  const big = Math.round((w - gap) * 0.6), small = w - gap - big, short = Math.floor((h - gap) / 2);
  return [
    { left: pad, top: pad, width: big, height: h },
    { left: pad + big + gap, top: pad, width: small, height: short },
    { left: pad + big + gap, top: TILES_BOTTOM - short, width: small, height: short },
  ];
}

/** The icon, then "WebBites.io" in white, its capitals centred on the icon. */
function brand(left: number, top: number, icon: number, textSize: number, gap: number) {
  const scale = textSize / WORDMARK.unitsPerEm;
  const baseline = top + icon / 2 + (WORDMARK.capHeight * scale) / 2;
  return `<image x="${left}" y="${top}" width="${icon}" height="${icon}" href="data:image/png;base64,${ICON_PNG_BASE64}"/>
    <path fill="#ffffff" transform="translate(${left + icon + gap} ${baseline}) scale(${scale})" d="${WORDMARK.path}"/>`;
}

/** How wide `brand` draws, for centring it. */
const brandWidth = (icon: number, textSize: number, gap: number) => icon + gap + (WORDMARK.width * textSize) / WORDMARK.unitsPerEm;

const rounded = (width: number, height: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${PREVIEW.radius}" ry="${PREVIEW.radius}"/></svg>`);

/** A JPEG, ~1200×630, well under the 300 KB WhatsApp shows. */
export async function renderBoardPreview(pictures: PreviewPicture[], color: unknown): Promise<Buffer> {
  // Board colours are user content: only a plain hex reaches the SVG.
  const accent = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#4ade80';
  const { width, height, pad, icon } = PREVIEW;
  const shown = pictures.slice(0, PREVIEW.max);
  // Nothing to picture: the mark alone, large, in the middle.
  const mark = shown.length
    ? brand(pad, height - pad - icon, icon, 36, 14)
    : brand((width - brandWidth(120, 64, 28)) / 2, (height - 120) / 2, 120, 64, 28);
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </linearGradient></defs>
    <rect width="${width}" height="${height}" fill="#262626"/><rect width="${width}" height="${height}" fill="url(#g)"/>
    ${mark}
  </svg>`);

  const tiles = previewTiles(shown.length);
  const layers = await Promise.all(shown.map(async (picture, i) => {
    const { left, top, width: w, height: h } = tiles[i];
    const input = await sharp(picture.data)
      .rotate()
      .resize(w, h, { fit: picture.whole ? 'contain' : 'cover', background: '#ffffff' })
      .flatten({ background: '#ffffff' })
      .composite([{ input: rounded(w, h), blend: 'dest-in' }])
      .png()
      .toBuffer();
    return { input, left, top };
  }));

  return sharp(background).composite(layers).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}
