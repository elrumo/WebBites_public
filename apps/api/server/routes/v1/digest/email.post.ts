import { defineHandler, readBody, HTTPError } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { requireCap } from '#root/server/utils/usageCap';
import { emailDigest, ensureSettingsRow, getDigestRow, sendStatsEmail } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Email a digest or the stats to yourself now',
    description: 'Send `{ kind: "digest", id }` to mail one past digest to the account address, or `{ kind: "stats" }` to mail the bookmark stats summary now. Only ever goes to the signed-in user\'s own address.',
    requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['kind'], properties: { kind: { type: 'string', enum: ['digest', 'stats'] }, id: { type: 'string' } } } } } },
    responses: { '200': { description: '`{ sent }`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const body: any = (await readBody(event).catch(() => ({}))) || {};
  if (body.kind === 'stats' || body.kind === 'digest') {
    await requireCap('digestEmail', userId, 'You have asked for a lot of emails today. Try again tomorrow.');
  }
  if (body.kind === 'stats') return { success: true, sent: await sendStatsEmail(userId) };
  if (body.kind === 'digest' && typeof body.id === 'string') {
    const row = await getDigestRow(userId, body.id);
    const settings = await ensureSettingsRow(userId);
    return { success: true, sent: await emailDigest(userId, row, settings.get('feedToken')) };
  }
  throw new HTTPError({ statusCode: 400, statusMessage: 'Send kind "digest" with an id, or kind "stats"' });
});
