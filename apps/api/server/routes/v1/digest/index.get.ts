import { defineHandler, getQuery } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { listDigests } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'List past digests',
    description: 'Newest first, without the article payload (use `GET /v1/digest/{id}` for that). Page with `before` set to the previous `nextBefore`.',
    parameters: [
      { name: 'limit', in: 'query', schema: { type: 'integer', default: 30, maximum: 100 } },
      { name: 'before', in: 'query', schema: { type: 'string', format: 'date-time' } },
    ],
    responses: { '200': { description: '`{ digests, nextBefore }`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const query = getQuery(event);
  const result = await listDigests(userId, {
    limit: Number(query.limit) || undefined,
    before: typeof query.before === 'string' ? query.before : null,
  });
  return { success: true, ...result };
});
