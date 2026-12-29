/**
 * Article extraction shared by every path that needs a page's readable body.
 *
 * The pipeline used to trust `isProbablyReaderable` as a gate and, when it said
 * no, fell back to `document.body.textContent`. That fallback is what produced
 * bookmarks whose reader body started with `Skip to content {"props":{...}}` —
 * `textContent` walks into `<script type="application/json">` payloads, which
 * modern React/Next/GitHub pages embed by the hundreds of KB. This module fixes
 * both halves: Readability always gets a try, and the fallback reads from a DOM
 * that has been stripped of non-content nodes first.
 */

import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability, isProbablyReaderable } from '@mozilla/readability';
import { decodeHTML, decodeHTMLAttribute } from 'entities';
import { sanitizeArticleHtml } from './articleHtml';
import { boundMarkup, jsonLdBlocks, walkMarkup } from './markupScan';

const virtualConsole = new VirtualConsole();
virtualConsole.on('error', () => { });

/**
 * Headers a real browser sends. Without a User-Agent a meaningful share of
 * sites answer a bare fetch with a 403, a bot-check page or a stripped-down
 * variant — all of which parse fine and extract into a useless "article".
 */
export const BROWSER_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Upgrade-Insecure-Requests': '1'
};

/** Elements that never carry article text — dropped before any extraction. */
const NON_CONTENT_TAGS = [
    'script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed',
    'svg', 'canvas', 'form', 'button', 'select', 'textarea'
];

/** Page furniture — dropped only in the fallback, Readability scores it itself. */
const BOILERPLATE_SELECTORS = [
    'nav', 'header', 'footer', 'aside',
    '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
    '[role="search"]', '[role="complementary"]', '[aria-hidden="true"]',
    '.nav', '.navbar', '.menu', '.sidebar', '.footer', '.header',
    '.cookie', '.cookie-banner', '.newsletter', '.advertisement', '.ads'
];

/** Containers that usually hold the real content, best guess first. */
const MAIN_SELECTORS = [
    'article', 'main', '[role="main"]', '#content', '.content',
    '#main-content', '.post-content', '.entry-content', '.markdown-body'
];

/** Blocks kept in the simplified HTML we store for the reader views. */
const BLOCK_SELECTORS = 'h1, h2, h3, h4, p, li, blockquote, pre';

/** Below this a "successful" extraction is not worth storing. */
export const MIN_CONTENT_LENGTH = 200;

/**
 * Cap on the `siteBody` text column. Reader bodies are stored whole in
 * `siteBodyFile`; this is the flat copy the search index, AI summaries and TTS
 * read. Lives here because both writers — `getPageContent` and the
 * `reextract-content` migration — must agree on the column's shape, and two
 * private copies of the number drifted.
 */
export const SITE_BODY_TEXT_LIMIT = 16000;

/** The start of a run of embedded JSON/JS that leaked into text: the `{"key":` of a hydration payload. */
const JSON_BLOB_START = /\{\s{0,20}["'][^"']{1,80}["']\s{0,20}:/g;
/** Where one ends: the first brace with a gap after it. */
const JSON_BLOB_END = /\}(?=\s|$)/g;
/** Further away than this it is not the end of that run. */
const JSON_BLOB_LENGTH = 20_000;

const NO_TAGS = new Set<string>();
const NOT_TEXT = new Set(['head', 'noscript', 'script', 'style', 'svg', 'template']);
const LINE_ENDS = new Set([
    'article', 'blockquote', 'br', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'p', 'section', 'tr',
]);

/**
 * Strip HTML tags and the debris that survives tag removal. Unlike a plain
 * tag-strip this also deletes script/style/noscript bodies (whose *contents*
 * are not tags and therefore survive a naive `<[^>]+>` replace) and any JSON
 * blob left behind.
 */
