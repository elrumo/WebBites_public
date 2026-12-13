import { defineHandler, getRouterParam, getQuery, setResponseHeaders } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import type Parse from 'parse/node.js';
import sharp from 'sharp';
import { initParseForBoards, openSharedBoard, getBoardBookmarkEntries } from '#root/server/utils/boardUtils';
import { safeFetch } from '#root/server/utils/safeUrl';
import { PREVIEW, renderBoardPreview, type PreviewPicture } from '#root/server/utils/boardPreview';

defineRouteMeta({
  openAPI: {
    tags: ['Board Sharing'],
    summary: "A shared board's link preview (public)",
    description: 'A 1200×630 JPEG of the board\'s first pictures on its colour: what the shared page names as its og:image. Same access as the board itself.',
    security: [],
    parameters: [
      { name: 'publicSlug', in: 'path', required: true, schema: { type: 'string' } },
      { name: 'token', in: 'query', required: false, schema: { type: 'string' } },
    ],
    responses: { '200': { description: 'image/jpeg' }, '403': { description: 'Access denied' }, '404': { description: 'Board not found' } },
  },
});

const MAX_BYTES = 15 * 1024 * 1024;

/** Bookmark images are whatever the page linked: any host, so `safeFetch`. */
async function load(url: unknown): Promise<Buffer | null> {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const response = await safeFetch(url, { signal: AbortSignal.timeout(3000) });
    if (!response.ok || Number(response.headers.get('content-length') || 0) > MAX_BYTES) return null;
    const data = Buffer.from(await response.arrayBuffer());
    if (!data.length || data.length > MAX_BYTES) return null;
    // A logo in a format sharp can't read, or an HTML error page: try the next.
    await sharp(data).metadata();
    return data;
  } catch {
    return null;
  }
}

/** The picture its card shows: a product shot first, then the page's image, then our screenshot. */
async function pictureOf(website: Parse.Object | undefined): Promise<PreviewPicture | null> {
  if (!website) return null;
  const product = await load(website.get('productCard')?.image);
  if (product) return { data: product, whole: true };
  for (const url of [website.get('OGImageFile')?.url(), website.get('OGImage'), website.get('siteScreenshot')?.url()]) {
    const data = await load(url);
    if (data) return { data, whole: false };
  }
  return null;
}

export default defineHandler(async (event) => {
  initParseForBoards();
  const { board } = await openSharedBoard(event, getRouterParam(event, 'publicSlug'), String(getQuery(event).token || ''));
  // A few spares: some pictures fail to load or are not images at all.
  const entries = await getBoardBookmarkEntries(board.id, PREVIEW.max * 2, 0, ['siteScreenshot']);
  const pictures = (await Promise.all(entries.map((entry) => pictureOf(entry.get('website'))))).filter((p): p is PreviewPicture => !!p);

  setResponseHeaders(event, { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=600' });
  return await renderBoardPreview(pictures, board.get('color'));
});
