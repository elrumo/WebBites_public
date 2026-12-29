/**
 * The public aggregated RSS feed: settings (one row per user) and the document
 * served at `/v1/public/rss/feed/<token>`. The token *is* the credential, like
 * the digest feed's — unguessable, rotatable, and the only thing in the URL.
 * The pure rendering lives in `rssPublicFeedCore.ts`.
 */

import { siteUrl } from './site';
import { fetchStoredFile } from './clientMetadata';
import { readCappedBody } from './safeUrl';
import Parse from 'parse/node.js';
import crypto from 'crypto';
import { makeOwnerAcl } from './boardUtils';
import { newFeedToken } from './digestCore';
import { ensureRedisConnected, getRedisClient } from './redis';
import {
    RSS_ITEMS,
    feedPointer,
    getActiveSubscriptions,
    initParseForRss,
    userPointer,
} from './rssUtils';
import { renderRssFeed, type PublicFeedItem } from './rssPublicFeedCore';

export const RSS_PUBLIC_FEEDS = 'rssPublicFeeds';

/** Newest articles across every subscription. A reader polls; it does not page. */
export const PUBLIC_FEED_ITEMS = 100;
/** How long a rendered feed is reused, so a reader polling every minute costs one build per window. */
const CACHE_SECONDS = 10 * 60;
const FILE_TIMEOUT_MS = 5_000;
const FILE_CONCURRENCY = 8;
/** An extracted article is a few tens of KB; this only stops a runaway file. */
const FILE_MAX_CHARS = 400_000;

const Settings = Parse.Object.extend(RSS_PUBLIC_FEEDS);

const websiteUrl = siteUrl;
const backendUrl = () => (process.env.VITE_BACKEND_URL || 'http://localhost:3003').replace(/\/+$/, '');

export const publicFeedUrl = (token: string) => `${backendUrl()}/v1/public/rss/feed/${token}.xml`;

const cacheKey = (token: string) => `rss_public_feed:${crypto.createHash('sha256').update(token).digest('hex')}`;

// ─── Settings ────────────────────────────────────────────────────────────────

async function findRow(userId: string): Promise<Parse.Object | undefined> {
    initParseForRss();
    return new Parse.Query(Settings).equalTo('user', userPointer(userId)).first({ useMasterKey: true });
}

/** The user's row, created (disabled, with a token) on first touch. */
export async function ensureRow(userId: string): Promise<Parse.Object> {
    const existing = await findRow(userId);
    if (existing) return existing;

    const row = new Settings();
    row.set('user', userPointer(userId));
    row.set('enabled', false);
    row.set('token', newFeedToken());
    row.setACL(makeOwnerAcl(userId));
    try {
        return await row.save(null, { useMasterKey: true });
    } catch (error) {
        // Two devices opening settings at once: the loser reads the winner's row.
        const raced = await findRow(userId);
        if (raced) return raced;
        throw error;
    }
}

export const settingsResponse = (row: Parse.Object) => ({
    enabled: row.get('enabled') === true,
    feedUrl: publicFeedUrl(row.get('token')),
});

export async function updateSettings(
    userId: string,
    patch: { enabled?: boolean; rotate?: boolean }
): Promise<Parse.Object> {
    const row = await ensureRow(userId);
    const oldToken = row.get('token') as string;
    if (typeof patch.enabled === 'boolean') row.set('enabled', patch.enabled);
    if (patch.rotate) row.set('token', newFeedToken());
    const saved = await row.save(null, { useMasterKey: true });

    // The old address must stop working at once, not when its cache runs out.
    if (patch.rotate || patch.enabled === false) {
        await ensureRedisConnected();
        await getRedisClient().del(cacheKey(oldToken)).catch(() => undefined);
    }
    return saved;
}

export async function findEnabledByToken(token: string): Promise<Parse.Object | undefined> {
    initParseForRss();
    return new Parse.Query(Settings)
        .equalTo('token', token)
        .equalTo('enabled', true)
        .first({ useMasterKey: true });
}

// ─── Document ────────────────────────────────────────────────────────────────

/** The extracted article markup, or null — a slow or missing file never fails the feed. */
async function fetchExtracted(url: string | null): Promise<string | null> {
    if (!url || !/^https?:\/\//i.test(url)) return null;
    try {
        const response = await fetchStoredFile(url, [], { signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
        if (!response.ok) return null;
        const bytes = await readCappedBody(response, 4 * FILE_MAX_CHARS, { truncate: true });
        return bytes ? bytes.toString('utf8').slice(0, FILE_MAX_CHARS) : null;
    } catch {
        return null;
    }
}

/** Runs `work` over `rows` with at most `limit` in flight. */
async function mapLimited<T, R>(rows: T[], limit: number, work: (row: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(rows.length);
    let next = 0;
    const worker = async () => {
        while (next < rows.length) {
            const index = next++;
            results[index] = await work(rows[index]);
        }
    };
    await Promise.all(Array.from({ length: Math.min(limit, rows.length) }, worker));
    return results;
}

async function loadItems(userId: string): Promise<PublicFeedItem[]> {
    const subscriptions = await getActiveSubscriptions(userId);
    const titleByFeed = new Map<string, string>();
    for (const subscription of subscriptions) {
        const feed = subscription.get('feed');
        if (feed?.id) titleByFeed.set(feed.id, subscription.get('customTitle') || feed.get('title') || '');
    }
    if (titleByFeed.size === 0) return [];

    const rows = await new Parse.Query(Parse.Object.extend(RSS_ITEMS))
        .containedIn('feed', [...titleByFeed.keys()].map(feedPointer))
        .include('feed')
        .descending('publishedAt')
        .addDescending('objectId')
        .limit(PUBLIC_FEED_ITEMS)
        .find({ useMasterKey: true });

    return mapLimited(rows, FILE_CONCURRENCY, async (row): Promise<PublicFeedItem> => {
        const feed = row.get('feed');
        return {
            id: row.id,
            title: row.get('title') || 'Untitled',
            link: row.get('link') || null,
            author: row.get('author') || null,
            publishedAt: row.get('publishedAt') || null,
            imageUrl: row.get('imageUrl') || null,
            sourceTitle: titleByFeed.get(feed?.id) || feed?.get?.('title') || '',
            sourceUrl: feed?.get?.('siteUrl') || null,
            rssContentHtml: row.get('rssContentHtml') || '',
            rssContentText: row.get('rssContentText') || '',
            extractedHtml: await fetchExtracted(row.get('extractedFileUrl') || null),
            extractedText: row.get('extractedText') || null,
            aiSummary: row.get('aiSummary') || null,
            audioUrl: row.get('articleAudioUrl') || row.get('articleAudio')?.url?.() || null,
        };
    });
}

/**
 * The feed's XML, from Redis when a recent build exists.
 * ponytail: no single-flight lock — two cold requests build twice. Add a
 * withRedisLock if feed readers ever stampede one token.
 */
export async function renderPublicFeed(userId: string, token: string): Promise<string> {
    const redis = getRedisClient();
    await ensureRedisConnected();
    const cached = await redis.get(cacheKey(token)).catch(() => null);
    if (typeof cached === 'string' && cached) return cached;

    const xml = renderRssFeed({
        selfUrl: publicFeedUrl(token),
        siteUrl: websiteUrl(),
        items: await loadItems(userId),
    });
    await redis
        .set(cacheKey(token), xml, { expiration: { type: 'EX', value: CACHE_SECONDS } })
        .catch(() => undefined);
    return xml;
}
