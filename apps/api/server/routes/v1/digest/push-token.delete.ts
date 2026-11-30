import { defineHandler, readBody } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { parseTokenOnly, removeDevice } from '#root/server/utils/digestPush';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Unregister a device from digest push',
    description: 'Send the same hex `token` that was registered. Safe to call for a token that is not registered.',
    requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } } } },
    responses: { '200': { description: '`{ success, removed }`' }, '400': { description: 'Malformed token' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const body = (await readBody(event).catch(() => ({}))) || {};
  return { success: true, removed: await removeDevice(userId, parseTokenOnly(body)) };
});
