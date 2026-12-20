# Place bookmarks

Maps links automatically become `type: "place"`, with `subType: ["place", "googleMaps" | "appleMaps"]` and a compact `place` object. Supported URLs include Google Maps shared links (`maps.app.goo.gl`, `goo.gl/maps`), google.com/maps, maps.google.com, and maps.apple.com. The example `https://maps.app.goo.gl/J7qe577Vi85x2Efq5?g_st=ic` is recognized before any request.

The dedicated resolver follows redirects using `safeFetch` (including public-address checks on every hop), caps HTML at 2 MB, and times out after 15 seconds. It reads JSON-LD, Open Graph and URL facts without a Places API key. Fields are name, address, coordinates, phone, website, rating, image, provider and Maps URL. Missing facts remain empty/null. Consent walls, timeouts and blocked pages still produce a place with a working Maps link; metadata availability depends on the provider. Opening Maps is an external link; web does not embed a third-party map.

The compact payload travels with Parse and search rows, board serialization and native cached bookmarks. Both web modal and native modal/sheet lead with place details. Imports and reprocessing use the same resolver. A user title, notes, tags, ownership and ACL are preserved by backfill.

## Existing saved places

From `apps/api`, using the target deployment's normal Parse environment (`VITE_PARSE_ID`, `VITE_PARSE_JS_KEY`, `VITE_PARSE_MASTER_KEY`, `VITE_PARSE_URL`):

```sh
npx tsx scripts/backfill-places.ts                        # dry run, no fetch or writes
npx tsx scripts/backfill-places.ts --apply                # fetch and save
npx tsx scripts/backfill-places.ts --apply --after=ID     # resume at logged checkpoint
npx tsx scripts/backfill-places.ts --apply --retry        # retry provider metadata, including fallback rows
```

Walks every non-deleted row in objectId order in batches of 100, with one provider request at a time. Only website/place rows with recognized Maps URLs are converted. Existing place payloads are skipped unless `--retry` is set. Failures are logged per row and set exit code 1; rerun from an earlier checkpoint or without `--after` to retry them. Saving invokes the existing afterSave search/sync path. No production backfill was executed in the development workspace.

## Checks

`npm run test:places` covers URL lookalikes, the example short link, structured metadata, canonical resolution, zero coordinates, consent/error fallback and preservation of user fields. Live provider fetching and a production migration require deployment network access/credentials. Build the companion native PR on macOS/Xcode; the Linux workspace cannot compile SwiftUI/MapKit.
