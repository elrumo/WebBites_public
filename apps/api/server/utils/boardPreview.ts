/**
 * A shared board's link preview (og:image): its first pictures on the board's
 * colour, the way the page itself looks. No text: the preview's title and
 * description already say the board's name and who shared it, and the server
 * has no fonts to draw them with.
 */
import sharp from 'sharp';

export const PREVIEW = { width: 1200, height: 630, pad: 40, gap: 16, radius: 28, max: 3 };

/** One picture, and whether it is a product shot to show whole on white. */
export interface PreviewPicture { data: Buffer; whole: boolean }

interface Tile { left: number; top: number; width: number; height: number }

/** 1: the whole frame. 2: side by side. 3: a big one, two stacked beside it. */
export function previewTiles(count: number): Tile[] {
  const { width: W, height: H, pad, gap } = PREVIEW;
  const w = W - 2 * pad, h = H - 2 * pad;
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
    { left: pad + big + gap, top: H - pad - short, width: small, height: short },
  ];
}

const rounded = (width: number, height: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${PREVIEW.radius}" ry="${PREVIEW.radius}"/></svg>`);

/** A JPEG, ~1200×630, well under the 300 KB WhatsApp shows. */
export async function renderBoardPreview(pictures: PreviewPicture[], color: unknown): Promise<Buffer> {
  // Board colours are user content: only a plain hex reaches the SVG.
  const accent = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#4ade80';
  const { width, height } = PREVIEW;
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${accent}" stop-opacity="0.45"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/>
    </linearGradient></defs>
    <rect width="${width}" height="${height}" fill="#262626"/><rect width="${width}" height="${height}" fill="url(#g)"/>
  </svg>`);

  const shown = pictures.slice(0, PREVIEW.max);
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
