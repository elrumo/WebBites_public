/** Bounded book data carried by Parse/search, cards and detail views. */
export interface Book {
  id: string; source: 'openlibrary' | 'google' | 'jsonld' | 'anilist'; url: string; title: string;
  authors: string[]; description: string; cover: string; published: string;
  kind?: 'book' | 'manga'; externalIds?: Record<string, string>; chapters?: number | null; volumes?: number | null;
  publisher: string; isbn: string; pages: number | null; subjects: string[];
}
const text = (v: unknown, max = 500) => typeof v === 'string' ? v.trim().slice(0, max) : '';
export const bookHttpURL = (v: unknown) => { try { const u = new URL(text(v, 2048)); return ['http:', 'https:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
export function validISBN(value: string): string | null {
  const s = value.replace(/[-\s]/g, '').toUpperCase();
  if (/^\d{9}[\dX]$/.test(s) && [...s].reduce((n,c,i) => n + (c === 'X' ? 10 : Number(c)) * (10-i), 0) % 11 === 0) return s;
  if (/^97[89]\d{10}$/.test(s) && [...s].reduce((n,c,i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0) return s;
  return null;
}
export function bookTarget(value: string): { source: string; id: string } | null {
  try {
    const u = new URL(value), h = u.hostname.toLowerCase().replace(/^www\./, '');
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    if (h === 'anilist.co') {
      const id = u.pathname.match(/^\/manga\/(\d+)(?:\/|$)/)?.[1];
      if (id && Number.isSafeInteger(Number(id)) && Number(id) > 0) return {source:'anilist',id};
    }
    if (h === 'fable.co' && /^\/book\/[^/]+/.test(u.pathname)) return {source:'jsonld',id:u.href};
    if (h === 'openlibrary.org') {
      const m = u.pathname.match(/^\/(works|books)\/(OL\d+[WM])(?:\/|$)/);
      if (m && ((m[1] === 'works' && m[2].endsWith('W')) || (m[1] === 'books' && m[2].endsWith('M')))) return { source: 'openlibrary', id: `/${m[1]}/${m[2]}` };
      const isbn = u.pathname.match(/^\/isbn\/([^/]+)/)?.[1];
      if (isbn && validISBN(isbn)) return { source: 'isbn', id: validISBN(isbn)! };
    }
    if (['books.google.com', 'books.google.co.uk'].includes(h) && u.pathname.startsWith('/books') && /^[\w-]{4,80}$/.test(u.searchParams.get('id') || '')) return { source: 'google', id: u.searchParams.get('id')! };
    if (h === 'goodreads.com' && /^\/book\/show\/\d+/.test(u.pathname)) return { source: 'jsonld', id: u.href };
    if (/^amazon\.(com|co\.uk|es|de|fr|it|ca|com\.au)$/.test(h)) {
      const code = u.pathname.match(/\/(?:dp|gp\/product)\/([\dX]{10})(?:\/|$)/i)?.[1];
      if (code && validISBN(code)) return { source: 'isbn', id: validISBN(code)! };
    }
  } catch {}
  return null;
}
export function normalizeBook(value: any): Book | null {
  if (!value || typeof value !== 'object' || !text(value.title) || !bookHttpURL(value.url)) return null;
  const strings = (v: any) => Array.isArray(v) ? v.map((s: any) => text(s)).filter(Boolean).slice(0,10) : [];
  const pages = Number(value.pages);
  const externalIds: Record<string,string> = {};
  for (const service of ['anilist','goodreads','fable']) {
    const id = text(value.externalIds?.[service], 100);
    if (/^[A-Za-z0-9-]+$/.test(id)) externalIds[service] = id;
  }
  const sourceURL = new URL(bookHttpURL(value.url));
  const host=sourceURL.hostname.replace(/^www\./,'');
  if(host==='goodreads.com') { const id=sourceURL.pathname.match(/^\/book\/show\/(\d+)/)?.[1]; if(id)externalIds.goodreads=id; }
  if(host==='anilist.co') { const id=sourceURL.pathname.match(/^\/manga\/(\d+)/)?.[1]; if(id)externalIds.anilist=id; }
  const count = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0 ? Number(v) : null;
  return { kind: value.kind === 'manga' || strings(value.subjects).some((s:string) => /^manga$/i.test(s)) ? 'manga':'book', externalIds, chapters:count(value.chapters), volumes:count(value.volumes), id: text(value.id), source: ['openlibrary','google','jsonld','anilist'].includes(value.source) ? value.source : 'jsonld', url: bookHttpURL(value.url), title: text(value.title), authors: strings(value.authors), description: text(value.description, 6000), cover: bookHttpURL(value.cover), published: text(value.published), publisher: text(value.publisher), isbn: validISBN(text(value.isbn)) || '', pages: Number.isInteger(pages) && pages > 0 && pages < 100000 ? pages : null, subjects: strings(value.subjects) };
}
export function openLibraryBook(raw: any, id: string, authors: string[] = []): Book | null {
  return normalizeBook({ id, source: 'openlibrary', url: `https://openlibrary.org${id}`, title: raw.title,
    authors, description: typeof raw.description === 'string' ? raw.description : raw.description?.value,
    cover: Number(raw.covers?.[0]) > 0 ? `https://covers.openlibrary.org/b/id/${raw.covers[0]}-L.jpg` : '',
    published: raw.publish_date || raw.first_publish_date, publisher: raw.publishers?.[0], isbn: raw.isbn_13?.[0] || raw.isbn_10?.[0], pages: raw.number_of_pages, subjects: raw.subjects });
}
export function applyBook(row: { get(k: string): any; set(k: string, v: any): unknown }, book: Book) {
  row.set('type','book'); row.set('subType',book.kind === 'manga' ? ['book','manga'] : ['book']); row.set('book',book);
  if (!row.get('siteTitle')) row.set('siteTitle', book.title);
  if (!row.get('siteDescription')) row.set('siteDescription', book.description);
  if (book.cover) row.set('OGImage',book.cover);
  if (!row.get('siteAuthor')) row.set('siteAuthor',book.authors.join(', '));
}
