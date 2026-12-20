/** Run with production Parse env: npx tsx scripts/backfill-books.ts [--apply] [--after=OBJECT_ID] [--retry] [--scan-html] */
import Parse from 'parse/node.js';
import { bookTarget, applyBook } from '../server/utils/book';
import { fetchBook, bookFromHtml } from '../server/utils/fetchBook';
import { safeFetch, readCappedBody } from '../server/utils/safeUrl';
for (const key of ['VITE_PARSE_ID', 'VITE_PARSE_MASTER_KEY', 'VITE_PARSE_URL']) {
  if (!process.env[key]) throw new Error(`Missing ${key}`);
}
Parse.initialize(process.env.VITE_PARSE_ID!, process.env.VITE_PARSE_JS_KEY, process.env.VITE_PARSE_MASTER_KEY);
Parse.serverURL = process.env.VITE_PARSE_URL!;
const scanHTML = process.argv.includes('--scan-html');
const dry = !process.argv.includes('--apply'), retry = process.argv.includes('--retry');
let cursor = process.argv.find(a => a.startsWith('--after='))?.slice(8) || '';
let failed = 0, matched = 0;
while (true) {
  const query = new Parse.Query('websites').ascending('objectId').select('url', 'type', 'book', 'siteTitle', 'siteDescription', 'siteAuthor').limit(scanHTML ? 20 : 100);
  if (scanHTML) query.select('url', 'type', 'book', 'siteTitle', 'siteDescription', 'siteAuthor', 'siteHtml', 'siteHtmlFileUrl', 'siteHtmlFile');
  query.notEqualTo('isDeleted', true);
  if (cursor) query.greaterThan('objectId', cursor);
  const rows = await query.find({ useMasterKey: true });
  if (!rows.length) break;
  for (const row of rows) {
    const url = row.get('url');
    if ((!bookTarget(url) && !scanHTML) || (!retry && row.get('book')) || !['website', 'book', undefined, null].includes(row.get('type'))) continue;
    matched++;
    if (dry) { console.log('candidate', row.id); continue; }
    try {
      let book = bookTarget(url) ? await fetchBook(url) : null;
      if (!book && scanHTML) {
        let html = row.get('siteHtml');
        const source = row.get('siteHtmlFileUrl') || row.get('siteHtmlFile')?.url?.();
        if (!html && source) {
          const response = await safeFetch(source, { signal: AbortSignal.timeout(15000) });
          if (response.ok) html = (await readCappedBody(response, 2_000_000))?.toString();
        }
        if (typeof html === 'string') book = bookFromHtml(html, url);
      }
      if (!book) {
        if (bookTarget(url)) { failed++; console.error('no book metadata', row.id); }
        continue;
      }
      // Preserve title, notes, tags, ownership, ACL and original creation time.
      applyBook(row, book);
      await row.save(null, { useMasterKey: true }); // afterSave updates search and sync
    } catch (error) { failed++; console.error('failed', row.id, error); }
  }
  cursor = rows.at(-1)!.id!;
  console.log('checkpoint', cursor);
}
console.log({ dry, matched, failed });
if (failed) process.exitCode = 1;
