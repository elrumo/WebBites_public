import { defineHandler, readBody } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { acceptDeviceDigest, getDigestRow, serializeDigest } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Store a digest written on the device',
    description: 'For users whose AI source is `device`: the app writes the digest with Apple Intelligence and uploads the payload here so it joins the past digests and the Atom feed. The payload is validated and cleaned (links must be http(s), strings are clipped, counts are recomputed). Mailed when email delivery is on.',
    requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['payload'], properties: { payload: { type: 'object' } } } } } },
    responses: { '200': { description: '`{ digest, emailed }`' }, '400': { description: 'No readable articles' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const body = (await readBody(event).catch(() => ({}))) || {};
  const { digestId, emailed } = await acceptDeviceDigest(userId, body.payload);
  return { success: true, digest: serializeDigest(await getDigestRow(userId, digestId), false), emailed };
});
