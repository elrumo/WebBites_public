import assert from 'node:assert/strict';
import { fetchPlace } from './fetchPlace';
const shared = 'https://maps.app.goo.gl/J7qe577Vi85x2Efq5?g_st=ic';
const html = `<link rel="canonical" href="https://www.google.com/maps/place/Cafe/@40,-3,15z"><meta property="og:title" content="Cafe · 1 Main St"><script type="application/ld+json">{"@graph":[{"@type":"Restaurant","name":"Cafe","address":{"streetAddress":"1 Main St"},"geo":{"latitude":40,"longitude":-3},"telephone":"+123","aggregateRating":{"ratingValue":4.6}}]}</script>`;
async function main() {
 const result = await fetchPlace(shared, async () => new Response(html));
 assert.equal(result?.name, 'Cafe'); assert.equal(result?.address, '1 Main St'); assert.equal(result?.latitude, 40); assert.equal(result?.rating, 4.6); assert.ok(result?.mapsUrl.includes('/place/Cafe'));
 const denied = await fetchPlace(shared, async () => new Response('', { status: 403 }));
 assert.equal(denied?.provider, 'google'); assert.equal(denied?.mapsUrl, shared);
 assert.equal((await fetchPlace(shared, async () => { throw new Error('timeout'); }))?.name, 'Saved place');
 assert.equal(await fetchPlace('https://example.com', async () => { throw new Error('should not fetch'); }), null);
 const consent = await fetchPlace(shared, async () => new Response('<title>Before you continue to Google</title>'));
 assert.equal(consent?.name, 'Saved place');
 const bad = await fetchPlace(shared, async () => new Response('<script type="application/ld+json">broken</script><meta property="og:title" content="Cafe · Madrid">'));
 assert.equal(bad?.name, 'Cafe'); assert.equal(bad?.address, 'Madrid');
 console.log('Place fetching, canonical resolution, consent and failure checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
