'use strict';
/**
 * Keeps a bookmark's to-do and reminder columns consistent, whoever writes them. The web and the native
 * apps save them straight to Parse with the user's session, so the rules live in the `websites` beforeSave
 * rather than in each client:
 *
 *  - `todoStatus` is 'todo', 'done' or absent (not a to-do). Anything else counts as absent.
 *  - `doneAt` is when it became done. The server stamps it.
 *  - `remindAt` + `remindVia` are one reminder: both or neither. `remindVia` is 'email', 'notification' (a
 *    push to the native apps) or 'device': an app has scheduled the notification itself, because this server
 *    cannot push, so the reminders task leaves it alone.
 *  - A bookmark with a reminder is a to-do. Setting a reminder makes it one (again), and a bookmark that
 *    stops being a to-do, done or not, loses its reminder.
 *  - `todoSource` says the API set the status by itself (a wishlist board: 'wishlist', a gift: 'gift'), which
 *    is what lets it take the status back later. A person's own choice clears it, so it is never overruled.
 */
const TODO_STATUSES = ['todo', 'done'];
const REMIND_VIA = ['email', 'notification', 'device'];

function normaliseTodoState(website, { master = false, now = new Date() } = {}) {
  const reminderDirty = website.dirty('remindAt') || website.dirty('remindVia');
  const reminderSet = reminderDirty && Boolean(website.get('remindAt'));
  const statusDirty = website.dirty('todoStatus');

  if (!master && (statusDirty || website.dirty('todoSource') || (website.dirty('remindAt') && reminderSet))) {
    website.unset('todoSource');
  }

  if (statusDirty) {
    const status = website.get('todoStatus');
    if (status === 'done') website.set('doneAt', now);
    else website.unset('doneAt');
    if (!TODO_STATUSES.includes(status)) website.unset('todoStatus');
    // Unless the same save asks for a reminder, which makes it a to-do below.
    if (status === 'done' || (status !== 'todo' && !reminderSet)) {
      website.unset('remindAt');
      website.unset('remindVia');
      return;
    }
  }

  if (!reminderDirty) return;
  if (!reminderSet) {
    website.unset('remindAt');
    website.unset('remindVia');
    return;
  }
  if (!REMIND_VIA.includes(website.get('remindVia'))) website.set('remindVia', 'email');
  if (website.get('todoStatus') !== 'todo') {
    website.set('todoStatus', 'todo');
    website.unset('doneAt');
  }
}

/**
 * Opening a bookmark again only moves `openedAt`, and nothing searchable depends on when. The first open
 * (or taking it back) does change what the "opened" filter finds, and is reported as its own key.
 */
const openedChanged = (before, after) => Boolean(before.openedAt) !== Boolean(after.openedAt);

module.exports = { normaliseTodoState, openedChanged, TODO_STATUSES, REMIND_VIA };
