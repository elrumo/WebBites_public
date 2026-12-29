/**
 * Scheduled task: write every custom digest that is due.
 *
 * Runs every 15 minutes. "Due" is `enabled`, AI source `server` and a
 * `nextRunAt` in the past. Each row is claimed (its `nextRunAt` moved to the
 * next occurrence) before generating, so a slow model call is never picked up
 * twice. Users on device AI write their own digest and upload it.
 *
 * The Redis lock is not optional: every Nitro instance fires this cron.
 * On by default: a row is only due when its user turned the digest on. DIGEST_SCHEDULER=off stops it.
 */

import { withRedisLock, saveRssTaskExecution } from '#root/server/utils/rssUtils';
import { claimDue, findDueDigests, generateDigest } from '#root/server/utils/digest';
import { defineTask } from 'nitro/task';

const LOCK_TTL_SECONDS = 14 * 60;
const LOCK_KEY = 'digest:dispatch:lock';
const MAX_PER_TICK = 20;
const CONCURRENCY = 4;

export default defineTask({
  meta: { name: 'digest:dispatch', description: 'Write every custom digest whose time has come' },
  async run() {
    if (process.env.DIGEST_SCHEDULER === 'off') {
      console.log('[digest:dispatch] off: DIGEST_SCHEDULER=off');
      return { result: { skipped: 'disabled' } };
    }
    const startedAt = Date.now();
    const result = await withRedisLock(LOCK_KEY, LOCK_TTL_SECONDS, async () => {
      const due = await findDueDigests(MAX_PER_TICK);
      let generated = 0, empty = 0, failed = 0;
      const queue = [...due];
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          if (!(await claimDue(row))) continue;
          const userId = row.get('user').id as string;
          try {
            const r = await generateDigest(userId, { trigger: 'scheduled' });
            if (r.digestId) generated++; else empty++;
          } catch (error: any) {
            failed++;
            console.error(`[digest:dispatch] ${userId} failed:`, error?.message);
            row.set('lastError', String(error?.message || error).slice(0, 300));
            await row.save(null, { useMasterKey: true }).catch(() => { });
          }
        }
      }));
      if (due.length) console.log(`[digest:dispatch] due=${due.length} generated=${generated} empty=${empty} failed=${failed}`);
      return { due: due.length, generated, empty, failed };
    });
    if ('reason' in result) console.log(`[digest:dispatch] Skipped: ${result.reason}`);
    await saveRssTaskExecution('digest:dispatch', result, Date.now() - startedAt);
    return { result };
  },
});
