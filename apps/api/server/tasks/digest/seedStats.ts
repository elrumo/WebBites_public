/**
 * Manual task: give every existing user the default digest settings row, so the
 * stats email (on by default) reaches people who never opened digest settings.
 *
 * DRY RUN BY DEFAULT: it only counts. Pass payload `{ "dryRun": false }` to write:
 *   nitro task run digest:seedStats --payload '{"dryRun":false}'
 * Idempotent; when writing, run in pages until `done`. Never scheduled. Sends
 * nothing; the dispatcher does, once enabled.
 */

import Parse from 'parse/node.js';
import { initParseForBoards } from '#root/server/utils/boardUtils';
import { DIGEST_SETTINGS_CLASS, ensureSettingsRow } from '#root/server/utils/digest';
import { getRedisClient, ensureRedisConnected } from '#root/server/utils/redis';
import { defineTask } from 'nitro/task';

const CURSOR_KEY = 'digest:seedStats:cursor';
const PAGE = 500;

const isDryRun = (payload: any): boolean => !(payload?.dryRun === false || payload?.dryRun === 'false');

export default defineTask({
  meta: { name: 'digest:seedStats', description: 'Create default digest settings rows for existing users (dry run unless dryRun=false; manual, paged)' },
  async run({ payload }: { payload?: any } = {}) {
    initParseForBoards();
    if (isDryRun(payload)) {
      const users = await new Parse.Query(Parse.User).count({ useMasterKey: true });
      const withSettings = await new Parse.Query(DIGEST_SETTINGS_CLASS).count({ useMasterKey: true }).catch(() => 0);
      console.log(`[digest:seedStats] DRY RUN: ${users} users, ${withSettings} already have settings. Nothing written. Pass {"dryRun":false} to seed.`);
      return { result: { dryRun: true, users, withSettings, wouldSeedAtMost: Math.max(users - withSettings, 0) } };
    }
    await ensureRedisConnected();
    const redis = getRedisClient();
    const cursor = await redis.get(CURSOR_KEY);
    const query = new Parse.Query(Parse.User).ascending('createdAt').limit(PAGE).select(['createdAt']);
    if (cursor) query.greaterThan('createdAt', new Date(cursor));
    const users = await query.find({ useMasterKey: true });
    for (const user of users) await ensureSettingsRow(user.id);
    if (users.length < PAGE) {
      await redis.del(CURSOR_KEY);
      return { result: { dryRun: false, seeded: users.length, done: true } };
    }
    await redis.set(CURSOR_KEY, (users[users.length - 1].createdAt as Date).toISOString());
    return { result: { dryRun: false, seeded: users.length, done: false } };
  },
});
