import { defineHandler } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { ensureRow, settingsResponse } from '#root/server/utils/rssPublicFeed';

defineRouteMeta({
    openAPI: {
        tags: ['RSS'],
        summary: 'The public aggregated feed address',
        description:
            'Returns whether the user\'s single public RSS feed (every subscription in one feed, with AI summaries and extracted text) is switched on, and its address. The address holds an unguessable token; it is returned even while the feed is off so a client can show it the moment it is enabled.',
        responses: { 200: { description: '`{ settings: { enabled, feedUrl } }`' }, 401: { description: 'Unauthorized' } },
    },
});

export default defineHandler(async (event) => {
    const userId = await resolveActingUserId(event);
    return { success: true, settings: settingsResponse(await ensureRow(userId)) };
});
