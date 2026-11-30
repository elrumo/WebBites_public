import { defineHandler, setResponseStatus } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { generateDigest, serializeDigest, getDigestRow } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Generate a digest now',
    description: 'Writes a digest from the articles that arrived since the last one, with the server AI, and stores it. Limited to one every ten minutes per user (429). Answers `{ digest: null, skipped: "no_articles" }` when nothing new has arrived. Emails it when email delivery is on.',
    responses: { '200': { description: '`{ digest, skipped, emailed }`' }, '429': { description: 'Cooldown' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const result = await generateDigest(userId, { trigger: 'manual' });
  if (result.skipped === 'cooldown') {
    setResponseStatus(event, 429);
    return { success: false, message: 'A digest was just made. Try again in a few minutes.', skipped: 'cooldown' };
  }
  const digest = result.digestId ? serializeDigest(await getDigestRow(userId, result.digestId), true) : null;
  return { success: true, digest, skipped: result.skipped ?? null, emailed: result.emailed };
});
