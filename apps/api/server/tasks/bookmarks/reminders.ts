/**
 * Scheduled task: send the bookmark reminders that are due (utils/reminders.ts). Nothing goes out unless
 * someone set a reminder, so unlike the stats email it needs no switch.
 */

import { initParseForBoards } from '#root/server/utils/boardUtils';
import { withRedisLock } from '#root/server/utils/rssUtils';
import { sendDueReminders } from '#root/server/utils/reminders';
import { defineTask } from 'nitro/task';

export default defineTask({
  meta: { name: 'bookmarks:reminders', description: 'Send the bookmark reminders that are due' },
  async run() {
    initParseForBoards();
    const result = await withRedisLock('bookmarks:reminders:lock', 10 * 60, () => sendDueReminders());
    if ('reason' in result) console.log(`[bookmarks:reminders] Skipped: ${result.reason}`);
    else if (result.due) {
      console.log(`[bookmarks:reminders] due=${result.due} email=${result.email} push=${result.push} device=${result.device} failed=${result.failed}`);
    }
    return { result };
  },
});
