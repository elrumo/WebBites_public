# To-dos, reminders and "opened"

A bookmark can be a to-do, be done, and remind its owner at a set time. It also knows whether it was ever
opened. All of it lives on the bookmark (Parse class `websites`), written by the clients with the user's
session.

## Columns

| Column | Meaning |
|---|---|
| `todoStatus` | `todo`, `done`, or absent: not a to-do |
| `doneAt` | when it became done, stamped by the server |
| `remindAt`, `remindVia` | one reminder. `remindVia` is `email`, `notification` (a push) or `device` |
| `openedAt` | when it was last opened; absent means never |
| `todoSource` | set by the API only: `wishlist` or `gift`, so that it can take its own changes back |

`beforeSave` (`apps/parse/src/todoState.js`) keeps them consistent whoever writes them: setting a reminder
makes the bookmark a to-do, done or cleared drops the reminder, and a status the person chose is never
overruled by a wishlist.

`device` is for an app that schedules its own local notification because this server cannot push: the reminder
task leaves those alone and only clears the date once it has passed.

## Reminders

`bookmarks:reminders` runs every five minutes (`server/utils/reminders.ts`). It sends what is due and takes the
date off; the bookmark stays a to-do. The channel the person picked comes first, and the other one is tried when
it does not work (no app, notifications off, no mail server). One that cannot be sent is tried again for a day.
Hidden bookmarks are named "A private bookmark". The push carries the custom key `bookmark` with the id, and the
email links to `/app?bookmarkId=<id>`.

`POST /v1/digest/push-token` answers `{ success, pushes }`. `pushes` says whether this server can push at all, so
an app knows whether to schedule reminders itself.

## Wishlist boards

`server/utils/wishlistTodos.ts`. The owner's own bookmarks on a wishlist become to-dos, and leave the list again
when they are removed, or when the board stops being a wishlist. A gift ticks its bookmark off, but never before
the owner may know: at the board's `giftRevealAt` (`boards:wishlistTodos`, every fifteen minutes), or at once for
gifts marked after it. A wishlist without a reveal date never ticks anything off by itself. The same task makes
to-dos of the wishlists that existed before this did.

## Filters

`POST /v1/search` filters on `todoStatus` (`= "todo"`, `= "done"`, `IN ["todo", "done"]`) and `opened`
(`= true`, `!= true`). Hits carry `opened`, `todoStatus`, `remindAt` and `remindVia`.

The first search after an update adds the two attributes to an existing index, also with
`MEILISEARCH_AUTO_SETUP=false`; the filters answer once Meilisearch has worked through that. Documents indexed
before the update have no `opened`, so bookmarks opened before it count as not opened until one sync
(Admin → Search index, or `POST /v1/sync/meilisearch`).
