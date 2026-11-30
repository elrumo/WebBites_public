/**
 * Scheduled task: send the weekly / monthly bookmark stats emails that are due.
 *
 * Runs hourly. A row is due when its `statsEmail` is `weekly` or `monthly` and
 * `statsNextRunAt` has passed; `sendStatsEmail({ reschedule: true })` moves the
 * date on first, so a failed send waits for the next period rather than
 * retrying every hour. The email is on by default (a settings row starts with
 * `statsEmail: 'weekly'`); users are opted out by setting `off`, or by the link
 * in the email.
 *
 * Rows only exist for users who have opened digest settings. To cover everyone
 * else, run `digest:seedStats` once (it creates the default row for existing
 * users in pages) before enabling this task.
 * Scheduled in nitro.config.ts but inert unless env DIGEST_STATS_SCHEDULER=on.
 */

import { withRedisLock, saveRssTaskExecution } from '#root/server/utils/rssUtils';
import { findDueStatsEmails, sendStatsEmail } from '#root/server/utils/digest';
import { defineTask } from 'nitro/task';

const LOCK_TTL_SECONDS = 50 * 60;
const LOCK_KEY = 'digest:stats:lock';
const MAX_PER_TICK = 100;

export default defineTask({
  meta: { name: 'digest:statsDispatch', description: 'Send the weekly/monthly bookmark stats emails that are due' },
  async run() {
    if (process.env.DIGEST_STATS_SCHEDULER !== 'on') {
      console.log('[digest:statsDispatch] off: set DIGEST_STATS_SCHEDULER=on to send due stats emails');
      return { result: { skipped: 'disabled' } };
    }
    const startedAt = Date.now();
    const result = await withRedisLock(LOCK_KEY, LOCK_TTL_SECONDS, async () => {
      const due = await findDueStatsEmails(MAX_PER_TICK);
      let sent = 0, notSent = 0, failed = 0;
      for (const row of due) {
        const userId = row.get('user').id as string;
        try {
          if (await sendStatsEmail(userId, { reschedule: true })) sent++; else notSent++;
        } catch (error: any) {
          failed++;
          console.error(`[digest:statsDispatch] ${userId} failed:`, error?.message);
        }
      }
      if (due.length) console.log(`[digest:statsDispatch] due=${due.length} sent=${sent} notSent=${notSent} failed=${failed}`);
      return { due: due.length, sent, notSent, failed };
    });
    if ('reason' in result) console.log(`[digest:statsDispatch] Skipped: ${result.reason}`);
    await saveRssTaskExecution('digest:statsDispatch', result, Date.now() - startedAt);
    return { result };
  },
});
