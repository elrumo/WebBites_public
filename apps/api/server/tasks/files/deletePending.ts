/**
 * Scheduled task: delete the files that earlier account deletions could not,
 * because the file store was down or refused its key (`utils/accountFiles.ts`).
 */

import { initParseForBoards } from '#root/server/utils/boardUtils';
import { retryPendingFileDeletions } from '#root/server/utils/accountFiles';
import { defineTask } from 'nitro/task'

export default defineTask({
  meta: {
    name: 'files:deletePending',
    description: 'Delete the files of deleted accounts that the file store refused at the time',
  },
  async run() {
    initParseForBoards();
    const result = await retryPendingFileDeletions();
    if (result.done || result.failed || result.accountsStillHere) console.log('[files:deletePending]', result);
    return { result };
  },
});
