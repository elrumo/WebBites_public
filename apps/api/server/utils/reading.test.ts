import assert from "node:assert/strict";
import { readingState, syncDecision } from "./readingState";
import {
  readingCSV,
  readingExport,
  csvRows,
  readingIdentity,
} from "./readingExchange";
import { reconcileReading } from "./readingSyncEngine";
import {
  aniListBook,
  aniList,
  AniListError,
  readingVariables,
  SAVE_READING_MUTATION,
} from "./anilist";
import { bookTarget, normalizeBook } from "./book";
const base = readingState({ status: "CURRENT", progress: 2, score: 6 }),
  changed = { ...base, progress: 3 };
assert.equal(syncDecision(changed, base, base), "push");
assert.equal(syncDecision(base, changed, base), "pull");
assert.equal(syncDecision(changed, { ...base, progress: 4 }, base), "conflict");
assert.equal(syncDecision(base, changed, null), "conflict");
assert.equal(syncDecision(null, changed, null), "pull");
assert.equal(syncDecision(changed, null, base), "same");
assert.deepEqual(
  readingState({
    status: "invalid",
    progress: -1,
    volumes: Infinity,
    score: 100,
  }),
  { status: "PLANNING", progress: 0, volumes: 0, score: 10 },
);
assert.deepEqual(bookTarget("https://anilist.co/manga/123/Title"), {
  source: "anilist",
  id: "123",
});
assert.equal(bookTarget("https://anilist.co.evil.test/manga/123"), null);
assert.equal(bookTarget("https://anilist.co/anime/123"), null);
const manga = aniListBook({
  id: 123,
  type: "MANGA",
  format: "MANGA",
  title: { romaji: "Title" },
  description: "<b>Story</b>",
  chapters: 20,
  volumes: 2,
  staff: { nodes: [{ name: { full: "Writer" } }] },
})!;
assert.equal(manga.kind, "manga");
assert.equal(manga.externalIds?.anilist, "123");
assert.equal(manga.description, "Story");
assert.equal(aniListBook({ id: 123, type: "ANIME" }), null);
assert.equal(
  normalizeBook({
    ...manga,
    url: "https://www.goodreads.com/book/show/7-title",
  })?.externalIds?.goodreads,
  "7",
);
const csv =
  'Book Id,Title,Author,ISBN13,My Rating,Exclusive Shelf\r\n123,"Title, volume 1",Writer,"=""9780140328721""",4,currently-reading\r\n123,Duplicate,Writer,,0,to-read\r\n,No identity,,,,\r\n';