export function htmlToText(html: string, limit = 0): string {
    if (!html) return '';

    let text = '';
    walkMarkup(html, NOT_TEXT, (start, end) => { text += html.slice(start, end); }, ({ kind, name }) => {
        text += LINE_ENDS.has(name) && (kind === 'close' || name === 'br') ? '\n' : ' ';
    });

    text = decodeEntities(text);
    text = stripJsonBlobs(text);

    text = text
        .replace(/[ \t\f\v]+/g, ' ')
        .replace(/ ?\n ?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    return limit > 0 ? text.substring(0, limit) : text;
}

/** Removes hydration payloads that leaked into extracted text. */
export function stripJsonBlobs(text: string): string {
    if (!text || text.indexOf('{') === -1) return text;

    let kept = '';
    let at = 0;
    /** The next possible end. It only ever moves forward, so the text is gone through once. */
    let end = -1;
    JSON_BLOB_START.lastIndex = 0;
    for (let start; (start = JSON_BLOB_START.exec(text));) {
        if (end < JSON_BLOB_START.lastIndex) {
            JSON_BLOB_END.lastIndex = JSON_BLOB_START.lastIndex;
            const found = JSON_BLOB_END.exec(text);
            if (!found) break;
            end = found.index;
        }
        if (end - JSON_BLOB_START.lastIndex > JSON_BLOB_LENGTH) {
            JSON_BLOB_START.lastIndex = start.index + 1;
            continue;
        }
        kept += `${text.slice(at, start.index)} `;
        at = JSON_BLOB_START.lastIndex = end + 1;
    }
    return (kept + text.slice(at)).replace(/\s{2,}/g, ' ');
}

/**
 * One pass with a complete decoder (named, decimal, hex). The old chain of
 * replaces missed `&rsquo;`/`&#x2019;` and, by doing `&amp;` first, decoded
 * `&amp;lt;` twice.
 */
function decodeEntities(text: string): string {
    return decodeHTML(text).replace(/\u00a0/g, ' ');
}

/**
 * Reads the text of many elements that can be inside each other, where the innermost text is read again
 * for each of them. Once that adds up to more than any page needs, the rest read as empty.
 */
function textReader(): (element: any) => string {
    let left = 20_000_000;
    const until = Date.now() + 2_000;
    return (element) => {
        if (left <= 0 || Date.now() > until) return '';
        const text = element.textContent || '';
        left -= text.length;
        return text;
    };
}

/**
 * The page as metascraper gets it: bounded for the parser it uses, and without `ld+json` blocks that do not
 * parse, which make it give up on the whole page.
 */
export function pageForScraper(html: string): string {
    const page = boundMarkup(html, MAX_EXTRACT_HTML_CHARS);
    const kept: string[] = [];
    let from = 0;
    for (const { start, end, json, closed } of jsonLdBlocks(page)) {
        try {
            JSON.parse(json);
            if (closed) continue;
        } catch { /* dropped below */ }
        kept.push(page.slice(from, start));
        from = end;
    }
    kept.push(page.slice(from));
    return kept.join('');
}

/** Longer than Readability needs for a very long article (a 2 MB Wikipedia page takes about four seconds). */
const READABILITY_MS = 8_000;

/**
 * Makes Readability give up when it takes too long, which the caller handles like a page it cannot read.
 * What it costs depends on the shape of a page more than on its size. Every loop in it goes through one of
 * its own methods.
 */
function withDeadline(reader: any): Readability {
    const until = Date.now() + READABILITY_MS;
    const check = () => { if (Date.now() > until) throw new Error('Readability took too long'); };
    reader.log = check;
    for (const name of Object.getOwnPropertyNames(Readability.prototype)) {
        const method = reader[name];
        if (!name.startsWith('_') || typeof method !== 'function') continue;
        reader[name] = function (...args: any[]) {
            check();
            return method.apply(this, args);
        };
    }
    return reader;
}

/** Seven thousand elements side by side in one parent. The next largest thing seen on a real page is a tenth of that. */
const MAX_BREADTH = 50_000_000;

/**
 * Whether the page has more elements side by side than Readability can move around in reasonable time.
 * The fallbacks only read them.
 */
function isTooWide(document: any): boolean {
    // Counted from below: asking a parent for its children makes jsdom keep that list up to date from then on.
    const children = new Map<any, number>();
    for (const { parentNode } of document.querySelectorAll('*')) children.set(parentNode, (children.get(parentNode) || 0) + 1);
    let breadth = 0;
    for (const count of children.values()) breadth += count ** 2;
    return breadth > MAX_BREADTH;
}

/** Deletes every element matching `selectors` from a document/element. */
function removeAll(root: any, selectors: string[]) {
    try {
        root.querySelectorAll(selectors.join(', ')).forEach((el: any) => el.remove());
    } catch {
        // Not worth losing the page over.
    }
}

/**
 * Builds a small, predictable HTML document from a DOM subtree: only the block
 * elements the readers know how to render, with attributes dropped. Both the
 * web reader (`v-html`) and the native `ReaderHTMLParser` consume this subset.
 */
function simplifyToHtml(root: any, document: any): string {
    const parts: string[] = [];
    const seen = new Set<string>();
    const textOf = textReader();

    root.querySelectorAll(BLOCK_SELECTORS).forEach((el: any) => {
        // Skip a block nested in another block we already emitted.
        if (el.tagName.toLowerCase() !== 'li' && el.closest('li')) return;

        const text = textOf(el).replace(/\s+/g, ' ').trim();
        if (!text || text.length < 2) return;

        const key = `${el.tagName}:${text}`;
        if (seen.has(key)) return;
        seen.add(key);

        const tag = el.tagName.toLowerCase();
        const safeTag = ['h1', 'h2', 'h3', 'h4', 'li', 'blockquote', 'pre'].includes(tag) ? tag : 'p';
        parts.push(`<${safeTag}>${escapeHtml(text)}</${safeTag}>`);
    });

    // Containers built entirely from <div>/<span> match no block selector. Their
    // text is still the article, so split it into paragraphs rather than
    // returning nothing and letting the caller fall further down the chain.
    if (parts.length === 0) {
        const raw = (root.textContent || '').replace(/[ \t]+/g, ' ').trim();
        for (const chunk of raw.split(/\n\s*\n|(?<=\.)\s{2,}/)) {
            const text = chunk.replace(/\s+/g, ' ').trim();
            if (text.length > 1) parts.push(`<p>${escapeHtml(text)}</p>`);
        }
    }

    // Images are the one inline element worth keeping — both readers show them.
    root.querySelectorAll('img[src]').forEach((img: any) => {
        const src = img.getAttribute('src');
        if (!src || src.startsWith('data:')) return;
        try {
            const absolute = new (document.defaultView.URL)(src, document.baseURI).href;
            if (seen.has(absolute) || !/^https?:/.test(absolute)) return;
            seen.add(absolute);
            parts.push(`<img src="${escapeHtml(absolute)}" />`);
        } catch {
            // Relative URL we cannot resolve — not worth storing.
        }
    });

    return parts.join('\n');
}

/** `[Image: optional caption https://…]` — a whole line, as JSON-LD bodies write it. */
const IMAGE_MARKER = /^\[Image: ?(.*?) ?(https?:\/\/[^\s\]]+) ?\]$/i;
/** Longer than any caption with its address. */
const IMAGE_MARKER_LENGTH = 3_000;

