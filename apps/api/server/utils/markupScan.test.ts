/**
 * Tests for the markup reader and for the bound in front of the HTML parsers.
 *   npm run test:markupScan
 */
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { boundMarkup, walkMarkup, withoutElements } from './markupScan';

const read = (html: string, dropped: string[] = []) => {
    const seen: string[] = [];
    walkMarkup(html, new Set(dropped), (start, end) => { seen.push(html.slice(start, end)); }, (tag) => { seen.push(tag.kind === 'open' ? `<${tag.name}>` : `</${tag.name}>`); });
    return seen;
};

assert.deepEqual(read('a<B x>b</b >c'), ['a', '<b>', 'b', '</b>', 'c']);
assert.deepEqual(read('1 < 2 <!-- <p> --><?xml?><!doctype html></>x'), ['1 < 2 ', 'x']);
assert.deepEqual(read('<script>"<p>"</script>x<style><p></style>'), ['<script>', '</script>', 'x', '<style>', '</style>']);
assert.deepEqual(read('<p title="a>b" data-x=\'>\'>c'), ['<p>', 'c']);
assert.deepEqual(read('<p>a</p><p title="never closed'), ['<p>', 'a', '</p>']);
assert.deepEqual(read('<svg><g><svg/></svg></g></svg>a', ['svg']), ['a']);
assert.deepEqual(read('<svg>a<p>b', ['svg']), ['a', '<p>', 'b']);
walkMarkup('<a HREF="x&amp;y" href=second Title=t it\'s>', new Set(), () => { }, ({ attributes }) => {
    assert.deepEqual([...attributes], [['href', 'x&amp;y'], ['title', 't'], ["it's", '']]);
});
let visited = 0;
walkMarkup('<a><b><i>', new Set(), () => { }, () => { visited++; return false; });
assert.equal(visited, 1);

assert.equal(withoutElements('a<script>"<p>"</script >b<STYLE>x</STYLE><p>c</p><svg><g/></svg>', 'script style svg'), 'ab<p>c</p>');
assert.equal(withoutElements('<title><script></title>a<script>b', 'script'), '<title><script></title>a<script>b');
assert.equal(withoutElements('<!-- <script> -->a<script>b</script>', 'script'), '<!-- <script> -->a');

// Pages are left alone, badly closed ones included.
const row = '<tr><td align=center><font face=arial size=2>cell<td><a href="/x"><b>bold</a></b></tr>';
const pages = {
    article: '<!doctype html><html><head><title>t</title></head><body><div class=a><main>' + '<p>Text with a <a href="/x">link</a> and <b>bold</b>.<br>'.repeat(5_000) + '</main></div>',
    lists: '<ul>' + '<li>One<ul><li>Two <i>three</i></ul>'.repeat(3_000) + '</ul>',
    tables: `<table>${row.repeat(100)}</table>`.repeat(6),
    drawing: `<svg viewBox="0 0 1 1">${'<path d="M0 0"/><circle r="1"></circle>'.repeat(5_000)}</svg><p>after</p>`,
    wrapped: '<font face=arial><center>' + '<p>Text<p>'.repeat(5_000),
    code: '<pre>' + '<span class=k>if</span> (a &lt; b)\n'.repeat(5_000) + '</pre>',
};
for (const [name, html] of Object.entries(pages)) assert.equal(boundMarkup(html).length, html.length, name);
assert.equal(boundMarkup('<p>abc</p>', 5), '<p>ab');
assert.ok(boundMarkup('<div>'.repeat(400) + 'word '.repeat(600_000)).length < 1_000_000);
assert.equal(boundMarkup(''), '');

// What a parser would take minutes or gigabytes for is cut to something it reads at once.
const each = (unit: (i: number) => string, times = 40_000) => Array.from({ length: times }, (_, i) => unit(i)).join('');
const runaway: Record<string, string> = {
    nested: '<div>'.repeat(200_000),
    'nested with ends that do not count': '<div><table></div>'.repeat(50_000),
    'forms that leave their content open': '<form><div></form>'.repeat(50_000),
    'formatting left open in paragraphs': each((i) => `<p><b a${i}></p>`),
    'formatting left open in list items': each((i) => `<li><b a${i}></li>`),
    'formatting left open in a drawing title': '<svg><title>' + each((i) => `<div><b a${i}></div>`),
    'formatting around cells': '<table><tr>' + each((i) => `<font a${i}><th></font><center></th>`),
    'blocks in paragraphs': '<p><section></p>'.repeat(50_000),
    'attributes of a repeated body': each((i) => `<body a${i}>`),
    'names of built-in properties': '<constructor>'.repeat(50_000),
};
for (const [name, html] of Object.entries(runaway)) {
    const start = performance.now();
    const dom = new JSDOM(boundMarkup(html));
    const elements = dom.window.document.querySelectorAll('*').length;
    dom.window.close();
    const took = performance.now() - start;
    assert.ok(elements < 80_000 && took < 6_000, `${name}: ${elements} elements in ${Math.round(took)}ms`);
}

// Reading it is one pass whatever is in it.
for (const unit of ['<', '<a ', '<a b="', '<!--', '<script', '</b>', '<section></b>', '<title>', '<b a>']) {
    const html = unit.repeat(Math.ceil(3_000_000 / unit.length));
    const start = performance.now();
    boundMarkup(html);
    withoutElements(html, 'script style title section');
    const took = performance.now() - start;
    assert.ok(took < 4_000, `${unit} took ${Math.round(took)}ms`);
}

console.log('markupScan: ok');
