/**
 * Pure half of the public aggregated RSS feed: every subscription of one user
 * folded into a single RSS 2.0 document that any feed reader can subscribe to.
 *
 * Nothing here touches Parse, Redis or the network, so it is testable with
 * plain objects (`npm run test:rssPublicFeed`). The I/O half is
 * `rssPublicFeed.ts`.
 *
 * RSS 2.0 with `content:encoded` rather than Atom: it is the one dialect every
 * reader, e-reader and old appliance understands, and `content:encoded` is how
 * they all expect the full article (the plain `description` stays a short
 * summary for readers that show a list).
 */

import { sanitizeArticleHtml } from './articleHtml';
import { isWellFormedFeedToken } from './digestCore';
import { webLink } from './safeLink';

export { isWellFormedFeedToken };

export interface PublicFeedItem {
    id: string;
    title: string;
    link: string | null;
    author: string | null;
    publishedAt: Date | null;
    imageUrl: string | null;
    /** The user's name for the source feed. */
    sourceTitle: string;
    sourceUrl: string | null;
    /** The article body the feed itself shipped (sanitised HTML), if any. */
    rssContentHtml: string;
    rssContentText: string;
    /** Extracted full-text markup read from `extractedFileUrl`, when it could be fetched. */
    extractedHtml: string | null;
    /** Flat extracted text — the fallback when the file is missing. */
    extractedText: string | null;
    aiSummary: {
        tldr?: string;
        pointsThatBestDescribeThePage?: Array<{
            title?: string;
            oneLineDescription?: string;
            emojiThatBestRepresentsThePoint?: string;
        }>;
    } | null;
    audioUrl: string | null;
}

// ─── Text helpers ────────────────────────────────────────────────────────────

/** XML 1.0 forbids most control characters outright; one of them breaks every reader. */
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export const escapeXml = (value: string): string =>
    value
        .replace(INVALID_XML, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

/** A CDATA section that survives a body containing `]]>`. */
export const cdata = (value: string): string =>
    `<![CDATA[${value.replace(INVALID_XML, '').replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;

/** Flat text -> `<p>` paragraphs, one per line. */
export function textToHtml(text: string): string {
    return text
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => `<p>${escapeXml(line)}</p>`)
        .join('\n');
}

// Bounded: a caption and its address are never longer than this, and the search for the closing bracket
// stops at the next marker, so a text full of unfinished ones is still read once.
const MARKER = /(<p>\s{0,20})?\[Image:((?:(?!\[Image:)[^\]]){0,3000})\](\s{0,20}<\/p>)?/gi;

/** Same expansion the web reader does for older extractions (`imageMarkers.js`). */
export function expandImageMarkers(html: string): string {
    if (!html || !html.includes('[Image:')) return html;
    return html.replace(MARKER, (whole, before = '', inside: string, after = '') => {
        const words = inside.trim().split(/\s+/);
        const url = words.pop() || '';
        if (!/^https?:\/\/[^\s<>"']+$/i.test(url)) return whole;
        const caption = words.join(' ');
        const figure = `<figure><img src="${url}" alt="${caption.replace(/"/g, '&quot;')}" />${caption ? `<figcaption>${caption}</figcaption>` : ''}</figure>`;
        // The paragraph goes when the marker is all there is in it.
        return before && after ? figure : `${before}${figure}${after}`;
    });
}

