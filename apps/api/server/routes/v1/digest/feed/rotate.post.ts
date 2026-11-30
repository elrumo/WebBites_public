import { defineHandler } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { rotateFeedToken, settingsResponse } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Replace the private feed address',
    description: 'Issues a new token, so the old Atom `feedUrl` (and unsubscribe links in past emails) stop working. Use it if the address was shared by accident.',
    responses: { '200': { description: '`{ settings }` with the new `feedUrl`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  return { success: true, settings: await settingsResponse(userId, await rotateFeedToken(userId)) };
});
