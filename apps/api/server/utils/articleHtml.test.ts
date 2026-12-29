/**
 * Tests for the article sanitiser: what may be in stored or published article markup, and that reading
 * it takes no longer than its length.
 *   npm run test:articleHtml
 */
import assert from 'node:assert/strict';
import { ARTICLE_INPUT_LIMIT, sanitizeArticleHtml } from './articleHtml';

const clean = (html: string, options = {}) => sanitizeArticleHtml(html, { base: 'https://example.com/blog/post', ...options });

// What an article is made of comes out as it went in.
for (const html of [
    '<h2>Title</h2><p>One <strong>two</strong> <em>three</em>, four<br>five &amp; six &copy; AT&T.</p>',
    '<ul><li>One</li><li>Two<ol start="3"><li>Three</li></ol></li></ul>',
    '<table><thead><tr><th scope="col">A</th></tr></thead><tbody><tr><td colspan="2">1</td></tr></tbody></table>',
    '<figure><img src="https://example.com/a.jpg" alt="A &quot;b&quot;" width="640"><figcaption>Words</figcaption></figure>',
    '<pre><code class="language-ts">if (a &lt; b) { c() }</code></pre>',
    '<a href="mailto:me@example.com">mail</a><a href="#note-1">1</a><a href="https://example.com/?a=1&amp;b=2">go</a>',
    '<blockquote><p>Said</p></blockquote><hr><details open=""><summary>More</summary>Text</details>',
    '<math display="block"><mfrac><mi>a</mi><mn>2</mn></mfrac></math>',
]) assert.equal(clean(html), html);

