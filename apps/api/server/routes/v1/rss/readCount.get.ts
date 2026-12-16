import { defineHandler, getQuery, HTTPError } from 'nitro/h3';
import Parse from 'parse/node.js';
import {
    initParseForRss,
    requireRssUserId,
    userPointer,
    RSS_READ_MARKS,
} from '#root/server/utils/rssUtils';
import { defineRouteMeta } from 'nitro'

defineRouteMeta({
    openAPI: {
        tags: ['RSS'],
        summary: 'Count articles read',
        description:
            'How many feed articles the user has read, one at a time: each opened or marked read leaves a read mark. "Mark all read" moves a cutoff instead of leaving marks, so it does not count as reading. With `since`, only the ones read at or after that time.',
        parameters: [
            {
                name: 'since',
                in: 'query',
                required: false,
                description: 'ISO 8601 time; only articles read at or after it.',
                schema: { type: 'string', format: 'date-time' },
            },
        ],
        responses: {
            200: {
                description: 'Count',
                content: {
                    'application/json': {
                        schema: {
                            type: 'object',
                            properties: {
                                success: { type: 'boolean' },
                                read: { type: 'number' },
                            },
                        },
                    },
                },
            },
            400: { description: '`since` is not a date' },
            401: { description: 'Unauthorized' },
        },
    },
});

export default defineHandler(async (event) => {
    initParseForRss();
    const userId = await requireRssUserId(event);

    const query = new Parse.Query(RSS_READ_MARKS);
    query.equalTo('user', userPointer(userId));

    const since = getQuery(event).since as string | undefined;
    if (since) {
        const date = new Date(since);
        if (Number.isNaN(date.getTime())) {
            throw new HTTPError({ statusCode: 400, statusMessage: '`since` must be an ISO 8601 date' });
        }
        query.greaterThanOrEqualTo('readAt', date);
    }

    return { success: true, read: await query.count({ useMasterKey: true }) };
});
