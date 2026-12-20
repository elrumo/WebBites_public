import assert from 'node:assert/strict';
import { bookTarget, validISBN, normalizeBook, openLibraryBook, applyBook } from './book';
import { fetchBook, bookFromHtml } from './fetchBook';
for (const url of ['https://openlibrary.org/works/OL45804W/Title', 'https://openlibrary.org/books/OL123M', 'https://openlibrary.org/isbn/9780140328721', 'https://books.google.com/books?id=abcd', 'https://www.goodreads.com/book/show/123-title', 'https://www.amazon.com/dp/0140328726']) assert.ok(bookTarget(url), url);
for (const url of ['https://openlibrary.org.evil.test/works/OL123W', 'https://openlibrary.org/search?q=book', 'https://amazon.com/dp/B012345678', 'https://amazon.com/dp/1234567890', 'https://books.google.com/books?id=../x', 'javascript://openlibrary.org/works/OL1W']) assert.equal(bookTarget(url), null, url);
assert.equal(validISBN('978-0-14-032872-1'), '9780140328721'); assert.equal(validISBN('0140328726'), '0140328726'); assert.equal(validISBN('9780140328722'), null);
assert.equal(normalizeBook({ title: 'Book', url: 'javascript:alert(1)' }), null);
const book = openLibraryBook({ title: 'Matilda', description: { value: 'A story' }, covers: [123], subjects: ['Fiction'] }, '/works/OL123W', ['Roald Dahl'])!;
assert.equal(book.description, 'A story'); assert.equal(book.authors[0], 'Roald Dahl'); assert.ok(book.cover.endsWith('/123-L.jpg'));
assert.equal(normalizeBook({ ...book, pages: -1, cover: 'data:image/png;base64,abc' })!.cover, '');
const data: Record<string,any> = { siteTitle: 'My title', siteNotes: 'Keep', tags: ['reading'], siteAuthor: 'My author' };
applyBook({ get: k => data[k], set: (k,v) => data[k] = v }, book);
assert.equal(data.type, 'book'); assert.equal(data.siteTitle, 'My title'); assert.equal(data.siteNotes, 'Keep'); assert.deepEqual(data.tags, ['reading']); assert.equal(data.siteAuthor, 'My author');
const html = `<script type="application/ld+json">broken</script><script type="application/ld+json">{"@graph":[{"@type":"Book","name":"A Book","author":{"name":"Writer"},"description":"Text","isbn":"0140328726"}]}</script>`;
assert.equal(bookFromHtml(html, 'https://example.com/book')?.authors[0], 'Writer');
assert.equal(bookFromHtml('<script type="application/ld+json">{"@type":"Movie","name":"Not a book"}</script>', 'https://example.com'), null);
async function main() {
 const calls: string[] = [];
 const fetched = await fetchBook('https://openlibrary.org/works/OL123W', async url => {
   calls.push(url);
   return new Response(JSON.stringify(url.includes('/authors/') ? { name: 'Author' } : { key: '/works/OL123W', title: 'Title', authors: [{author:{key:'/authors/OL1A'}}, {key:'https://evil.test'}] }));
 });
 assert.equal(fetched?.authors[0], 'Author'); assert.equal(calls.length, 2); assert.ok(calls.every(u => u.startsWith('https://openlibrary.org/')));
 const google = await fetchBook('https://books.google.com/books?id=abcd', async () => new Response(JSON.stringify({volumeInfo:{title:'Title',authors:['Writer'],pageCount:100,description:'<p>Text</p>'}})));
 assert.equal(google?.description, 'Text'); assert.equal(google?.pages,100);
 assert.equal(await fetchBook('https://openlibrary.org/works/OL123W', async () => new Response('', {status:503})), null);
 assert.equal(await fetchBook('https://openlibrary.org/works/OL123W', async () => { throw new Error('timeout'); }), null);
 assert.equal(await fetchBook('https://example.com', async () => { throw new Error('must not fetch'); }), null);
 assert.equal(await fetchBook('https://openlibrary.org/works/OL123W', async () => new Response('broken')), null);
 console.log('Book detection, ISBN, normalization, preservation and provider tests passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