// Script in every place it can be written.
for (const html of [
    '<script>x()</script>', '<script src=//e.com/x.js>', '<style>*{display:none}</style>', '<svg onload=x()><script>x()</script></svg>',
    '<p onclick="x()">t</p>', "<p onclick='x()'>t</p>", '<p onclick=x()>t</p>', '<p/onclick=x()>t</p>', '<img src=x.png onerror=x()>',
    '<img src="x.png"onerror="x()">', '<a href="javascript:x()">t</a>', '<a href=" java\nscript:x()">t</a>', '<a href="&#106;avascript:x()">t</a>',
    '<a href="data:text/html,<script>x()</script>">t</a>', '<iframe srcdoc="<script>x()</script>"></iframe>', '<iframe src="javascript:x()"></iframe>',
    '<object data="x.swf"></object>', '<embed src="x.swf">', '<form action="/x"><input name=q><button formaction="javascript:x()">b</button></form>',
    '<math><annotation-xml encoding="text/html"><img src=1 onerror=x()></annotation-xml></math>', '<math><mtext><img src=1 onerror=x()></mtext></math>',
    '<noscript><p title="</noscript><img src=x onerror=x()>"></noscript>', '<template><img src=x.png onerror=x()></template>',
    '<title><img src=x onerror=x()></title>', '<base href="https://evil.example/">', '<meta http-equiv=refresh content="0;url=https://evil.example">',
    '<link rel=stylesheet href=//evil.example/x.css>', '<!--><img src=x.png onerror=x()>-->', '<![CDATA[<img src=x.png onerror=x()>]]>', '<p style="position:fixed">t</p>',
    '<p class="fixed inset-0">t</p>', '<p id="a b">t</p>', '<scr<script>ipt>x()</script>', '<a title="</a><script>x()</script>">t</a>', '<img src=x.png alt="><script>x()</script>',
]) {
    const out = clean(html);
    // Only what is inside a tag can do anything.
    const tags = out.match(/<[^>]*>/g) || [];
    for (const tag of tags) {
        assert.ok(/^<\/?(?:a|p|img|math|mtext)(?: (?:href|src|alt|title)="[^"<>]*")*>$/.test(tag), `${html} -> ${out}`);
        assert.ok(!/(?:href|src)="(?!https:\/\/example\.com\/)/.test(tag), `${html} -> ${out}`);
    }
}

// Addresses: resolved against the page, dropped without one, web only.
assert.equal(clean('<img src="/a.png"><img src="//cdn.example/b.png"><img src="c.png">'),
    '<img src="https://example.com/a.png"><img src="https://cdn.example/b.png"><img src="https://example.com/blog/c.png">');
assert.equal(sanitizeArticleHtml('<a href="/x">t</a><img src="y.png"><img src="//cdn.example/b.png">'), '<a>t</a><img src="https://cdn.example/b.png">');
assert.equal(clean('<img src="file:///etc/passwd"><img src="data:image/svg+xml;base64,AAAA"><img src="data:image/png;base64,AAAA">'), '<img src="data:image/png;base64,AAAA">');
assert.equal(clean('<img srcset="a.jpg 1x, javascript:x() 2x, b.jpg 640w">'),
    '<img src="https://example.com/blog/a.jpg" srcset="https://example.com/blog/a.jpg 1x, https://example.com/blog/b.jpg 640w">');

// Players: known hosts, over https, and nothing after one is lost to it.
const player = clean('<iframe src="//www.youtube.com/embed/abc?rel=0" width="560" height="315" onload="x()" allow="camera"></iframe><p>after</p>');
assert.ok(player.startsWith('<iframe src="https://www.youtube.com/embed/abc?rel=0" ') && player.endsWith(' width="560" height="315"></iframe><p>after</p>'), player);
assert.ok(!/onload|camera/.test(player));
assert.ok(clean('<iframe src="http://player.vimeo.com/video/1"/><p>after</p>').startsWith('<iframe src="https://player.vimeo.com/video/1"'));
assert.ok(clean('<iframe src="http://player.vimeo.com/video/1"/><p>after</p>').endsWith('</iframe><p>after</p>'));
for (const src of ['https://evil.example/', 'https://www.youtube.com.evil.example/', 'https://evil.example/www.youtube.com', 'https://www.youtube.com:8443/embed/a', 'https://www.youtube.com@evil.example/'])
    assert.equal(clean(`<iframe src="${src}"></iframe>`), '', src);
assert.equal(clean('<video src="/v.mp4" autoplay onplay="x()"></video>'), '<video src="https://example.com/v.mp4" controls="" preload="metadata"></video>');

// Markup that was left open is closed, a stray end is nothing, and text stays text.
assert.equal(clean('<ul><li>One<li>Two</ul><p>a<p>b'), '<ul><li>One</li><li>Two</li></ul><p>a</p><p>b</p>');
assert.equal(clean('</div></p>3 < 4 > 2 <3 <p'), '3 &lt; 4 &gt; 2 &lt;3 ');
assert.equal(clean('<svg>a<p>kept</p>'), 'a<p>kept</p>');
assert.equal(clean('<input type="checkbox" checked name="x"> done <input type="text" value="x">'), '<input type="checkbox" disabled="" checked=""> done ');
assert.equal(clean('<constructor>a</constructor><__proto__>b'), 'ab'.replace('b', '&lt;__proto__&gt;b'));
assert.equal(sanitizeArticleHtml(null), '');
assert.equal(sanitizeArticleHtml({} as any), '');
// Cleaning clean markup changes nothing.
for (const html of ['<p>a <b>b', '<img src=a.png alt=\'"<>&\'>', '<a href="/x?a=1&b=2">t</a>', '<math><mi>x<p>y']) assert.equal(clean(clean(html)), clean(html));

// The limit counts everything, and the result is still whole.
for (const limit of [0, 1, 7, 8, 30, 57, 100]) {
    const out = clean('<div><p>Some words &amp; more words</p><ul><li>One</li><li>Two</li></ul></div>', { limit });
    assert.ok(out.length <= limit, `${limit}: ${out}`);
    const count = (pattern: RegExp) => (out.match(pattern) || []).length;
    assert.equal(count(/<[a-z]/g), count(/<\/[a-z]/g), `${limit}: ${out}`);
    assert.ok(!/&(?!amp;)/.test(out) && !/<[^>]*$/.test(out), `${limit}: ${out}`);
}
assert.ok(clean('<p>x</p>'.repeat(ARTICLE_INPUT_LIMIT)).length <= ARTICLE_INPUT_LIMIT + 10);
assert.ok((clean('<div>'.repeat(50_000)).match(/<div>/g) || []).length <= 100);

// Time follows length. Each of these was minutes, or grew with the square of its length, for one way of reading it.
const fill = (unit: string) => unit.repeat(Math.ceil(ARTICLE_INPUT_LIMIT / unit.length));
for (const unit of ['<', '<!--', '<script', '<script>', '<style>a</styl>', '<p a="', '<p ', ' ', '<b>', '<svg>', '<template><svg>', '<li>', '<table><td>', '<math><mi>', '&', '</p>', '<a href=a>', '<iframe>', '<img srcset="a.jpg 1x, ">']) {
    const start = performance.now();
    clean(fill(unit), { limit: 64_000 });
    const took = performance.now() - start;
    assert.ok(took < 1_500, `${unit} took ${Math.round(took)}ms`);
}

console.log('articleHtml: ok');