export function parseImageMarker(line: string): { caption: string; url: string } | null {
    if (line.length > IMAGE_MARKER_LENGTH) return null;
    const match = line.replace(/\s+/g, ' ').trim().match(IMAGE_MARKER);
    if (!match) return null;
    try {
        return { caption: match[1].trim(), url: new URL(match[2]).href };
    } catch {
        return null;
    }
}

function imageFigureHtml(url: string, caption: string): string {
    const figcaption = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : '';
    return `<figure><img src="${escapeHtml(url)}" alt="${escapeHtml(caption)}" />${figcaption}</figure>`;
}

function escapeHtml(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Removes exact duplicate blocks and images from a content subtree. Responsive
 * markup (mobile/desktop variants, a hero image repeated in the body) survives
 * Readability's own scoring since JSDOM never computes `display:none`.
 */
function dedupeContent(root: any, document: any) {
    const seen = new Set<string>();
    const textOf = textReader();

    root.querySelectorAll(`${BLOCK_SELECTORS}, img[src]`).forEach((el: any) => {
        const tag = el.tagName.toLowerCase();
        let key: string;

        if (tag === 'img') {
            const src = el.getAttribute('src');
            if (!src) return;
            try {
                key = `img:${new (document.defaultView.URL)(src, document.baseURI).href}`;
            } catch {
                return;
            }
        } else {
            const text = textOf(el).replace(/\s+/g, ' ').trim();
            if (!text) return;
            key = `${tag}:${text}`;
        }

        if (seen.has(key)) el.remove();
        else seen.add(key);
    });
}

/**
 * Pulls `articleBody` out of the page's JSON-LD. Publishers embed the full
 * article there for search engines even when the DOM shows a paywall teaser or
 * lazy-loads the body, so it survives walls that beat every DOM strategy.
 */
function findJsonLdArticle(document: any): { body: string; title: string | null; byline: string | null } | null {
    for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]')) as any[]) {
        let data: any;
        try { data = JSON.parse(script.textContent || ''); } catch { continue; }

        // Walk every nested object: articles hide under @graph, mainEntity, etc.
        const stack = [data];
        while (stack.length) {
            const node = stack.pop();
            if (!node || typeof node !== 'object') continue;
            if (!Array.isArray(node) && typeof node.articleBody === 'string' && node.articleBody.trim()) {
                const author = node.author;
                const byline = typeof author === 'string' ? author
                    : Array.isArray(author) ? author.map((a: any) => a?.name).filter(Boolean).join(', ')
                    : author?.name || null;
                return { body: node.articleBody, title: node.headline || node.name || null, byline: byline || null };
            }
            for (const value of Object.values(node)) stack.push(value);
        }
    }
    return null;
}

