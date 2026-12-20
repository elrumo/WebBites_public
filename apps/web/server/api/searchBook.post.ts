/** Public, rate-limited companion to searchMovie/searchGame. No provider key required. */
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const query = typeof body?.bookToSearch === 'string' ? body.bookToSearch.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0,100) : '';
  if (query.length < 2) return { books: [] };
  try {
    const data = await $fetch<{ docs?: any[] }>('https://openlibrary.org/search.json', { query: { q: query, limit: 20, fields: 'key,title,author_name,first_publish_year,cover_i,isbn' }, timeout: 10000, retry: 0 });
    const seen = new Set<string>();
    return { books: (data.docs || []).filter(b => b && typeof b.title === 'string' && b.title.trim() && /^\/works\/OL\d+W$/.test(b.key) && !seen.has(b.key) && seen.add(b.key)).slice(0,20).map(b => ({
      key: b.key, title: b.title.trim().slice(0,500),
      author_name: Array.isArray(b.author_name) ? b.author_name.filter((a: unknown) => typeof a === 'string').slice(0,10).map((a: string) => a.slice(0,500)) : [],
      first_publish_year: Number.isInteger(b.first_publish_year) && b.first_publish_year > 0 && b.first_publish_year < 10000 ? b.first_publish_year : null,
      cover_i: Number.isSafeInteger(b.cover_i) && b.cover_i > 0 ? b.cover_i : null,
      isbn: Array.isArray(b.isbn) ? b.isbn.filter((a: unknown) => typeof a === 'string').slice(0,10) : [],
    })) };
  } catch { throw createError({ statusCode: 502, statusMessage: 'Book search is unavailable. Try again.' }); }
});
