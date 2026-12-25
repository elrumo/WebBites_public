# Offline, and references between notes

## Offline

The web app keeps working without a connection once it has been opened with one: browse, search, write,
save, tag, delete, and arrange boards. Changes wait on the device and are sent when the server answers
again. It needs HTTPS (or localhost), like every service worker.

| | Where |
|---|---|
| The app itself: scripts, styles, icons, an empty page | Cache Storage, put there by `public/sw.js` |
| The library: bookmarks, notes, boards | IndexedDB, one database per account (`app/utils/offline/library.js`) |
| Changes to send, in order | The same database, so they survive a restart |

How it fits together:

- `app/plugins/offline.client.js` puts `Connection` (`app/utils/offline/connection.js`) between the app and
  the server, for `/api/…` and for the Parse SDK. With a connection both go straight through.
- Without one, `localServer.js` answers the same calls from the library, and `outbox.js` writes the changes down.
- `replay.js` sends them. A bookmark made offline has a temporary id, replaced everywhere (links in notes
  included) by the real one. Each new note carries its own `customId`, so an answer that got lost does not
  make a second copy.
- `mirror.js` brings the library up to date: after signing in, on return, and after every change.

**Changes made in two places** are merged against what the device last saw. Tags merge as additions and
removals, notes paragraph by paragraph. A paragraph changed on both sides keeps both versions. Anything
else: the last one to arrive wins. A change the server refuses (the bookmark was deleted elsewhere) is
listed under Settings → Offline, to try again or discard.

**Not available offline:** Private, the contents of locked boards, videos, PDFs and saved pages, AI, and
search by meaning (keywords only).

## References between notes

In a note, or in the notes field of any bookmark:

- `[[` links to another note, a bookmark or a board.
- `#` adds a tag, to the text and to the bookmark. Removing it from the text removes it from the bookmark.

The details of a bookmark list what its notes refer to and which bookmarks refer to it. **Graph**, in the
sidebar and in the details, draws all of it.

References are ordinary links, so they work in every client, in exports and through the API. `ORIGIN` is
your server's address:

| | In a note (`textNote`, HTML) | In the notes field (`siteNotes`, text) |
|---|---|---|
| Note or bookmark | `<a href="ORIGIN/app?bookmarkId=ID" data-note-id="ID">Title</a>` | `[Title](ORIGIN/app?bookmarkId=ID)` |
| Board | `<a href="ORIGIN/app?board=ID" data-board-id="ID">Name</a>` | `[Name](ORIGIN/app?board=ID)` |
| Tag | `<a href="ORIGIN/app?tag=NAME" data-tag="NAME">#NAME</a>` | `#name`, or `[#two words](ORIGIN/app?tag=two%20words)` |

The `href` alone is enough; the `data-` attributes only carry the look. Nothing about them is stored
anywhere else: the lists and the graph are read from the text (`app/utils/noteReferences.js`, `graph.js`).
