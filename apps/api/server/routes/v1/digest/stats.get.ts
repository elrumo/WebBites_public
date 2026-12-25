import { defineHandler, getQuery } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { resolveActingUserId } from '#root/server/utils/requireUser';
import { statsForUser } from '#root/server/utils/digest';
import { isValidTimezone } from '#root/server/utils/digestCore';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Bookmark stats',
    description: 'What the user saved over `period` (`weekly`, `monthly` or `year`): totals and change, type breakdown, top tags and sites, a 26-week heatmap, weekday/hour rhythm, streaks, the "type of bookmarker" label, highlights, a one-line summary, and `activity`: bookmarks opened, saves still unopened, feed articles read, to-dos done and open, with the bookmarks themselves (newest 12). Feeds the dashboard, the wrapped experience, the stats email and the apps\' recap. Private (hidden) bookmarks are left out.',
    parameters: [
      { name: 'period', in: 'query', schema: { type: 'string', enum: ['weekly', 'monthly', 'year'], default: 'weekly' } },
      { name: 'timezone', in: 'query', schema: { type: 'string' } },
    ],
    responses: { '200': { description: '`{ stats }`' } },
  },
});

export default defineHandler(async (event) => {
  const userId = await resolveActingUserId(event);
  const query = getQuery(event);
  const period = query.period === 'monthly' || query.period === 'year' ? query.period : 'weekly';
  const timezone = isValidTimezone(query.timezone) ? query.timezone : undefined;
  return { success: true, stats: await statsForUser(userId, period, timezone) };
});
