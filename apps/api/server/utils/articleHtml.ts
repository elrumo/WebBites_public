/**
 * Article markup from outside (a saved page, a feed), rewritten so that all it can be is an article.
 *
 * Nothing is copied over as it was. Only the tags and attributes named here are written out, quoted and
 * closed, and everything else is escaped text. Whatever is not named does not exist in the result:
 * script, inline handlers, styles, forms, and any address that is not http(s).
 *
 * The clients show this HTML (`v-html` in the web reader, `ReaderHTMLParser` in the native one, other
 * people's feed readers through the public feed), so every body goes through here before it is stored
 * or published. The web app keeps to the same list in `apps/web/app/utils/htmlPolicy.js`.
 *
 * It reads the markup once with `markupScan.ts` instead of building a document from it: a feed of a
 * hundred articles costs milliseconds, and no input takes longer than its length.
 */

import { decodeHTMLAttribute } from 'entities';
import { walkMarkup, type ScannedTag } from './markupScan';

/** The most markup that is read (characters). Stored feed bodies are a quarter of this. */
export const ARTICLE_INPUT_LIMIT = 256 * 1024;
/** Tags nested deeper than this are left out; what is in them stays. */
const MAX_DEPTH = 100;

const words = (text: string) => new Set(text.split(' '));

const TAGS = words(
    'a abbr address article aside audio b bdi bdo blockquote br caption center cite code col colgroup dd del '
    + 'details dfn div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i iframe img input ins kbd li '
    + 'main mark nav ol p picture pre q rp rt ruby s samp section small source span strike strong sub summary sup '
    + 'table tbody td tfoot th thead time tr tt u ul var video wbr'
);
const VOID_TAGS = words('br col hr img input source wbr');
/** These go with everything inside them. Any other tag that is not in TAGS goes and its content stays. */
const DROPPED_WHOLE = words('annotation annotation-xml canvas datalist head noscript object select svg template');

/** Formulas. Inside <math> only these and text are written, never HTML. */
const MATH_TAGS = words(
    'math menclose merror mfrac mi mmultiscripts mn mo mover mpadded mphantom mprescripts mroot mrow ms mspace msqrt '
    + 'mstyle msub msubsup msup mtable mtd mtext mtr munder munderover'
);
const MATH_TEXT = words('mi mn mo ms mtext');

/** Items and cells whose closing tag was left out: what a new one ends, inside the list or table they are in. */
const ENDS_EARLIER = new Map<string, [ended: Set<string>, within: Set<string>]>([
    ...['dd', 'dt'].map((name) => [name, [words('dd dt'), words('dl')]] as const),
    ['li', [words('li'), words('ol ul')]],
    ...['td', 'th'].map((name) => [name, [words('td th'), words('table')]] as const),
    ['tr', [words('tr td th'), words('table')]],
    ...['tbody', 'tfoot', 'thead'].map((name) => [name, [words('tbody tfoot thead tr td th'), words('table')]] as const),
] as [string, [Set<string>, Set<string>]][]);

/** Players an article may embed, by host. Any other <iframe> is dropped. */
const EMBED_HOSTS = words(
    'www.youtube.com youtube.com www.youtube-nocookie.com player.vimeo.com www.dailymotion.com geo.dailymotion.com '
    + 'open.spotify.com embed.music.apple.com embed.podcasts.apple.com w.soundcloud.com bandcamp.com player.twitch.tv '
    + 'clips.twitch.tv www.tiktok.com archive.org v.qq.com'
);

