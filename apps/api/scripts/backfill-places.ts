/** Run with production Parse env: npx tsx scripts/backfill-places.ts [--apply] [--after=OBJECT_ID] [--retry] */
import Parse from 'parse/node.js';
import { placeProvider, applyPlace } from '../server/utils/place';
import { fetchPlace } from '../server/utils/fetchPlace';
for (const key of ['VITE_PARSE_ID', 'VITE_PARSE_MASTER_KEY', 'VITE_PARSE_URL']) {
  if (!process.env[key]) throw new Error(`Missing ${key}`);
}
Parse.initialize(process.env.VITE_PARSE_ID!, process.env.VITE_PARSE_JS_KEY, process.env.VITE_PARSE_MASTER_KEY);
Parse.serverURL = process.env.VITE_PARSE_URL!;
const dry = !process.argv.includes('--apply'), retry = process.argv.includes('--retry');
let cursor = process.argv.find(a => a.startsWith('--after='))?.slice(8) || '';
let failed = 0, matched = 0;
while (true) {
  const query = new Parse.Query('websites').ascending('objectId').select('url', 'type', 'place', 'siteTitle', 'siteDescription').limit(100);
  query.notEqualTo('isDeleted', true);
  if (cursor) query.greaterThan('objectId', cursor);
  const rows = await query.find({ useMasterKey: true });
  if (!rows.length) break;
  for (const row of rows) {
    const url = row.get('url');
    if (!placeProvider(url) || (!retry && row.get('place')) || !['website', 'place', undefined, null].includes(row.get('type'))) continue;
    matched++;
    if (dry) { console.log('candidate', row.id); continue; }
    try {
      const place = await fetchPlace(url);
      if (!place) continue;
      // Preserve title, notes, tags, ownership, ACL and timestamps of the save.
      applyPlace(row, place);
      await row.save(null, { useMasterKey: true }); // afterSave updates search and sync
    } catch (error) { failed++; console.error('failed', row.id, error); }
  }
  cursor = rows.at(-1)!.id!;
  console.log('checkpoint', cursor);
}
console.log({ dry, matched, failed });
if (failed) process.exitCode = 1;