const imported = readingCSV(csv, "goodreads");
assert.equal(imported.items.length, 1);
assert.equal(imported.skipped, 2);
assert.equal(imported.items[0].reading.score, 8);
assert.equal(imported.items[0].reading.status, "CURRENT");
assert.equal(imported.items[0].book.isbn, "9780140328721");
assert.ok(readingIdentity(imported.items[0].book).includes("goodreads:123"));
assert.deepEqual(csvRows('a,b\n"line\nquote ""x""",z'), [
  ["a", "b"],
  ['line\nquote "x"', "z"],
]);
assert.throws(() => csvRows('a\n"bad'));
const exported = readingExport([{ book: manga, reading: base }]);
assert.equal(readingCSV(exported, "fable").items[0].book.kind, "manga");
assert.ok(
  readingExport([
    { book: { ...manga, title: "=SUM(A1)" }, reading: base },
  ]).includes("'=SUM"),
);
function row(id: number, state: any, baseline: any = base) {
  return {
    id: String(id),
    values: {
      mediaId: id,
      reading: state,
      readingSync: baseline
        ? { anilist: { viewerId: 1, state: baseline } }
        : null,
      siteTitle: "Title",
    },
    get(k: string) {
      return (this.values as any)[k];
    },
  };
}
async function main() {
  assert.equal(readingVariables(123, { ...base, score: 8 }).scoreRaw, 80);
  assert.ok(SAVE_READING_MUTATION.includes("scoreRaw:$scoreRaw"));
  let pushed = 0,
    saved = 0,
    created = 0;
  const local = row(123, changed);
  const opts = {
    viewerId: 1,
    rows: [local],
    entries: [{ media: { id: 123 }, ...base }],
    idOf: (r: any) => r.values.mediaId,
    guard: async () => {},
    create: async () => {
      created++;
      return {};
    },
    push: async () => {
      pushed++;
    },
    persist: async (r: any, state: any) => {
      saved++;
      r.values.reading = state;
      r.values.readingSync = { anilist: { viewerId: 1, state } };
    },
  };
  const result = await reconcileReading(opts);
  assert.equal(result.pushed, 1);
  assert.equal(pushed, 1);
  assert.equal(saved, 1);
  await reconcileReading({
    ...opts,
    entries: [{ media: { id: 123 }, ...changed }],
  });
  assert.equal(pushed, 1);
  assert.equal(saved, 1);
  // If a remote write succeeded but the local checkpoint failed, align the baseline on retry.
  const retryRow = row(123, changed);
  await reconcileReading({
    ...opts,
    rows: [retryRow],
    entries: [{ media: { id: 123 }, ...changed }],
  });
  assert.equal(retryRow.values.readingSync.anilist.state.progress, 3);
  const conflict = await reconcileReading({
    ...opts,
    rows: [row(123, changed)],
    entries: [{ media: { id: 123 }, ...base, progress: 4 }],
  });
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(pushed, 1);
  const quota = await reconcileReading({
    ...opts,
    rows: [],
    create: async () => ({ quota: true }),
  });
  assert.equal(quota.quotaSkipped, 1);
  await reconcileReading({
    ...opts,
    rows: [],
    ignoredRemoteIds: new Set([123]),
  });
  assert.equal(created, 0);
  const received = row(123, base);
  const pulled = await reconcileReading({
    ...opts,
    rows: [received],
    entries: [{ media: { id: 123 }, ...changed }],
  });
  assert.equal(pulled.pulled, 1);
  assert.equal(received.values.reading.progress, 3);
  let importedCount = 0;
  const incoming = await reconcileReading({
    ...opts,
    rows: [],
    entries: [
      { media: { id: 123 }, ...base },
      { media: { id: 123 }, ...base },
    ],
    create: async () => {
      importedCount++;
      return { row: row(123, base) };
    },
  });
  assert.equal(incoming.imported, 1);
  assert.equal(importedCount, 1);
  const beforeSave = saved;
  await assert.rejects(() =>
    reconcileReading({
      ...opts,
      rows: [row(123, changed)],
      push: async () => {
        throw new Error("rate limit");
      },
    }),
  );
  assert.equal(saved, beforeSave);
  await assert.rejects(() =>
    reconcileReading({
      ...opts,
      guard: async () => {
        throw new Error("lease lost");
      },
    }),
  );
  await assert.rejects(
    () =>
      aniList(
        "query{}",
        {},
        "secret",
        async () =>
          new Response("", { status: 429, headers: { "retry-after": "30" } }),
      ),
    (e: any) => e instanceof AniListError && e.retryAfter === "30",
  );
  await assert.rejects(
    () =>
      aniList(
        "query{}",
        {},
        undefined,
        async () => new Response(JSON.stringify({ errors: [{ status: 401 }] })),
      ),
    (e: any) => e.status === 401,
  );
  const schema = await import("node:module").then((m) =>
    m.createRequire(import.meta.url)("../../../parse/src/schema.js"),
  );
  const connection = schema.definitions.find(
    (d: any) => d.className === "readingConnections",
  );
  assert.ok(connection);
  assert.ok(
    Object.values(connection.classLevelPermissions).every(
      (p: any) => Object.keys(p).length === 0,
    ),
  );
  console.log(
    "Reading sync conflict/idempotency/quota/deletion/failure, exchange, manga and credential schema checks passed",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
