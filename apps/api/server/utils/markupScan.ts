/**
 * Reading HTML from outside without building a document from it: no recursion, and time and memory that
 * follow the length of the input whatever is in it.
 *
 * `walkMarkup` is for our own use of markup: `articleHtml.ts` cleans it, `htmlToText` takes the text out.
 * `boundMarkup` goes in front of the real parsers (jsdom, cheerio). What those need for a page follows its
 * nesting, not its size, so a page is cut where its nesting stops being that of a page.
 */

const words = (text: string) => new Set(text.split(' '));

export interface ScannedTag {
    kind: 'open' | 'close';
    name: string;
    /** As written, entities included. Only the first of a name counts, as in a browser. */
    attributes: Map<string, string>;
    /** Written as `<name />`. Only means something in a drawing or a formula. */
    selfClosing: boolean;
    /** Where it starts and where what follows it starts. */
    start: number;
    end: number;
}

const NAME = /<(\/?)([a-z][^\t\n\f\r />]*)/iy;
const GAP = /[\t\n\f\r /]*/y;
const ATTRIBUTE = /[^\t\n\f\r />][^\t\n\f\r />=]*/y;
const EQUALS = /[\t\n\f\r ]*=[\t\n\f\r ]*/y;
const BARE_VALUE = /[^\t\n\f\r >]*/y;
const COMMENT_END = /--!?>/g;
const MAX_ATTRIBUTES = 100;

/** Elements whose content is text up to their own closing tag, whatever is in it. */
const RAW_TEXT = words('iframe noembed noframes plaintext script style textarea title xmp');

function match(pattern: RegExp, html: string, at: number): RegExpExecArray | null {
    pattern.lastIndex = at;
    return pattern.exec(html);
}

/**
 * The first tag at or after `from`; comments, doctypes and processing instructions are passed over, and
 * `onText` gets the stretches of text before it. Null when there is no further tag: one that is never
 * finished takes the rest of the input with it, as it does in a browser.
 */
function nextTag(html: string, from: number, onText?: (start: number, end: number) => void): ScannedTag | null {
    let at = from;
    let textStart = from;
    for (;;) {
        const start = html.indexOf('<', at);
        if (start < 0) {
            onText?.(textStart, html.length);
            return null;
        }
        const next = html[start + 1];
        if (next === '!' || next === '?' || (next === '/' && !/[a-z]/i.test(html[start + 2] || ''))) {
            onText?.(textStart, start);
            let end: number;
            if (html.startsWith('<!--', start)) {
                end = match(COMMENT_END, html, start + 2) ? COMMENT_END.lastIndex : 0;
            } else {
                end = html.indexOf('>', start) + 1;
            }
            if (!end) return null;
            at = textStart = end;
            continue;
        }
        const named = match(NAME, html, start);
        if (!named) {
            at = start + 1; // a "<" that opens nothing is text
            continue;
        }
        onText?.(textStart, start);
        return finishTag(html, start, named);
    }
}

function finishTag(html: string, start: number, [opening, slash, rawName]: RegExpExecArray): ScannedTag | null {
    const attributes = new Map<string, string>();
    let at = start + opening.length;
    for (;;) {
        at += match(GAP, html, at)![0].length;
        if (at >= html.length) return null;
        if (html[at] === '>') {
            return {
                kind: slash ? 'close' : 'open', name: rawName.toLowerCase(), attributes, selfClosing: html[at - 1] === '/', start, end: at + 1,
            };
        }
        const name = match(ATTRIBUTE, html, at)![0];
        at += name.length;
        let value = '';
        const equals = match(EQUALS, html, at);
        if (equals) {
            at += equals[0].length;
            const quote = html[at];
            if (quote === '"' || quote === "'") {
                const close = html.indexOf(quote, at + 1);
                if (close < 0) return null;
                value = html.slice(at + 1, close);
                at = close + 1;
            } else {
                value = match(BARE_VALUE, html, at)![0];
                at += value.length;
            }
        }
        const key = name.toLowerCase();
        if (attributes.size < MAX_ATTRIBUTES && !attributes.has(key)) attributes.set(key, value);
    }
}

