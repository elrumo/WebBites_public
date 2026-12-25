/**
 * Scheduled task: keep wishlist items and the owner's to-dos together.
 *
 * Marks gifted items done once a wishlist's reveal date has passed, and makes the items of wishlists from
 * before to-dos existed into to-dos (once per board). Everything else happens as it is asked for, see
 * utils/wishlistTodos.ts.
 */

import { initParseForBoards } from '#root/server/utils/boardUtils';
import { withRedisLock } from '#root/server/utils/rssUtils';
import { runWishlistTodos } from '#root/server/utils/wishlistTodos';
import { defineTask } from 'nitro/task';

export default defineTask({
  meta: { name: 'boards:wishlistTodos', description: 'Make wishlist items to-dos, and gifted ones done after the reveal date' },
  async run() {
    initParseForBoards();
    const result = await withRedisLock('boards:wishlistTodos:lock', 10 * 60, () => runWishlistTodos());
    if ('reason' in result) console.log(`[boards:wishlistTodos] Skipped: ${result.reason}`);
    else if (result.listed || result.settled || result.failed) {
      console.log(`[boards:wishlistTodos] listed=${result.listed} settled=${result.settled} failed=${result.failed}`);
    }
    return { result };
  },
});
