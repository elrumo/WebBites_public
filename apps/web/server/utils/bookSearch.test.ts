import assert from 'node:assert/strict';
async function main() {
 const globals = globalThis as any;
 let input: any = {}, requests = 0, fail = false, options: any;
 globals.defineEventHandler = (handler: any) => handler;
 globals.readBody = async () => input;
 globals.createError = (error: any) => Object.assign(new Error(error.statusMessage), error);
 globals.$fetch = async (_url: string, value: any) => {
   requests++; options = value;
   if (fail) throw new Error('provider failed');
   return {docs:[null, {key:'/works/OL1W',title:'Title',author_name:'bad',cover_i:-1}, {key:'/works/OL1W',title:'Duplicate'}, {key:'https://evil.test',title:'Evil'}, {key:'/works/OL2W',title:''}]};
 };
 const {default: handler} = await import('../api/searchBook.post');
 assert.deepEqual(await handler({} as any), {books:[]}); assert.equal(requests,0);
 input = {bookToSearch:'  title\u0000author  '};
 const result = await handler({} as any);
 assert.equal(result.books.length,1); assert.equal(result.books[0].key,'/works/OL1W'); assert.deepEqual(result.books[0].author_name,[]); assert.equal(result.books[0].cover_i,null);
 assert.equal(options.query.q, 'title author'); assert.equal(options.query.limit,20); assert.equal(options.retry,0);
 input = {bookToSearch:'x'.repeat(200)}; await handler({} as any); assert.equal(options.query.q.length,100);
 fail = true; await assert.rejects(() => handler({} as any), (e: any) => e.statusCode === 502);
 console.log('Book search route bounds, sanitization, deduplication and failure checks passed');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
