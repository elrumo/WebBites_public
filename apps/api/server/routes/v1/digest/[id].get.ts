import { defineHandler, getRouterParam } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { getDigestRow, serializeDigest } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Read one digest',
    description: 'The full digest, including `payload` (title, intro, sections of articles with blurbs). See digestCore.ts for the shape.',
    responses: { '200': { description: '`{ digest }`' }, '404': { description: 'Not found' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const row = await getDigestRow(userId, String(getRouterParam(event, 'id')));
  return { success: true, digest: serializeDigest(row, true) };
});
