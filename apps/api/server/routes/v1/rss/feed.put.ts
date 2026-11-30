import { defineHandler, readBody } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { settingsResponse, updateSettings } from '#root/server/utils/rssPublicFeed';

defineRouteMeta({
    openAPI: {
        tags: ['RSS'],
        summary: 'Switch the public aggregated feed on or off, or replace its address',
        description:
            'Send `enabled` to switch the feed on or off. Send `rotate: true` to replace the token: the old address stops working immediately, which is how a leaked address is revoked.',
        requestBody: {
            content: {
                'application/json': {
                    schema: {
                        type: 'object',
                        properties: { enabled: { type: 'boolean' }, rotate: { type: 'boolean' } },
                    },
                },
            },
        },
        responses: { 200: { description: '`{ settings: { enabled, feedUrl } }`' }, 401: { description: 'Unauthorized' } },
    },
});

export default defineHandler(async (event) => {
    const userId = await resolveActingUserId(event);
    const body = (await readBody(event).catch(() => ({}))) || {};
    const row = await updateSettings(userId, {
        enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
        rotate: body.rotate === true,
    });
    return { success: true, settings: settingsResponse(row) };
});
