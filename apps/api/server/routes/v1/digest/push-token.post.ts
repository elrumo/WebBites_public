import { defineHandler, readBody } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { parsePushTokenBody, pushConfigured, registerDevice } from '#root/server/utils/digestPush';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Register a device for push (digests and bookmark reminders)',
    description: 'The app sends its APNs device token after the user allows notifications. Upserts by token (a token that moves to another account is reassigned). A push is sent when a server-written digest is stored and notification delivery is on; it is a no-op until APNs is configured on the server. A bookmark reminder is pushed the same way; when `pushes` is false the app has to schedule its reminders itself (and mark them `remindVia: "device"`).',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['token', 'environment', 'platform'],
            properties: {
              token: { type: 'string', description: 'Hex device token' },
              environment: { type: 'string', enum: ['sandbox', 'production'] },
              platform: { type: 'string', enum: ['ios', 'macos'] },
            },
          },
        },
      },
    },
    responses: { '200': { description: '`{ success, pushes }`: `pushes` says whether this server can push at all' }, '400': { description: 'Malformed token, environment or platform' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const body = (await readBody(event).catch(() => ({}))) || {};
  await registerDevice(userId, parsePushTokenBody(body));
  return { success: true, pushes: pushConfigured() };
});
