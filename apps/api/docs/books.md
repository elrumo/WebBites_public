# Book bookmarks and retrospective conversion

Books use `type: "book"`, `subType: ["book"]`, and a bounded `book` object containing provider identity, canonical source URL, title, authors, description (up to 6,000 characters), cover, publication information, ISBN, optional page count and subjects. It travels with Parse/search rows and shared boards so cards and details work without another detail request. Missing provider facts stay empty.

## Search and save

Select Book in the web/native composer, type a title, author or ISBN, then select an Open Library result and save. `/api/searchBook` is an anonymous, per-IP rate-limited BFF alongside movie/game search. Queries are bounded to 100 characters and 20 sanitized, deduplicated work results; requests time out, and unavailable providers produce a visible error. No API key is required. Native local mode searches and reads Open Library directly.

The save flow derives a work URL from the selected provider key and fetches its own authoritative metadata. It does not trust a client-supplied book object. Known links are detected before fetching: Open Library works/editions/ISBNs, Google Books volume links, Goodreads book pages, and Amazon ISBN-10 product URLs with a valid ISBN checksum. Other saved pages with schema.org Book JSON-LD are detected when their HTML is processed. Existing titles/notes/tags are preserved.

Open Library, Google Books and JSON-LD have dedicated adapters. Provider requests use safeFetch with redirect/public-address checks, a 15-second deadline and a 2 MB response cap. Provider failure preserves the original bookmark link; unknown facts are not guessed. Work-level records can omit edition-specific pages, ISBN or publication fields. These appear when supplied by an edition or other provider.

Book cards show covers and author/publication details. The web modal and native phone sheet/desktop modal lead with the book detail view and an external source link. Native tests/builds require the project's Mac/Xcode toolchain.

## Retrospective books AND places

The places feature and its migration are already merged. Run BOTH migrations from `apps/api` against the intended deployment, using `VITE_PARSE_ID`, `VITE_PARSE_JS_KEY`, `VITE_PARSE_MASTER_KEY`, and `VITE_PARSE_URL`:

```sh
npx tsx scripts/backfill-books.ts
npx tsx scripts/backfill-places.ts
# After reviewing the dry-run candidates:
npx tsx scripts/backfill-books.ts --apply
npx tsx scripts/backfill-places.ts --apply
```

Both default to dry runs (no fetches or writes), walk non-deleted rows in objectId order, skip already converted rows and support `--after=OBJECT_ID` and `--retry`. They preserve ownership, ACL, notes, tags, custom titles and original creation time; saves update modified time and invoke the existing search/sync hooks. Provider metadata failures are logged and can be retried. Resume from an earlier checkpoint or rerun without `--after` to retry earlier failures.

For books from other sites, `backfill-books.ts --apply --scan-html` additionally examines stored HTML/HTML-file pointers for Book JSON-LD, in smaller batches of 20. This can read every non-deleted website's stored HTML, one row at a time; it never fetches unknown live websites. Its dry run lists rows eligible for inspection, not confirmed books. Run this pass without the checkpoint from a known-link-only pass. Private/unavailable stored files may fail the public-URL guard; those rows are logged for review.

No production migration was executed from the development workspace: Parse credentials are unavailable. Deployment also requires the hosted repo's normal public submodule bump after merge.

## Validation

API: `npm run test:books` (detection/lookalikes, ISBN, normalization, JSON-LD, user-field preservation, provider fixtures and failures).
Web: `npm run test:books` (search bounds, sanitization, deduplication and failure reporting).
Native: BookTests pins selection/save type, canonical URL, covers, payload round trips, detector parity and attachment precedence; run with WebBitesKit's XCTest suite on macOS.

## Manga and connected reading libraries

The Book composer now offers Books (Open Library) and Manga (AniList). Manga remains `type: book` with `book.kind: manga` and `subType: [book, manga]`; AniList light novels are books. AniList manga URLs and Fable book URLs are detected too. Manga payloads include the AniList identity and available chapter/volume counts. Both clients label manga and allow editing reading status, progress, volumes and a 0–10 rating.

