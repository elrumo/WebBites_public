import { defineHandler } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { ensureSettingsRow, settingsResponse } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Get digest settings',
    description: 'Schedule (`morning`, `daily` or `weekly`, local `time`, `weekday`, `timezone`), delivery (`notification`, `email`; every digest is kept in the app), where the AI runs (`server` or `device`), the default `style`, the weekly/monthly bookmark stats email, and the private Atom `feedUrl`, and `serverAiAllowed` (false on the free plan: `aiSource: "server"` then writes the no-AI fallback digest). The row is created with defaults on first read; the stats email is on (weekly) by default.',
    responses: { '200': { description: '`{ settings }`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const row = await ensureSettingsRow(userId);
  return { success: true, settings: await settingsResponse(userId, row) };
});
