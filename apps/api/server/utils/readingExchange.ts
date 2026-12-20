import { normalizeBook, validISBN, type Book } from "./book";
import { readingState, type ReadingState } from "./readingState";
export function csvRows(text: string): string[][] {
  if (Buffer.byteLength(text) > 2_000_000)
    throw new Error("CSV must be smaller than 2 MB.");
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (quoted || !field) quoted = !quoted;
      else field += c;
    } else if (c === "," && !quoted) {
      row.push(field);
      field = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (quoted) throw new Error("CSV has an unclosed quoted field.");
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}
const shelfToState: Record<string, string> = {
  "to-read": "PLANNING",
  "want-to-read": "PLANNING",
  "currently-reading": "CURRENT",
  reading: "CURRENT",
  read: "COMPLETED",
  paused: "PAUSED",
  "did-not-finish": "DROPPED",
  dropped: "DROPPED",
  rereading: "REPEATING",
};
const toShelf: Record<string, string> = {
  PLANNING: "to-read",
  CURRENT: "currently-reading",
  COMPLETED: "read",
  PAUSED: "paused",
  DROPPED: "did-not-finish",
  REPEATING: "rereading",
};
export interface ReadingImport {
  book: Book;
  reading: ReadingState;
}
export function readingCSV(
  text: string,
  provider: "goodreads" | "fable",
): { items: ReadingImport[]; skipped: number } {
  const rows = csvRows(text.replace(/^\uFEFF/, ""));
  if (!rows.length) return { items: [], skipped: 0 };
  const header = rows
    .shift()!
    .map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ""));
  if (!header.includes("title")) throw new Error("CSV needs a Title column.");
  if (rows.length > 500)
    throw new Error("Import at most 500 entries per file.");
  const items: ReadingImport[] = [],
    seen = new Set<string>();
  let skipped = 0;
  for (const row of rows) {
    const value = (...keys: string[]) => {
      for (const key of keys) {
        const i = header.indexOf(key);
        if (i >= 0 && row[i]) return row[i].trim();
      }
      return "";
    };
    const title = value("title"),
      rawIsbn = value("isbn13", "isbn").replace(/^="?/, "").replace(/"$/, "");
    const isbn = validISBN(rawIsbn) || "",
      id = value("bookid", "goodreadsid", "fableid"),
      externalIds: Record<string, string> = {};
    let url = value("url", "bookurl");
    if (provider === "goodreads" && /^\d+$/.test(id)) {
      externalIds.goodreads = id;
      url = `https://www.goodreads.com/book/show/${id}`;
    }
    if (provider === "fable" && /^[\w-]+$/.test(id)) externalIds.fable = id;
    if (!url && isbn) url = `https://openlibrary.org/isbn/${isbn}`;
    const book = normalizeBook({
      id: id || isbn,
      source: "jsonld",
      kind:
        value("format", "kind").toLowerCase() === "manga" ? "manga" : "book",
      url,
      title,
      authors: [value("author")].filter(Boolean),
      isbn,
      externalIds,
    });
    if (!book || seen.has(book.url)) {
      skipped++;
      continue;
    }
    seen.add(book.url);
    const rawScore = Number(value("myrating", "rating"));
    items.push({
      book,
      reading: readingState({
        status:
          shelfToState[
            value("exclusiveshelf", "status", "shelf")
              .toLowerCase()
              .replace(/[ _]+/g, "-")
          ] || "PLANNING",
        progress: Number(value("progress", "pagesread", "chaptersread")),
        volumes: Number(value("volumesread")),
        score: Number.isFinite(rawScore) ? rawScore * 2 : 0,
      }),
    });
  }
  return { items, skipped };
}
export function readingExport(rows: { book: Book; reading?: any }[]): string {
  // Prefix potentially executable spreadsheet cells; quotes alone do not prevent formulas.
  const cell = (value: any) => {
    let s = String(value ?? "");
    if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const out: any[][] = [
    [
      "Book Id",
      "Title",
      "Author",
      "ISBN13",
      "My Rating",
      "Exclusive Shelf",
      "URL",
      "Format",
      "Progress",
      "Volumes Read",
    ],
  ];
  for (const row of rows) {
    const state = readingState(row.reading);
    out.push([
      row.book.externalIds?.goodreads || "",
      row.book.title,
      row.book.authors.join(", "),
      row.book.isbn,
      state.score / 2,
      toShelf[state.status],
      row.book.url,
      row.book.kind || "book",
      state.progress,
      state.volumes,
    ]);
  }
  return out.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
export function readingIdentity(book: Book): string[] {
  return [
    book.url,
    ...(book.isbn ? [`isbn:${book.isbn}`] : []),
    ...Object.entries(book.externalIds || {}).map(
      ([provider, id]) => `${provider}:${id}`,
    ),
  ];
}