Settings → Reading libraries on web, or Settings → Data & Offline → Reading libraries on native, provides:

| Service | Capability in this change |
| --- | --- |
| AniList | OAuth connection and explicit **Sync both ways** for linked manga/light novels. Imports new list entries and reconciles reading status, chapters, volumes and rating. |
| Goodreads | Manual CSV import and Goodreads-format CSV export. No automatic account sync adapter. |
| Fable | Manual CSV exchange using Title, URL/ISBN, Status and optional rating/progress columns. Export is Goodreads-format CSV; the destination must support importing that format. No automatic account sync adapter. |

No approved Goodreads/Fable read/write partner endpoints were provided or verified, so those services are not presented as live two-way sync. Their credentials are never requested. CSV import does not overwrite existing WebBites entries; duplicate URLs, known provider IDs and ISBNs are skipped. Entries without an identity are reported as skipped, not matched by title. The export can be used with the destination's supported file-import workflow. It is not a continuous sync connection.

### AniList connection setup

Deploy the Parse schema change before the API: `readingConnections` has master-key-only class permissions and ACLs. Configure `ANILIST_CLIENT_ID`, `ANILIST_CLIENT_SECRET`, the existing 32-byte base64 `BACKUP_ENCRYPTION_KEY`, and `VITE_BACKEND_URL`. Register the exact redirect URI `VITE_BACKEND_URL + v1/import/connect/anilist/callback` in the AniList application. Redis is required for single-use OAuth state and per-user write/sync leases. Native authorization returns through `webbites://reading`; web returns to Reading libraries settings. Tokens stay encrypted on the server and are removed on disconnect/account deletion. Expired/revoked AniList authorization asks for reconnect without invalidating the WebBites login.

Provider documentation reviewed: [authorization code flow](https://github.com/AniList/ApiV2-GraphQL-Docs/blob/master/docs/guide/auth/authorization-code.md), [GraphQL mutations](https://github.com/AniList/ApiV2-GraphQL-Docs/blob/master/docs/reference/mutation.md), [rate limits](https://github.com/AniList/ApiV2-GraphQL-Docs/blob/master/docs/guide/rate-limiting.md), and [terms/commercial licensing](https://github.com/AniList/ApiV2-GraphQL-Docs/blob/master/docs/guide/terms-of-use.md). Operators must ensure the integration qualifies as complementary and obtain the commercial license where required by AniList's terms.

### Reconciliation and limits

Sync is user-triggered. It fetches the complete supported remote list before writing, and uses exact AniList identities. A saved baseline is tied to the connected AniList account. Local-only changes push; remote-only changes pull; simultaneous changes or differing first-connection states produce a conflict with explicit Keep WebBites/Use AniList actions. Retried operations are idempotent. Local titles, notes, tags and curated metadata are preserved.

No automatic deletion is propagated. A previously synced entry removed from AniList is not recreated automatically; soft-deleted local entries are not reimported. A permanently purged local item has no tombstone and can be imported again. Disconnect removes the local connection, but users can also revoke the grant in AniList's application settings.

Sync caps: 2,000 remote entries, 10,000 active local books and 10,000 trash entries. Write leases expire after five minutes, and work pauses before four minutes so a later run can continue safely. OAuth tokens and GraphQL calls have deadlines and body caps. Rate limits stop the run and forward Retry-After; already persisted progress is retained. CSV import caps are 2 MB / 500 records. Import respects bookmark quota; no entry is silently marked imported when over quota.

Validation added: `npm run test:reading` tests conflict decisions, idempotency, remote/local updates, quota skips, duplicate remote entries, deletion handling, failed pushes, lost leases, CSV quoting/ratings/formula protection, manga normalization, provider failures and locked credential schema. Web's `test:books` also covers manga search. Live OAuth, Parse/Redis reconciliation and external-account writes have not been exercised: this workspace has no deployed service credentials and direct provider access remains restricted. Native tests/builds still require macOS/Xcode.
