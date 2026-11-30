import { defineHandler, getRouterParam } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { getDigestRow } from '#root/server/utils/digest';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Delete a digest',
    description: 'Removes it from the list and from the Atom feed.',
    responses: { '200': { description: '`{ success }`' }, '404': { description: 'Not found' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const row = await getDigestRow(userId, String(getRouterParam(event, 'id')));
  await row.destroy({ useMasterKey: true });
  return { success: true };
});