const SPAN = /^\d{1,3}$/;
const LENGTH = /^\d{1,5}(?:\.\d{1,3})?(?:%|px|em)?$/;
const NUMBER = /^-?\d{1,9}$/;
const WORD = /^[\w-]{1,40}$/;
const PHRASE = /^[^\u0000-\u001f]{1,300}$/;
const TEXT = /^[^\u0000]{0,2000}$/;
/** For attributes that are there or not. */
const PRESENT = /^/;
const FRAGMENT = /^#[\w.:%-]{1,200}$/;
const CODE_CLASS = /^(?:language|lang)-[\w+#.-]{1,40}$|^hljs[\w-]{0,40}$/;
const PICTURE_DATA = /^data:image\/(?:avif|gif|jpe?g|png|webp);base64,[a-z0-9+/=]+$/i;

/** Plain attributes and what their value has to look like. Addresses are handled in `addressesOf`. */
type Shapes = Record<string, RegExp>;
const EVERYWHERE: Shapes = { dir: WORD, id: /^[\w.:-]{1,100}$/, lang: WORD, title: TEXT };
const CELL: Shapes = { align: WORD, colspan: SPAN, rowspan: SPAN, scope: WORD };
const ATTRIBUTES: Record<string, Shapes> = {
    col: { span: SPAN },
    colgroup: { span: SPAN },
    del: { datetime: PHRASE },
    details: { open: PRESENT },
    iframe: { height: LENGTH, width: LENGTH },
    img: { alt: TEXT, height: LENGTH, sizes: PHRASE, width: LENGTH },
    ins: { datetime: PHRASE },
    li: { value: NUMBER },
    ol: { reversed: PRESENT, start: NUMBER, type: WORD },
    source: { media: PHRASE, sizes: PHRASE, type: PHRASE },
    td: CELL,
    th: CELL,
    time: { datetime: PHRASE },
    video: { height: LENGTH, width: LENGTH },
};
const MATH_ATTRIBUTES: Shapes = {
    accent: WORD, columnalign: PHRASE, columnspan: SPAN, display: WORD, displaystyle: WORD, fence: WORD,
    linethickness: LENGTH, mathvariant: WORD, rowspan: SPAN, stretchy: WORD, width: LENGTH,
};

/** Entities in text are left as they are: they can only ever stand for text. */
const escapeText = (value: string) => value.replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (value: string) => escapeText(value.replace(/&/g, '&amp;')).replace(/"/g, '&quot;');

export interface ArticleHtmlOptions {
    /** The page the markup came from: relative addresses in it are resolved against this, or dropped without it. */
    base?: string | null;
    /** The most characters to return. The result is still whole: every tag in it is closed. */
    limit?: number;
    /** The most characters to read. */
    inputLimit?: number;
}

/** `value` as an absolute address with one of the `protocols`, or null. */
function address(value: string, base: string | null | undefined, protocols = ['http:', 'https:']): string | null {
    const raw = value.trim();
    if (!raw) return null;
    try {
        const url = base ? new URL(raw, base) : new URL(raw.startsWith('//') ? `https:${raw}` : raw);
        return protocols.includes(url.protocol) ? url.href : null;
    } catch {
        return null;
    }
}

/** The candidates of a `srcset` that have an address we keep. */
function pictureSet(value: string, base: string | null | undefined): string[] {
    const kept: string[] = [];
    for (const candidate of value.split(/,\s/).slice(0, 20)) {
        const [raw, descriptor = '', ...rest] = candidate.trim().split(/\s+/);
        const url = address(raw, base);
        if (!url || url.endsWith(',') || rest.length || !/^(?:\d{1,5}(?:\.\d{1,3})?[wxh])?$/.test(descriptor)) continue;
        kept.push(descriptor ? `${url} ${descriptor}` : url);
    }
    return kept;
}

/** The address of a player we allow, always over https. */
function embedAddress(value: string): string | null {
    const url = address(value, null);
    if (!url) return null;
    const parsed = new URL(url);
    if (parsed.port || !EMBED_HOSTS.has(parsed.hostname)) return null;
    parsed.protocol = 'https:';
    return parsed.href;
}

type Attributes = [name: string, value: string][];

/** The attributes that hold an address or are ours to set. Null: without them the element is nothing. */
function addressesOf({ name: tag, attributes }: ScannedTag, base: string | null | undefined): Attributes | null {
    const read = (name: string): string => decodeHTMLAttribute(attributes.get(name) || '').trim();

    switch (tag) {
        case 'a': {
            const href = read('href');
            const kept = FRAGMENT.test(href) ? href : address(href, base, ['http:', 'https:', 'mailto:', 'tel:']);
            return kept ? [['href', kept]] : [];
        }
        case 'img':
        case 'source': {
            const set = pictureSet(read('srcset'), base);
            let src = address(read('src'), base);
            if (!src && tag === 'img') src = PICTURE_DATA.test(read('src')) ? read('src') : set[0]?.split(' ')[0] || null;
            const kept: Attributes = [];
            if (src) kept.push(['src', src]);
            if (set.length) kept.push(['srcset', set.join(', ')]);
            return kept.length ? kept : null;
        }
        case 'audio':
        case 'video': {
            const kept: Attributes = [['controls', ''], ['preload', 'metadata']];
            const poster = tag === 'video' && address(read('poster'), base);
            if (poster) kept.unshift(['poster', poster]);
            const src = address(read('src'), base);
            if (src) kept.unshift(['src', src]);
            return kept;
        }
        case 'iframe': {
            const src = embedAddress(read('src'));
            return src && [['src', src], ['loading', 'lazy'], ['allow', 'encrypted-media; fullscreen; picture-in-picture'], ['allowfullscreen', '']];
        }
        case 'input': {
            // Task lists. Nothing in an article is there to be filled in.
            if (read('type').toLowerCase() !== 'checkbox') return null;
            const kept: Attributes = [['type', 'checkbox'], ['disabled', '']];
            if (attributes.has('checked')) kept.push(['checked', '']);
            return kept;
        }
        case 'code':
        case 'pre':
        case 'span': {
            const known = read('class').slice(0, 1000).split(/\s+/).filter((name) => CODE_CLASS.test(name));
            return known.length ? [['class', known.join(' ')]] : [];
        }
        default:
            return [];
    }
}

function plainAttributes({ attributes }: ScannedTag, shapes: Shapes): Attributes {
    const kept: Attributes = [];
    for (const [name, raw] of attributes) {
        const shape = Object.hasOwn(shapes, name) ? shapes[name] : null;
        const value = shape && decodeHTMLAttribute(raw);
        if (shape && shape.test(value!)) kept.push([name, shape === PRESENT ? '' : value!]);
    }
    return kept;
}

/** `html`, cut to ARTICLE_INPUT_LIMIT, as clean article markup. */
export function sanitizeArticleHtml(
    html: string | null | undefined,
    { base = null, limit = Infinity, inputLimit = ARTICLE_INPUT_LIMIT }: ArticleHtmlOptions = {}
): string {
    if (typeof html !== 'string' || !html) return '';
    const source = html.length > inputLimit ? html.slice(0, inputLimit) : html;

    let out = '';
    const open: string[] = [];
    /** Room for the closing tags still to come, so that the result fits `limit` with all of them. */
    let closing = 0;
    let full = false;

    const room = () => limit - out.length - closing;
    const closeTo = (length: number) => {
        while (open.length > length) {
            const end = `</${open.pop()}>`;
            closing -= end.length;
            out += end;
        }
    };
    const text = (start: number, end: number) => {
        if (full) return;
        const piece = escapeText(source.slice(start, end));
        full = piece.length > room();
        // Not in the middle of an entity or of a character.
        out += full ? piece.slice(0, Math.max(0, room())).replace(/(?:&[#\w]{0,10}|[\uD800-\uDBFF])$/, '') : piece;
    };
    const write = (tag: ScannedTag, attributes: Attributes, isVoid: boolean) => {
        const opened = `<${tag.name}${attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('')}>`;
        const end = isVoid ? 0 : tag.name.length + 3;
        if (opened.length + end > room()) {
            full = true;
            return;
        }
        out += opened;
        if (isVoid) return;
        open.push(tag.name);
        closing += end;
    };

    walkMarkup(source, DROPPED_WHOLE, text, (tag) => {
        const { name } = tag;
        if (full) return false;

        if (tag.kind === 'close') {
            const index = open.lastIndexOf(name);
            if (index >= 0) closeTo(index);
            return;
        }

        const formula = open.lastIndexOf('math');
        if (MATH_TAGS.has(name)) {
            if (open.length >= MAX_DEPTH || (formula < 0 && name !== 'math')) return;
            write(tag, plainAttributes(tag, MATH_ATTRIBUTES), false);
            if (tag.selfClosing && !full) closeTo(open.length - 1);
            return;
        }
        if (!TAGS.has(name)) return;
        if (formula >= 0) {
            // HTML in the text of a formula is only its text. Anywhere else in one, it means the formula was not closed.
            if (MATH_TEXT.has(open[open.length - 1])) return;
            closeTo(formula);
        }

        if (name === 'p' && open[open.length - 1] === 'p') closeTo(open.length - 1);
        const earlier = ENDS_EARLIER.get(name);
        if (earlier) {
            const [ended, within] = earlier;
            let lowest = open.length;
            for (let i = open.length - 1; i >= 0 && !within.has(open[i]); i--) if (ended.has(open[i])) lowest = i;
            closeTo(lowest);
        }

        const isVoid = VOID_TAGS.has(name);
        if (!isVoid && open.length >= MAX_DEPTH) return;
        const addresses = addressesOf(tag, base);
        if (!addresses) return;
        write(tag, [...addresses, ...plainAttributes(tag, { ...EVERYWHERE, ...ATTRIBUTES[name] })], isVoid);
        if (name === 'iframe' && !full) closeTo(open.length - 1);
    });
    closeTo(0);
    return out;
}