const stripTags = (html: string) =>
    html.replace(/<[^>]*(?:>|$)/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

// ─── Item body ───────────────────────────────────────────────────────────────

/** The "AI summary" block shown above the article, or '' when there is none. */
export function summaryHtml(summary: PublicFeedItem['aiSummary']): string {
    if (!summary) return '';
    const tldr = (summary.tldr || '').trim();
    const points = (summary.pointsThatBestDescribeThePage || []).filter((p) => p?.title || p?.oneLineDescription);
    if (!tldr && points.length === 0) return '';

    const list = points
        .map((p) => {
            const emoji = p.emojiThatBestRepresentsThePoint ? `${escapeXml(p.emojiThatBestRepresentsThePoint)} ` : '';
            const title = p.title ? `<strong>${escapeXml(p.title)}</strong>` : '';
            const sep = p.title && p.oneLineDescription ? ': ' : '';
            return `<li>${emoji}${title}${sep}${escapeXml(p.oneLineDescription || '')}</li>`;
        })
        .join('\n');

    return [
        '<blockquote>',
        '<p><strong>AI summary</strong></p>',
        tldr ? `<p>${escapeXml(tldr)}</p>` : '',
        list ? `<ul>\n${list}\n</ul>` : '',
        '</blockquote>',
    ].filter(Boolean).join('\n');
}

/** One article in the feed. A hundred of these make one document. */
const BODY_LIMIT = 400_000;

/**
 * The article itself, best source first: the extracted full-text file, its flat
 * text, the body the feed shipped, and that body's flat text. An item whose
 * extraction has not run (or failed) still reads as the publisher intended.
 *
 * Cleaned here as well as when it was stored: rows and files from before the
 * sanitiser are still around, and this goes out to other people's readers.
 */
export function bodyHtml(item: PublicFeedItem): string {
    const clean = (html: string) =>
        sanitizeArticleHtml(expandImageMarkers(html.slice(0, BODY_LIMIT)), { base: webLink(item.link), inputLimit: 2 * BODY_LIMIT });
    if (item.extractedHtml?.trim()) return clean(item.extractedHtml);
    if (item.extractedText?.trim()) return clean(textToHtml(item.extractedText));
    if (item.rssContentHtml?.trim()) return clean(item.rssContentHtml);
    if (item.rssContentText?.trim()) return textToHtml(item.rssContentText);
    return '';
}

/** Everything that goes in `content:encoded`. */
export function itemContentHtml(item: PublicFeedItem): string {
    const body = bodyHtml(item);
    const imageUrl = webLink(item.imageUrl);
    const link = webLink(item.link);
    const lead = imageUrl && !body.includes('<img') ? `<p><img src="${escapeXml(imageUrl)}" alt="" /></p>` : '';
    const original = link ? `<p><a href="${escapeXml(link)}">Read the original</a></p>` : '';
    return [summaryHtml(item.aiSummary), lead, body, original].filter(Boolean).join('\n');
}

/** The short `description`: the AI one-liner, else the start of the text. */
export function itemDescription(item: PublicFeedItem): string {
    const tldr = item.aiSummary?.tldr?.trim();
    if (tldr) return tldr;
    const text = item.extractedText || item.rssContentText || stripTags(item.rssContentHtml || '');
    return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

// ─── Document ────────────────────────────────────────────────────────────────

export function renderRssFeed(options: {
    selfUrl: string;
    siteUrl: string;
    items: PublicFeedItem[];
    now?: Date;
}): string {
    const now = options.now ?? new Date();
    const newest = options.items.find((item) => item.publishedAt)?.publishedAt ?? now;

    const items = options.items.map((item) => {
        const lines = [
            '    <item>',
            `      <title>${escapeXml(item.title || 'Untitled')}</title>`,
            webLink(item.link) ? `      <link>${escapeXml(item.link!)}</link>` : '',
            `      <guid isPermaLink="false">urn:webbites:rss:${escapeXml(item.id)}</guid>`,
            item.publishedAt ? `      <pubDate>${item.publishedAt.toUTCString()}</pubDate>` : '',
            `      <dc:creator>${escapeXml(item.author || item.sourceTitle)}</dc:creator>`,
            item.sourceTitle
                ? `      <source url="${escapeXml(webLink(item.sourceUrl) || options.siteUrl)}">${escapeXml(item.sourceTitle)}</source>`
                : '',
            `      <description>${escapeXml(itemDescription(item))}</description>`,
            `      <content:encoded>${cdata(itemContentHtml(item))}</content:encoded>`,
            item.audioUrl ? `      <enclosure url="${escapeXml(item.audioUrl)}" length="0" type="audio/mpeg" />` : '',
            '    </item>',
        ];
        return lines.filter(Boolean).join('\n');
    });

    return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>My WebBites feeds</title>
    <link>${escapeXml(options.siteUrl)}</link>
    <description>Every feed you follow in WebBites, in one feed, with AI summaries and full text where available.</description>
    <language>en</language>
    <lastBuildDate>${newest.toUTCString()}</lastBuildDate>
    <ttl>15</ttl>
    <generator>WebBites</generator>
    <atom:link href="${escapeXml(options.selfUrl)}" rel="self" type="application/rss+xml" />
${items.join('\n')}
  </channel>
</rss>
`;
}

/** `<token>` or `<token>.xml` from the route, so readers that insist on an extension work. */
export function tokenFromParam(param: string): string {
    return param.replace(/\.(xml|rss)$/i, '').toLowerCase();
}
