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
