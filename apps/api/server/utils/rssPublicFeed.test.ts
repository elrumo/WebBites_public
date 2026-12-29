/**
 * Tests for the pure rendering of the public aggregated RSS feed.
 *   npm run test:rssPublicFeed
 */
import assert from 'node:assert/strict';
import {
    bodyHtml,
    cdata,
    escapeXml,
    expandImageMarkers,
    itemContentHtml,
    itemDescription,
    renderRssFeed,
    summaryHtml,
    tokenFromParam,
    isWellFormedFeedToken,
    type PublicFeedItem,
} from './rssPublicFeedCore';

const base: PublicFeedItem = {
    id: 'abc123',
    title: 'Tom & Jerry <live>',
    link: 'https://example.com/a?x=1&y=2',
    author: null,
    publishedAt: new Date('2026-11-29T10:00:00Z'),
    imageUrl: null,
    sourceTitle: 'Example Blog',
    sourceUrl: 'https://example.com',
    rssContentHtml: '<p>From the feed.</p>',
    rssContentText: 'From the feed.',
    extractedHtml: null,
    extractedText: null,
    aiSummary: null,
    audioUrl: null,
};

// Escaping, control characters and CDATA splitting.
assert.equal(escapeXml('a&b<c>"d"\u0001'), 'a&amp;b&lt;c&gt;&quot;d&quot;');
assert.equal(cdata('x]]>y'), '<![CDATA[x]]]]><![CDATA[>y]]>');

// Body preference: extracted file > extracted text > feed html > feed text.
assert.equal(bodyHtml({ ...base, extractedHtml: '<p>Full.</p>', extractedText: 'flat' }), '<p>Full.</p>');
assert.equal(bodyHtml({ ...base, extractedText: 'one\n\ntwo & three' }), '<p>one</p>\n<p>two &amp; three</p>');
assert.equal(bodyHtml(base), '<p>From the feed.</p>');
assert.equal(bodyHtml({ ...base, rssContentHtml: '', rssContentText: 'plain' }), '<p>plain</p>');
assert.equal(bodyHtml({ ...base, rssContentHtml: '', rssContentText: '' }), '');

// Image markers in older extractions become figures.
assert.ok(expandImageMarkers('<p>[Image: Cap https://cdn.example/a.jpg]</p>').startsWith('<figure><img src="https://cdn.example/a.jpg"'));
assert.equal(expandImageMarkers('<p>plain</p>'), '<p>plain</p>');

// AI summary leads the content, and is optional.
const summary = { tldr: 'Short & sweet.', pointsThatBestDescribeThePage: [{ title: 'Point', oneLineDescription: 'Why <it> matters', emojiThatBestRepresentsThePoint: '🔥' }] };
const html = itemContentHtml({ ...base, aiSummary: summary });
assert.ok(html.startsWith('<blockquote>'));
assert.ok(html.includes('Short &amp; sweet.') && html.includes('<li>🔥 <strong>Point</strong>: Why &lt;it&gt; matters</li>'));
assert.ok(html.includes('<p>From the feed.</p>') && html.includes('Read the original'));
assert.equal(summaryHtml(null), '');
assert.equal(summaryHtml({}), '');

// Lead image only when the body has none.
assert.ok(itemContentHtml({ ...base, imageUrl: 'https://cdn.example/i.jpg' }).includes('<img src="https://cdn.example/i.jpg"'));
assert.ok(!itemContentHtml({ ...base, imageUrl: 'https://cdn.example/i.jpg', rssContentHtml: '<img src="x"/>' }).includes('i.jpg'));

// Description: AI one-liner, else the start of the text.
assert.equal(itemDescription({ ...base, aiSummary: summary }), 'Short & sweet.');
assert.equal(itemDescription(base), 'From the feed.');

// The document.
const xml = renderRssFeed({
    selfUrl: 'https://api.example/v1/public/rss/feed/t.xml',
    siteUrl: 'https://webbites.io',
    items: [{ ...base, aiSummary: summary, audioUrl: 'https://cdn.example/a.mp3' }],
    now: new Date('2026-11-30T00:00:00Z'),
});
assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<rss version="2.0"'));
assert.ok(xml.includes('<title>Tom &amp; Jerry &lt;live&gt;</title>'));
assert.ok(xml.includes('<link>https://example.com/a?x=1&amp;y=2</link>'));
assert.ok(xml.includes('<guid isPermaLink="false">urn:webbites:rss:abc123</guid>'));
assert.ok(xml.includes('<pubDate>Sun, 29 Nov 2026 10:00:00 GMT</pubDate>'));
assert.ok(xml.includes('<dc:creator>Example Blog</dc:creator>'));
assert.ok(xml.includes('<source url="https://example.com">Example Blog</source>'));
assert.ok(xml.includes('<enclosure url="https://cdn.example/a.mp3" length="0" type="audio/mpeg" />'));
assert.ok(xml.includes('<content:encoded><![CDATA[<blockquote>'));
assert.ok(xml.includes('<atom:link href="https://api.example/v1/public/rss/feed/t.xml" rel="self"'));
assert.ok(xml.includes('<lastBuildDate>Sun, 29 Nov 2026 10:00:00 GMT</lastBuildDate>'));
// An empty account still renders a valid, empty channel.
assert.ok(renderRssFeed({ selfUrl: 's', siteUrl: 'u', items: [], now: new Date(0) }).includes('</channel>'));

// Route param: optional extension, case-insensitive, strict token shape.
const token = 'a'.repeat(48);
assert.equal(tokenFromParam(`${token}.xml`), token);
assert.equal(tokenFromParam(token.toUpperCase()), token);
assert.ok(isWellFormedFeedToken(token));
assert.ok(!isWellFormedFeedToken('../etc'));

// What was stored before it was cleaned on the way in is cleaned on the way out.
assert.equal(bodyHtml({ ...base, extractedHtml: '<p onclick="x()">Full.</p><script>x()</script><img src="a.png" onerror="x()">' }),
    `<p>Full.</p><img src="${new URL('a.png', base.link!).href.replace(/&/g, '&amp;')}">`);
const unsafe = renderRssFeed({ selfUrl: 's', siteUrl: 'https://site.example', now: new Date(0),
    items: [{ ...base, link: 'javascript:x()', imageUrl: 'javascript:x()', sourceUrl: 'javascript:x()' }] });
assert.ok(!unsafe.includes('javascript:'));
assert.ok(unsafe.includes('<source url="https://site.example">'));
assert.equal(expandImageMarkers('<p>[Image: A "b" https://e.com/a.png]</p>'), '<figure><img src="https://e.com/a.png" alt="A &quot;b&quot;" /><figcaption>A "b"</figcaption></figure>');
assert.equal(expandImageMarkers('<p>See [Image: https://e.com/a.png] here</p>'), '<p>See <figure><img src="https://e.com/a.png" alt="" /></figure> here</p>');
assert.equal(expandImageMarkers('[Image: no address]'), '[Image: no address]');
for (const unit of ['[Image: ', '<p> [Image:', '[Image:' + ' '.repeat(1_000), '[Image: a b ']) {
    const started = performance.now();
    expandImageMarkers(unit.repeat(Math.ceil(400_000 / unit.length)));
    assert.ok(performance.now() - started < 2_000, unit);
}

console.log('rssPublicFeed: ok');
