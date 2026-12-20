import assert from "node:assert/strict";
async function main() {
  const g = globalThis as any;
  let input: any = {},
    calls = 0,
    fail = false,
    options: any;
  g.defineEventHandler = (f: any) => f;
  g.readBody = async () => input;
  g.createError = (e: any) => Object.assign(new Error(e.statusMessage), e);
  g.$fetch = async (_url: string, o: any) => {
    calls++;
    options = o;
    if (fail) return { errors: [{ message: "rate limited" }] };
    return {
      data: {
        Page: {
          media: [
            null,
            {
              id: 123,
              title: { english: null, romaji: "Title" },
              staff: { nodes: [] },
            },
            { id: 123, title: { english: "Duplicate" } },
            { id: -1 },
          ],
        },
      },
    };
  };
  const { default: handler } = await import("../api/searchManga.post");
  assert.deepEqual(await handler({} as any), { books: [] });
  assert.equal(calls, 0);
  input = { bookToSearch: "  title  " };
  const r = await handler({} as any);
  assert.equal(r.books.length, 1);
  assert.equal(r.books[0].key, "/manga/123");
  assert.equal(r.books[0].source, "anilist");
  assert.equal(r.books[0].title, "Title");
  assert.equal(options.body.variables.search, "title");
  assert.ok(options.body.query.includes("isAdult:false"));
  assert.equal(options.retry, 0);
  fail = true;
  await assert.rejects(
    () => handler({} as any),
    (e: any) => e.statusCode === 502,
  );
  console.log(
    "Manga search normalization, bounds, deduplication and failure checks passed",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