/** Resolves the page's `<link rel="amphtml">`, if any. AMP pages are static and rarely walled. */
export function findAmpUrl(html: string, baseUrl: string): string | null {
    const href = linkTags(html).find((link) => link.get('rel')?.toLowerCase() === 'amphtml')?.get('href');
    if (!href) return null;
    try {
        const url = new URL(decodeHTMLAttribute(href), baseUrl);
        return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

/** The attributes, as written, of every `<link>` in a page's markup. */
export function linkTags(html: string | null | undefined): Map<string, string>[] {
    const found: Map<string, string>[] = [];
    if (html) walkMarkup(html, NO_TAGS, () => { }, (tag) => { if (tag.name === 'link' && tag.kind === 'open') found.push(tag.attributes); });
    return found;
}

/** Picks the densest plausible content container, falling back to `<body>`. */
function pickMainElement(document: any) {
    let best: any = null;
    let bestLength = 0;
    const textOf = textReader();

    for (const selector of MAIN_SELECTORS) {
        let candidates: any[] = [];
        try {
            candidates = Array.from(document.querySelectorAll(selector));
        } catch {
            continue;
        }
        for (const candidate of candidates) {
            const length = textOf(candidate).trim().length;
            if (length > bestLength) {
                best = candidate;
                bestLength = length;
            }
        }
    }

    return bestLength >= MIN_CONTENT_LENGTH ? best : document.body;
}

export interface ExtractedContent {
    /** Simplified article HTML — the block subset both readers render. */
    html: string;
    /** Plain text of the same content. */
    text: string;
    /** Article title Readability found, when it ran successfully. */
    title?: string | null;
    byline?: string | null;
    excerpt?: string | null;
    /** How the content was obtained, for logging and debugging. */
    strategy: 'json-ld' | 'readability' | 'main-element' | 'body' | 'metadata' | 'none';
    /** What `isProbablyReaderable` thought — reported, no longer a gate. */
    isReadable: boolean;
}

/**
 * Extracts the readable body of an HTML document.
 *
 * Order of attempts:
 *  1. Readability — always tried, regardless of `isProbablyReaderable`.
 *  2. The densest `<article>`/`<main>`/content container, cleaned.
 *  3. `<body>`, cleaned of scripts and page furniture.
 *  4. The page's own meta description, so something honest is stored.
 *
 * A strategy that clears `MIN_CONTENT_LENGTH` wins immediately. Short results
 * are not thrown away — the longest one is kept as a candidate, so a genuinely
 * brief page still gets its real text instead of nothing.
 */
/** The most HTML extractContent parses (characters). */
const MAX_EXTRACT_HTML_CHARS = 3_000_000;

export function extractContent(html: string, url: string): ExtractedContent {
    const empty: ExtractedContent = {
        html: '', text: '', title: null, byline: null, excerpt: null,
        strategy: 'none', isReadable: false
    };

    if (!html) return empty;

    // jsdom on a multi-megabyte page blocks this process (every request on the
    // replica) for seconds, and its memory grows with the input and with how
    // deeply it nests. Article text is in the first few megabytes of any real page.
    html = boundMarkup(html, MAX_EXTRACT_HTML_CHARS);

    let dom: JSDOM;
    try {
        dom = new JSDOM(html, { url, virtualConsole });
    } catch (error) {
        console.error('[extractContent] Could not parse HTML:', (error as Error).message);
        return empty;
    }

    // The window is closed whichever way this returns: it was never closed,
    // so every extraction left its document, timers and listeners to the GC.
    try {
    const document = dom.window.document;

    // Read metadata before anything mutates the DOM — the last-resort branch
    // below needs it, and by then the stripping has already run.
    const metaDescription = (
        document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
        document.querySelector('meta[name="description"]')?.getAttribute('content') ||
        ''
    ).trim();
    const docTitle = (document.title || '').trim() || null;

    // Best short result seen so far — used only if no strategy clears the bar.
    let best: ExtractedContent = { ...empty };

    let isReadable = false;
    try {
        isReadable = isProbablyReaderable(document, { minScore: 15, minContentLength: 40 });
    } catch {
        // Heuristic only — never a reason to stop.
    }

    // 0. JSON-LD articleBody. Read before any stripping — it lives in a
    //    <script>. Not returned outright: Readability keeps images and
    //    structure, so when both clear the bar the longer text wins.
    let jsonLd: ExtractedContent | null = null;
    const ld = findJsonLdArticle(document);
    if (ld) {
        const lines = ld.body.replace(/\r/g, '').split(/\n+/)
            .map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
        // Some publishers (The Verge, Vox) inline their figures as
        // `[Image: caption https://…]` lines. Render those as images and keep
        // them out of the text that summaries, search and TTS read.
        const paragraphs = lines.filter(line => !parseImageMarker(line));
        jsonLd = {
            html: lines.map(line => {
                const image = parseImageMarker(line);
                return image ? imageFigureHtml(image.url, image.caption) : `<p>${escapeHtml(line)}</p>`;
            }).join('\n'),
            text: paragraphs.join('\n'),
            title: ld.title || docTitle,
            byline: ld.byline,
            excerpt: null,
            strategy: 'json-ld',
            isReadable
        };
        if (jsonLd.text.length > best.text.length) best = jsonLd;
    }

    // 1. Readability. Runs even when the heuristic said no: it is tuned for
    //    news articles and rejects perfectly readable docs, READMEs and
    //    documentation pages that users bookmark constantly.
    try {
        if (isTooWide(document)) throw new Error('too many elements side by side');
        const clone = document.cloneNode(true) as any;
        removeAll(clone, NON_CONTENT_TAGS);

        const article = withDeadline(new Readability(clone, {
            charThreshold: 20,
            classesToPreserve: [],
            debug: false
        })).parse();

        if (article?.content) {
            const container = document.createElement('div');
            container.innerHTML = article.content;
            dedupeContent(container, document);
            const cleanHtml = sanitizeArticleHtml(container.innerHTML, { base: document.baseURI, inputLimit: MAX_EXTRACT_HTML_CHARS });

            const text = htmlToText(cleanHtml);
            const candidate: ExtractedContent = {
                html: cleanHtml,
                text,
                title: article.title || null,
                byline: article.byline || null,
                excerpt: article.excerpt || null,
                strategy: 'readability',
                isReadable
            };
            if (text.length >= MIN_CONTENT_LENGTH) {
                return jsonLd && jsonLd.text.length > text.length ? jsonLd : candidate;
            }
            if (text.length > best.text.length) best = candidate;
        }
    } catch (error) {
        console.error('[extractContent] Readability failed:', (error as Error).message);
    }

    if (jsonLd && jsonLd.text.length >= MIN_CONTENT_LENGTH) return jsonLd;

    // 2 & 3. DOM fallback. Strip the non-content nodes *first* — this is the
    //        step whose absence produced the `{"props":…}` reader bodies.
    try {
        removeAll(document, NON_CONTENT_TAGS);

        const main = pickMainElement(document);
        if (main) {
            const usingMain = main !== document.body;
            if (!usingMain) removeAll(document, BOILERPLATE_SELECTORS);

            const simplified = simplifyToHtml(main, document);
            const text = htmlToText(simplified || main.innerHTML || '');

            const candidate: ExtractedContent = {
                html: simplified,
                text,
                title: docTitle,
                byline: null,
                excerpt: null,
                strategy: usingMain ? 'main-element' : 'body',
                isReadable
            };
            if (text.length >= MIN_CONTENT_LENGTH) return candidate;
            if (text.length > best.text.length) best = candidate;
        }
    } catch (error) {
        console.error('[extractContent] DOM fallback failed:', (error as Error).message);
    }

    // 4. Nothing readable on the page (a login wall, an app shell, a media
    //    page). Storing the description beats storing a wall of script JSON.
    // A short but real extraction beats the description; the description beats
    // nothing at all.
    if (best.text.length > 0 && best.text.length >= metaDescription.length) {
        return { ...best, isReadable };
    }

    if (metaDescription) {
        return {
            html: `<p>${escapeHtml(metaDescription)}</p>`,
            text: metaDescription,
            title: docTitle,
            byline: null,
            excerpt: null,
            strategy: 'metadata',
            isReadable
        };
    }

    return { ...best, isReadable };
    } finally {
        try { dom.window.close(); } catch { /* already gone */ }
    }
}

/**
 * Recognises a reader body produced by the old `body.textContent` fallback.
 *
 * Used by the re-extraction migration to pick out affected rows instead of
 * re-fetching every bookmark in the database. Deliberately conservative: a
 * false negative just leaves a row for a later pass, while a false positive
 * spends a page fetch and rewrites a body that was already fine.
 */
export function looksLikeBadExtraction(siteBody: string | null | undefined): {
    bad: boolean;
    reason: string | null;
} {
    if (!siteBody || typeof siteBody !== 'string') return { bad: false, reason: null };

    const text = siteBody.trim();
    if (!text) return { bad: false, reason: null };

    // A hydration payload: a quoted key immediately inside a brace. This is the
    // signature of the old fallback and never appears in Readability output,
    // which keeps JSON samples inside <code>/<pre> markup.
    const payload = /\{\s*["'][a-zA-Z_$@][^"']{0,60}["']\s*:/.test(text);
    if (payload) return { bad: true, reason: 'hydration-payload' };

    // Inline script leftovers.
    if (/\bwindow\.__|__NEXT_DATA__|__NUXT__|\bdataLayer\.push\(/.test(text)) {
        return { bad: true, reason: 'inline-script' };
    }

    // CSS that got swept in with the text.
    if (/\{[^{}]{0,120}(display|font-size|margin|padding|color)\s*:\s*[^;{}]+;/.test(text)) {
        return { bad: true, reason: 'inline-css' };
    }

    // The old fallback collapsed *all* whitespace, so a long body with no line
    // break at all is a strong tell — real extractions keep paragraph breaks.
    if (text.length > 1500 && !text.includes('\n')) {
        return { bad: true, reason: 'no-paragraph-breaks' };
    }

    return { bad: false, reason: null };
}
