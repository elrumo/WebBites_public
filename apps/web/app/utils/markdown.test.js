// node app/utils/markdown.test.js
import assert from 'node:assert/strict'
import { mdEscape, renderMarkdown } from './markdown.js'

// What messages and the changelog use
assert.equal(renderMarkdown('**Saved** to `x`'), '<p><strong>Saved</strong> to <code>x</code></p>')
assert.equal(
  renderMarkdown('[read](https://example.com "the title")'),
  '<p><a target="_blank" rel="noopener noreferrer" href="https://example.com" title="the title">read</a></p>'
)
assert.equal(renderMarkdown(undefined), '')
assert.equal(renderMarkdown(12), '<p>12</p>')

// No tag and no attribute comes out of the text itself, wherever in a link it is written
for (const text of ['<img src=x onerror=alert(1)>', '[x](javascript:alert(1))', '[x](https://example.com "target=a onmouseover=alert(1) y")',
  '[x](https://example.com/?target=a%20onclick=alert(1))', '![<a href=x](https://example.com "<a href=x target=b onclick=c")',
  '`<a href="x" target=y onclick=z>`']) {
  const html = renderMarkdown(text)
  // Outside quoted values there is nothing but known tags and attributes.
  const bare = html.replace(/"[^"]*"/g, '""')
  assert.ok(!/<(?!\/?(?:p|a|img|code)\b)/.test(bare), html)
  assert.ok(!/<[^>]*\son\w+\s*=/i.test(bare), html)
  assert.ok(!/(?:href|src)="\s*javascript:/i.test(html), html)
}

// A name shows as it was typed
for (const name of ['[sale](https://example.com)', '*Board*', '<b>x</b>', 'a_b_c', '# 1', '1 + 1', '`code`', 'Plain name']) {
  const text = renderMarkdown(`Delete ${mdEscape(name)}?`).replace(/<\/?p>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  assert.equal(text, `Delete ${name}?`)
}

console.log('markdown: ok')
