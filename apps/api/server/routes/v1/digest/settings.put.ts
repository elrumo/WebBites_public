import { defineHandler, readBody } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { sanitizeSettingsPatch, DIGEST_FREQUENCIES, DIGEST_AI_SOURCES, DIGEST_STYLES, STATS_EMAIL_FREQUENCIES } from '#root/server/utils/digestCore';
import { settingsResponse, updateSettings } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Update digest settings',
    description: 'Send any subset of the settings; invalid fields are ignored rather than rejected. Changing the schedule recomputes `nextRunAt`. Switching `frequency` without a `time` takes that cadence\'s usual time.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              enabled: { type: 'boolean' },
              frequency: { type: 'string', enum: [...DIGEST_FREQUENCIES] },
              time: { type: 'string', example: '07:30' },
              weekday: { type: 'integer', minimum: 0, maximum: 6, description: '0 = Sunday. Weekly only.' },
              timezone: { type: 'string', example: 'Europe/Madrid' },
              delivery: { type: 'object', properties: { notification: { type: 'boolean' }, email: { type: 'boolean' } } },
              aiSource: { type: 'string', enum: [...DIGEST_AI_SOURCES] },
              style: { type: 'string', enum: [...DIGEST_STYLES] },
              statsEmail: { type: 'string', enum: [...STATS_EMAIL_FREQUENCIES] },
            },
          },
        },
      },
    },
    responses: { '200': { description: '`{ settings }`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const body = (await readBody(event).catch(() => ({}))) || {};
  const row = await updateSettings(userId, sanitizeSettingsPatch(body));
  return { success: true, settings: await settingsResponse(userId, row) };
});