const rawEnds = new Map<string, RegExp>();

/** Where the content of a raw text element that opened just before `from` ends, or -1 for any other element. */
function rawTextEnd(html: string, name: string, from: number): number {
    if (!RAW_TEXT.has(name)) return -1;
    if (name === 'plaintext') return html.length;
    let end = rawEnds.get(name);
    if (!end) rawEnds.set(name, end = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi'));
    return match(end, html, from)?.index ?? html.length;
}

/**
 * Goes through the text and the tags of `html`, without what is inside a raw text element (script, style)
 * or inside one of `dropped`. An element of `dropped` that is never closed only loses its tag. `onTag`
 * returns false to stop.
 */
export function walkMarkup(
    html: string,
    dropped: Set<string>,
    onText: (start: number, end: number) => void,
    onTag: (tag: ScannedTag) => boolean | void
): void {
    /** What is being dropped, how often it opened inside itself, and where to go back to if it never ends. */
    let dropping: { name: string; depth: number; from: number } | null = null;
    const neverEnds = new Set<string>();
    const visibleText = (start: number, end: number) => { if (!dropping && end > start) onText(start, end); };

    let at = 0;
    for (;;) {
        const tag = nextTag(html, at, visibleText);
        if (!tag) {
            if (!dropping) return;
            neverEnds.add(dropping.name);
            at = dropping.from;
            dropping = null;
            continue;
        }
        const { name } = tag;
        const opens = tag.kind === 'open';
        // <iframe /> is how XHTML writes an empty one.
        const rawEnd = opens && !(name === 'iframe' && tag.selfClosing) ? rawTextEnd(html, name, tag.end) : -1;
        at = Math.max(tag.end, rawEnd);

        if (dropping) {
            if (name === dropping.name) dropping.depth += opens ? 1 : -1;
            if (!dropping.depth) dropping = null;
        } else if (opens && dropped.has(name)) {
            if (!neverEnds.has(name)) dropping = { name, depth: 1, from: at };
        } else if (onTag(tag) === false) {
            return;
        }
    }
}

// ─── Nesting ─────────────────────────────────────────────────────────────────

// Of 25 well-known pages, some of 2 MB, none has more than 17,000 elements, nests deeper than 26, or comes to more
// than 243,000 for MAX_WORK and 5,000 for MAX_REPEATED.
const MAX_ELEMENTS = 60_000;
/** Browsers stop nesting at 512. */
const MAX_OPEN = 500;
/** Elements times how deep each one is, which is what building the tree and reading an article out of it cost. */
const MAX_WORK = 500_000;
/** Text costs by its depth too, but this many characters of it no more than an element. */
const TEXT_PER_ELEMENT = 600;
/** Elements a parser adds on its own, to repeat formatting that was left open in an earlier block. */
const MAX_REPEATED = 50_000;

const VOID = words('area base basefont bgsound br col embed frame hr img input keygen link meta param source track wbr');
/** Outside a table a parser passes over these, inside one there is one of each. */
const STRUCTURE = words('body caption colgroup head html tbody td tfoot th thead tr');
const CELLS = words('caption td th');
/** A new one ends the one before it, unless a block other than these stands in between. */
const ITEMS = new Map([['li', ['li']], ['dd', ['dd', 'dt']], ['dt', ['dd', 'dt']]]);
const ITEM_FILLING = words('address div p');
/** Left open when its block closes, a parser opens it again in the next one. */
const FORMATTING = words('a b big code em font i nobr s small strike strong tt u');
/** Drawings and formulas have their own rules, up to one of these, where HTML goes on. */
const HTML_AGAIN = words('annotation-xml desc foreignobject mi mn mo ms mtext title');
/** HTML that ends a drawing or a formula it turns up in. */
const NEVER_FOREIGN = words(
    'b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p '
    + 'pre ruby s small span strong strike sub sup table tt u ul var'
);
/** A closing tag inside one of these does not reach out of it. */
const WALLS = words('applet button marquee object select table template');
/** These end at their own closing tag wherever it comes; any other element only while no block stands in between. */
const BLOCKS = words(
    'address applet article aside blockquote button center dd details dialog dir div dl dt fieldset figcaption figure footer '
    + 'form frameset h1 h2 h3 h4 h5 h6 header hgroup li listing main marquee menu nav noscript object ol p pre search section '
    + 'select summary table template ul'
);

interface OpenElement {
    name: string;
    foreign: boolean;
    /** The tag as written, for formatting. */
    key: string;
    /** For a table: what `cell` was outside it. */
    cell: number;
}

/** The page's `ld+json` blocks and where they stand. One that is never closed runs to the end of the page. */
export function jsonLdBlocks(html: string): { start: number; end: number; json: string; closed: boolean }[] {
    const blocks: { start: number; end: number; json: string; closed: boolean }[] = [];
    walkMarkup(html, new Set(), () => { }, (tag) => {
        if (tag.kind !== 'open' || tag.name !== 'script') return;
        if (!/^\s*application\/ld\+json/i.test(tag.attributes.get('type') || '')) return;
        const contentEnd = rawTextEnd(html, 'script', tag.end);
        const end = html.indexOf('>', contentEnd) + 1;
        blocks.push({ start: tag.start, end: end || html.length, json: html.slice(tag.end, contentEnd), closed: end > 0 });
    });
    return blocks;
}

/** `html` without these elements and what is in them. One that is never closed stays. */
export function withoutElements(html: string, names: string): string {
    const closing = new Map([...words(names)].map((name) => [name, new RegExp(`</${name}[\\t\\n\\f\\r />]`, 'gi')]));
    const kept: string[] = [];
    let from = 0;
    let at = 0;
    for (;;) {
        const tag = nextTag(html, at);
        if (!tag) break;
        at = tag.end;
        if (tag.kind === 'close') continue;
        const close = closing.get(tag.name);
        const end = close && match(close, html, at);
        if (end) {
            kept.push(html.slice(from, tag.start));
            from = at = html.indexOf('>', end.index) + 1 || html.length;
        } else {
            // Looked for to the end of the page, which is worth doing once.
            closing.delete(tag.name);
            at = Math.max(at, rawTextEnd(html, tag.name, at));
        }
    }
    kept.push(html.slice(from));
    return kept.join('');
}

/**
 * `html`, cut to `maxLength` and to the point where its nesting is no longer that of a page. It keeps
 * track of what a parser would hold open, and where the two could differ it counts more, never less.
 */
export function boundMarkup(html: string, maxLength = Infinity): string {
    const source = html.length > maxLength ? html.slice(0, maxLength) : html;
    const open: OpenElement[] = [];
    /** Formatting that was not closed, by how it was written: still open, or lost with its block and to be repeated. */
    const formatting = new Map<string, { name: string; open: number; lost: number }>();
    /** How many of those a parser repeats: up to three alike. */
    let active = 0;
    let elements = 0;
    let foreign = 0;
    let walls = 0;
    /** Formatting opened below this place in `open` is outside the current table cell and is not closed from inside it. */
    let cell = 0;
    let work = 0;
    let repeated = 0;
    /** A later <html> or <body> only adds its attributes to the first one, which are gone through every time. */
    let merged = 0;

    const isWall = ({ name, foreign }: OpenElement) => (foreign ? HTML_AGAIN.has(name) : WALLS.has(name));
    /** Whether the next tag is one of a drawing or a formula. */
    const inForeign = () => {
        const top = open[open.length - 1];
        return !!top?.foreign && !HTML_AGAIN.has(top.name);
    };
    const changeFormatting = (key: string, name: string, change: (entry: { open: number; lost: number }) => void) => {
        const entry = formatting.get(key) || { name, open: 0, lost: 0 };
        const before = Math.min(3, entry.open + entry.lost);
        change(entry);
        const after = entry.open + entry.lost;
        active += Math.min(3, after) - before;
        if (after) formatting.set(key, entry);
        else formatting.delete(key);
    };
    const remove = (index: number, closed: boolean) => {
        const [gone] = open.splice(index, 1);
        if (gone.name === 'svg' || gone.name === 'math') foreign--;
        if (isWall(gone)) walls--;
        if (gone.name === 'table') cell = gone.cell;
        if (gone.key) changeFormatting(gone.key, gone.name, (entry) => { entry.open--; if (!closed) entry.lost++; });
    };
    const cutTo = (length: number) => { while (open.length > length) remove(open.length - 1, false); };
    /** The open element that a closing tag ends, or -1 when a parser would pass over the tag. */
    const ends = (name: string, passesBlocks: boolean) => {
        let i = open.length - 1;
        for (; i >= 0; i--) {
            if (open[i].name === name) break;
            if (isWall(open[i]) || (!passesBlocks && BLOCKS.has(open[i].name))) { i = -1; break; }
        }
        work += (open.length - i) / 16;
        return i;
    };
    const endFormatting = (name: string) => {
        const index = ends(name, !foreign);
        if (index >= cell && index >= 0) return remove(index, true);
        if (index >= 0 || walls) return;
        for (const [key, entry] of formatting) {
            if (entry.name === name && entry.lost) return changeFormatting(key, name, (found) => { found.lost--; });
        }
    };

    let at = 0;
    for (;;) {
        const tag = nextTag(source, at);
        const textCost = open.length * ((tag ? tag.start : source.length) - at) / TEXT_PER_ELEMENT;
        if (work + textCost > MAX_WORK) return source.slice(0, at + Math.floor((MAX_WORK - work) / open.length) * TEXT_PER_ELEMENT);
        if (!tag) return source;
        work += textCost;
        at = tag.end;
        const { name } = tag;

        if (tag.kind === 'open') {
            elements++;
            work += open.length;
            if (active && !FORMATTING.has(name)) {
                work += active * (open.length + active);
                repeated += active;
            }
        }
        if (elements > MAX_ELEMENTS || open.length > MAX_OPEN || work > MAX_WORK || repeated > MAX_REPEATED) {
            return source.slice(0, tag.start);
        }

        if (tag.kind === 'close') {
            if (STRUCTURE.has(name) && !foreign) continue;
            if (FORMATTING.has(name)) {
                endFormatting(name);
                continue;
            }
            // A paragraph has already ended where a block opened in it.
            const index = ends(name, BLOCKS.has(name) && name !== 'p');
            if (index < 0) continue;
            if (name === 'form') remove(index, false); // what was opened inside it stays open
            else cutTo(index);
            continue;
        }

        if (inForeign() && NEVER_FOREIGN.has(name)) while (inForeign()) remove(open.length - 1, false);
        const drawn = inForeign() || name === 'svg' || name === 'math';
        if (drawn ? tag.selfClosing : VOID.has(name)) continue;
        if (!drawn) {
            if (STRUCTURE.has(name) && !foreign) {
                if (name === 'html' || name === 'body') work += merged += tag.attributes.size;
                if (CELLS.has(name) && walls) cell = open.length;
                continue;
            }
            const end = foreign ? -1 : rawTextEnd(source, name, at);
            if (end >= 0) {
                at = end;
                continue;
            }
            if (name === 'a') endFormatting('a');
            if (name === 'p') {
                const earlier = ends('p', false);
                if (earlier >= 0) cutTo(earlier);
            }
            if (name === 'option' && open[open.length - 1]?.name === 'option') cutTo(open.length - 1);
            const earlierItems = ITEMS.get(name);
            for (let i = open.length - 1; earlierItems && i >= 0; i--) {
                const other = open[i];
                if (earlierItems.includes(other.name)) cutTo(i);
                if (isWall(other) || (BLOCKS.has(other.name) && !ITEM_FILLING.has(other.name))) break;
                work += 1 / 16;
            }
        }
        const key = FORMATTING.has(name) && !drawn ? source.slice(tag.start, tag.end) : '';
        open.push({ name, foreign: drawn, key, cell });
        if (key) changeFormatting(key, name, (entry) => { entry.open++; });
        if (name === 'svg' || name === 'math') foreign++;
        if (isWall(open[open.length - 1])) walls++;
    }
}
