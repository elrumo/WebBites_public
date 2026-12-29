import { aniList, aniListBook, MANGA_FIELDS } from './anilist';
import { JSDOM } from 'jsdom';
import { boundMarkup } from './markupScan';
import { safeFetch, readCappedBody } from './safeUrl';
import { bookTarget, normalizeBook, openLibraryBook, type Book } from './book';

export function bookFromHtml(html: string, url: string): Book | null {
  const dom = new JSDOM(boundMarkup(html));
  let result: Book | null = null;
  const walk = (n: any): void => {
    if (!n || typeof n !== 'object' || result) return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if ([n['@type']].flat().some(t => t === 'Book' || t === 'https://schema.org/Book')) {
      const names = (v: any) => [v].flat().map(x => typeof x === 'string' ? x : x?.name).filter(Boolean);
      result = normalizeBook({ id: url, source: 'jsonld', url, title: n.name, authors: names(n.author), description: n.description, cover: [n.image].flat().map(i => typeof i === 'string' ? i : i?.url).find(Boolean), published: n.datePublished, publisher: names(n.publisher)[0], isbn: n.isbn, pages: n.numberOfPages, subjects: names(n.genre) });
    }
    for (const key of ['@graph', 'mainEntity']) if (n[key]) walk(n[key]);
  };
  for (const el of dom.window.document.querySelectorAll('script[type="application/ld+json"]')) {
    try { walk(JSON.parse(el.textContent || '')); } catch {}
  }
  dom.window.close(); return result;
}
/** Fixed provider endpoints; all HTTP, including HTML fallbacks, uses the SSRF guard. */
export async function fetchBook(url: string, request: typeof safeFetch = safeFetch): Promise<Book | null> {
  const target = bookTarget(url); if (!target) return null;
  const signal = AbortSignal.timeout(15_000);
  const get = async (endpoint: string, json = true) => {
    const r = await request(endpoint, { signal, headers: { Accept: json ? 'application/json' : 'text/html' } });
    if (!r.ok) throw new Error(`Book provider returned ${r.status}`);
    const body = await readCappedBody(r, 2_000_000); if (!body) throw new Error('Book response too large');
    return json ? JSON.parse(body.toString()) : body.toString();
  };
  try {
    if (target.source === 'anilist') {
      const data = await aniList(`query($id:Int!){Media(id:$id,type:MANGA){${MANGA_FIELDS}}}`, {id:Number(target.id)}, undefined, request);
      return aniListBook(data.Media);
    }
    if (target.source === 'google') {
      const raw = await get(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(target.id)}`), v = raw.volumeInfo || {};
      return normalizeBook({ id: target.id, source: 'google', url, title: v.title, authors: v.authors, description: v.description?.replace(/<[^>]*>/g, ''), cover: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:'), published: v.publishedDate, publisher: v.publisher, isbn: v.industryIdentifiers?.find((i: any) => i.type === 'ISBN_13')?.identifier, pages: v.pageCount, subjects: v.categories });
    }
    if (target.source === 'jsonld') return bookFromHtml(await get(url, false), url);
    const path = target.source === 'isbn' ? `/isbn/${target.id}` : target.id;
    const raw = await get(`https://openlibrary.org${path}.json`);
    const id = /^\/(works|books)\/OL\d+[WM]$/.test(raw.key) ? raw.key : path;
    const authors = await Promise.all((raw.authors || []).slice(0,5).map(async (a: any) => {
      const key = a.author?.key || a.key;
      if (!/^\/authors\/OL\d+A$/.test(key)) return '';
      try { return (await get(`https://openlibrary.org${key}.json`)).name || ''; } catch { return ''; }
    }));
    return openLibraryBook(raw, id, authors);
  } catch { return null; } // Leave the original link intact on provider failure.
}
