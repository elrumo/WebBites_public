import { defineHandler, getRouterParam, setResponseStatus, HTTPError } from 'nitro/h3';
import {
    initParseForRss,
    requireRssUserId,
    getItemOrThrow,
    getSubscriptionForItem,
    readableTextFor,
    usableSummary,
    isAiSummaryAllowed,
    usageErrorBody,
} from '#root/server/utils/rssUtils';
import { ensureSummary } from '#root/server/utils/rssService';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
    openAPI: {
        tags: ['RSS'],
        summary: 'Summarise an article',
        description:
            'Generates the same `{tldr, pointsThatBestDescribeThePage}` summary bookmarks get, from the extracted full text when the feed has extraction on and from the feed body otherwise. The result is cached on the shared article, so a second reader of the same piece pays nothing and gets the answer instantly. On-demand summaries need a paid plan: the plan is checked before anything else is read, so a free account gets the 403 even for an article that already has a summary.',
        parameters: [
            { name: 'itemId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
            200: {
                description: 'Summary returned, generated or cached',
                content: {
                    'application/json': {
                        schema: {
                            type: 'object',
                            properties: {
                                success: { type: 'boolean' },
                                aiSummary: { type: 'object', nullable: true },
                                fromCache: { type: 'boolean' },
                            },
                        },
                    },
                },
            },
            401: { description: 'Unauthorized' },
            403: { description: 'Free plan (`errorType: "UsageError"`, `quotaKind: "aiSummaries"`), or not subscribed to this article\'s feed' },
            404: { description: 'Article not found' },
            422: { description: 'The article has too little text to summarise' },
        },
    },
});

export default defineHandler(async (event) => {
    initParseForRss();
    const userId = await requireRssUserId(event);

    // Plan first: before any row is read and long before the model is called.
    if (!(await isAiSummaryAllowed(userId))) {
        setResponseStatus(event, 403);
        return usageErrorBody('AI summaries require an upgraded plan', 'aiSummaries');
    }

    const itemId = getRouterParam(event, 'itemId');
    if (!itemId) throw new HTTPError({ statusCode: 400, statusMessage: 'itemId is required' });

    const item = await getItemOrThrow(itemId);
    await getSubscriptionForItem(userId, item);

    const cached = usableSummary(item);
    if (cached) {
        return { success: true, aiSummary: cached, fromCache: true };
    }

    if (readableTextFor(item).length < 200) {
        throw new HTTPError({
            statusCode: 422,
            statusMessage: 'This article has too little text to summarise',
        });
    }

    const generated = await ensureSummary(item, userId);
    if (!generated) {
        throw new HTTPError({ statusCode: 502, statusMessage: 'Could not generate a summary for this article' });
    }

    return { success: true, aiSummary: item.get('aiSummary'), fromCache: false };
});
