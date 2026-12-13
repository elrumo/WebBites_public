/**
 * Run: npm run test:boardPreview
 *
 * A shared board's link preview: the tiles fit above the brand row without touching,
 * and any picture count, colour or broken input still gives a 1200×630 JPEG.
 */
import sharp from 'sharp';
import { PREVIEW, TILES_BOTTOM, previewTiles, renderBoardPreview } from './boardPreview';

let pass = 0;
let fail = 0;
function check(name: string, cond: boolean) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}`); }
}

const { width: W, height: H, pad, gap } = PREVIEW;
check('the brand row has room below the tiles', TILES_BOTTOM + PREVIEW.brandGap + PREVIEW.icon + pad === H);
for (const n of [1, 2, 3]) {
  const tiles = previewTiles(n);
  check(`${n}: ${n} tiles`, tiles.length === n);
  check(`${n}: inside the padding`, tiles.every((t) => t.left >= pad && t.top >= pad && t.left + t.width <= W - pad && t.top + t.height <= TILES_BOTTOM));
  check(`${n}: a gap between tiles`, tiles.every((a, i) => tiles.every((b, j) => i === j
    || a.left + a.width + gap <= b.left || b.left + b.width + gap <= a.left
    || a.top + a.height + gap <= b.top || b.top + b.height + gap <= a.top)));
}
check('0: no tiles', previewTiles(0).length === 0);

(async () => {
const photo = await sharp({ create: { width: 800, height: 500, channels: 3, background: '#3366cc' } }).png().toBuffer();
for (const [name, pictures, color] of [
  ['no pictures', [], '#f59e0b'],
  ['three, one a product', [{ data: photo, whole: true }, { data: photo, whole: false }, { data: photo, whole: false }], null],
  ['more than three', Array(5).fill({ data: photo, whole: false }), '#123456'],
  ['a colour that is not a hex', [{ data: photo, whole: false }], '"/><script>'],
] as const) {
  const jpeg = await renderBoardPreview([...pictures], color);
  const meta = await sharp(jpeg).metadata();
  check(`render: ${name}`, meta.format === 'jpeg' && meta.width === W && meta.height === H && jpeg.length < 300_000);
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
})();
