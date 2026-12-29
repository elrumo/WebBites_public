// node app/utils/htmlPolicy.test.js
//
// The sanitiser the server uses. The browser's goes through DOMPurify with the same rules (safeHtml.ts).
import assert from 'node:assert/strict'
import { isEmbedUrl, keepKnownClasses, sanitizeMarkup } from './htmlPolicy.js'

// ─── What a note, a tweet or an article legitimately holds stays as it is ────

for (const html of [
  '<h2>Title</h2><p>One <strong>bold</strong>, <em>two</em> &amp; three<br>four</p>',
  '<figure><img src="https://example.com/a.jpg" alt="A &quot;b&quot;" width="640"><figcaption>Caption</figcaption></figure>',
  '<picture><source srcset="https://example.com/a.webp 2x" type="image/webp"><img src="https://example.com/a.jpg"></picture>',
  '<table><thead><tr><th colspan="2">H</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
  '<pre><code class="language-js">if (a &lt; b) { c() }</code></pre>',
  '<ul data-type="taskList"><li data-checked="true"><label><input type="checkbox" checked=""><span></span></label><div><p>Done</p></div></li></ul>',
  '<img src="data:image/png;base64,iVBORw0KGgo=">',
  '<p>Tom & Jerry</p>',
]) assert.equal(sanitizeMarkup(html), html)

// Links open in a new tab, except the ones within the page
assert.equal(sanitizeMarkup('<a href="https://example.com/a?b=1&amp;c=2">x</a>'),
  '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">x</a>')
assert.equal(sanitizeMarkup('<a href="#note-1">1</a>'), '<a href="#note-1">1</a>')
// On a card they are text: the card itself is the link
assert.equal(sanitizeMarkup('<a class="fixed" href="https://example.com" onclick="x()">x</a>', { inertLinks: true }), '<a class="disabled-link">x</a>')

// ─── And nothing else does ───────────────────────────────────────────────────

/** Reads tags the way a browser would and fails on any that is not plainly harmless. */
function assertHarmless(html, from) {
  const tags = html.match(/<[^>]*>/g) ?? []
  // Every `<` starts one of those tags; none is left over to swallow what follows.
  assert.equal((html.match(/</g) ?? []).length, tags.length, from)
  for (const tag of tags) {
    assert.match(tag, /^<(?:\/[a-z0-9]+|[a-z0-9]+(?: [a-z-]+="[^"<>]*")*)>$/, `${from} → ${tag}`)
    assert.ok(!/^<\/?(?:script|iframe|object|embed|svg|math|style|link|meta|base|form|textarea|noscript|template)\b/.test(tag), `${from} → ${tag}`)
    for (const [, name, value] of tag.matchAll(/ ([a-z-]+)="([^"<>]*)"/g)) {
      assert.ok(!/^(?:on.*|style|srcdoc|formaction|id|name)$/.test(name), `${from} → ${tag}`)
      if (/^(?:href|src|poster|cite)$/.test(name)) {
        assert.match(value.trim(), /^(?:https?:|mailto:|tel:|\/(?!\/)|#|\?|data:image\/(?!svg))/i, `${from} → ${tag}`)
      }
    }
  }
}

const hostile = [
  '<img src=x onerror=alert(1)>', "<img src='x' onerror='alert(1)'>", '<img src=x onerror=alert(1) ', '<img src=x onerror=alert(1)//',
  '<svg/onload=alert(1)>', '<svg><style><img src=x onerror=alert(1)></style></svg>', '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '<a href="javascript:alert(1)">x</a>', '<a href=" javascript:alert(1)">x</a>', '<a href="java&#10;script:alert(1)">x</a>', '<a href="&#106;avascript:alert(1)">x</a>',
  '<a href="//example.com">x</a>', '<img src="data:image/svg+xml;base64,PHN2Zz4=">', '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<iframe src="https://example.com"></iframe>', '<img src="x" alt="style=\'" title=" onerror=alert(1) src=x ">',
  '<img alt="<img src=x onerror=alert(1)>">', '<img alt="a>b" onerror="alert(1)">', '<img title="a" onerror="alert(1)" title=\'"><script>alert(1)</script>\'>',
  '<scr<script>ipt>alert(1)</scr</script>ipt>', '<!-- --!><img src=x onerror=alert(1)> -->', '<!--><img src=x onerror=alert(1)>-->',
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>', '<title><img src=x onerror=alert(1)></title>',
  '<textarea></textarea><img src=x onerror=alert(1)>', '<style>*{display:none}</style>', '<p style="position:fixed;inset:0">x</p>',
  '<p id="__NUXT_DATA__">x</p>', '<form action="https://example.com"><input name="password"><button>Sign in</button></form>',
  '<input type="text">', '<object data="x"></object>', '<embed src="x">', '<base href="https://example.com/">', '<meta http-equiv="refresh" content="0;url=x">',
  '<IMG SRC=x ONERROR=alert(1)>', '<img\nsrc=x\nonerror=alert(1)>', '<img src=x\tonerror=alert(1)>', '<img/src=x/onerror=alert(1)>', '<a href=x onclick=alert(1)', '< img src=x onerror=alert(1)>',
]
for (const html of hostile) {
  assertHarmless(sanitizeMarkup(html), html)
  assertHarmless(sanitizeMarkup(html, { inertLinks: true }), html)
  // Neither do two halves of one make a whole
  assertHarmless(sanitizeMarkup(`<p title="${html}">${html}</p>${html}`), html)
}

// Tags are balanced, so what comes after the note on the page is not pulled into it
assert.equal(sanitizeMarkup('<div><b>x'), '<div><b>x</b></div>')
assert.equal(sanitizeMarkup('x</div></div>'), 'x')
assert.equal(sanitizeMarkup('<b><i>x</b>y</i>'), '<b><i>x</i></b>y')
assert.equal(sanitizeMarkup('1 < 2 and 3 > 2'), '1 &lt; 2 and 3 &gt; 2')
for (const nothing of [null, undefined, '']) assert.equal(sanitizeMarkup(nothing), '')

// Long input takes time in proportion to its length
{
  const started = Date.now()
  for (const piece of ['<', '<a ', '<a "', '<!--', '<script>', '<b>', 'a ', '<a href="', '</b', '<img src=x onerror=']) sanitizeMarkup(piece.repeat(50_000))
  assert.ok(Date.now() - started < 5_000, `${Date.now() - started} ms`)
}

// ─── Players and classes ─────────────────────────────────────────────────────

for (const src of ['https://www.youtube.com/embed/abc', '//player.vimeo.com/video/1', 'https://open.spotify.com/embed/track/x']) assert.ok(isEmbedUrl(src), src)
for (const src of ['http://www.youtube.com/embed/abc', 'https://www.youtube.com.example.com/', 'https://example.com/www.youtube.com', 'https://www.youtube.com@example.com/',
  'https://www.youtube.com:8443/', 'javascript:alert(1)', 'data:text/html,x', '/embed', '', null]) assert.ok(!isEmbedUrl(src), String(src))

assert.equal(keepKnownClasses('fixed inset-0 language-js  hljs-keyword tweet-content z-50'), 'language-js hljs-keyword tweet-content')

console.log('htmlPolicy: ok')
