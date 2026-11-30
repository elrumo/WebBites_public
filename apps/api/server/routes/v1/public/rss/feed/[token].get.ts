import { defineHandler, getRouterParam, HTTPError, setResponseHeaders } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { findEnabledByToken, renderPublicFeed } from '#root/server/utils/rssPublicFeed';
import { isWellFormedFeedToken, tokenFromParam } from '#root/server/utils/rssPublicFeedCore';

defineRouteMeta({
    openAPI: {
        tags: ['RSS'],
        summary: 'A user\'s subscriptions as one RSS feed',
        description:
            'Public in the sense that it needs no sign-in: the 192-bit random token in the path is the credential, which is how feed readers authenticate. Newest 100 articles across every subscription, each with its AI summary (when one exists) and the extracted full text, falling back to the feed\'s own body. A trailing `.xml` is accepted. 404 for an unknown token or a feed that is switched off.',
        responses: { 200: { description: 'RSS 2.0 XML' }, 404: { description: 'Unknown token' } },
    },
});

export default defineHandler(async (event) => {
    const token = tokenFromParam(String(getRouterParam(event, 'token') || ''));
    // Same answer for malformed, unknown and switched-off: no oracle.
    if (!isWellFormedFeedToken(token)) throw new HTTPError({ statusCode: 404, statusMessage: 'Not found' });
    const settings = await findEnabledByToken(token);
    if (!settings) throw new HTTPError({ statusCode: 404, statusMessage: 'Not found' });

    const xml = await renderPublicFeed(settings.get('user').id as string, token);
    setResponseHeaders(event, {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'private, max-age=300',
    });
    return xml;
});
