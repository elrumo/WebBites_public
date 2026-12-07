// Where the screenshot / render service lives. WebBites ships one (apps/screenshot, image
// elrumo/webbites-screenshot) but it is optional: with no SCREENSHOT_SERVICE_URL, bookmark
// cards use the page's OG image and JS-rendered pages are not fetched.
//
// There is deliberately no default URL: an install that has not configured a service must not
// send the addresses its users bookmark to anyone else's server.

import { assertPublicUrl } from './safeUrl';
import { log } from './bookmarkLogger';

/** Base URL of the service, without a trailing slash or endpoint path. Null when not configured. */
export function screenshotServiceBase(): string | null {
    const raw = (process.env.SCREENSHOT_SERVICE_URL || '').trim();
    if (!raw) return null;
    // Older configs pointed straight at the endpoint ("https://host/screenshot").
    return raw.replace(/\/+$/, '').replace(/\/(screenshot|render)$/, '');
}

export function screenshotServiceUrl(endpoint: 'screenshot' | 'render'): string | null {
    const base = screenshotServiceBase();
    return base ? `${base}/${endpoint}` : null;
}

export function screenshotServiceKey(): string {
    return process.env.SCREENSHOT_API_KEY || '';
}

/**
 * The third-party Geekflare scraper (called Siterelic for a while, hence the older env names),
 * only used when the operator brought their own key.
 */
export function geekflareKey(): string | null {
    return (process.env.GEEKFLARE_API_KEY || process.env.VITE_SITERELIC_KEY || process.env.SITERELIC_KEY || '').trim() || null;
}

/**
 * Which service renders JavaScript-heavy pages for content extraction: RENDER_PROVIDER=screenshot
 * (the screenshot service's /render), geekflare (or its old name siterelic; needs a key), or unset
 * for the screenshot service when one is configured and Geekflare otherwise. Geekflare picked
 * without a key falls to the screenshot service. Screenshots always use the screenshot service.
 */
export function renderProvider(): 'screenshot' | 'geekflare' | null {
    const explicit = (process.env.RENDER_PROVIDER || '').trim().toLowerCase();
    if ((explicit === 'geekflare' || explicit === 'siterelic') && geekflareKey()) return 'geekflare';
    if (screenshotServiceBase()) return 'screenshot';
    return explicit !== 'screenshot' && geekflareKey() ? 'geekflare' : null;
}

/**
 * The page's HTML with its JavaScript run, from the provider above. When Geekflare is picked but
 * gives nothing (a dead key, spent credits, an outage), the screenshot service is the backup.
 * Null when neither is configured or both fail, so the caller keeps what the plain fetches got.
 */
export async function fetchRenderedHtml(url: string): Promise<string | null> {
    try {
        const provider = renderProvider();
        if (!provider) return null;
        const preflight = await assertPublicUrl(url);
        if ('error' in preflight) {
            log(`[fetchRenderedHtml] Blocked ${url}: ${preflight.error}`);
            return null;
        }
        if (provider === 'geekflare') {
            const html = await renderWithGeekflare(url);
            if (html) return html;
            if (screenshotServiceUrl('render')) log(`[fetchRenderedHtml] Geekflare gave nothing for ${url}, trying the screenshot service`);
        }
        return await renderWithService(url);
    } catch (error) {
        console.error('[fetchRenderedHtml] Error:', error);
        return null;
    }
}

async function renderWithService(url: string): Promise<string | null> {
    const renderUrl = screenshotServiceUrl('render');
    if (!renderUrl) return null;
    try {
        const res = await fetch(renderUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-API-Key': screenshotServiceKey() },
            body: JSON.stringify({ url, blockAds: true }),
            signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) {
            console.error(`[fetchRenderedHtml] render service answered HTTP ${res.status} for ${url}`);
            return null;
        }
        const body = await res.json() as { html?: string };
        return typeof body.html === 'string' && body.html ? body.html : null;
    } catch (e: any) {
        console.error('[fetchRenderedHtml] render service error:', e?.message || e);
        return null;
    }
}

// https://docs.geekflare.com/api/endpoint/webscraping. format defaults to cleaned "html-llm";
// extraction wants the page's own markup, which comes back as data.html.
async function renderWithGeekflare(url: string): Promise<string | null> {
    const key = geekflareKey();
    if (!key) return null;
    try {
        const res = await fetch('https://api.geekflare.com/webscraping', {
            method: 'POST',
            headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, format: ['html'], renderJS: true, device: 'desktop', blockAds: true }),
            signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) {
            console.error(`[fetchRenderedHtml] Geekflare answered HTTP ${res.status} for ${url}`);
            return null;
        }
        const body = await res.json() as { apiStatus?: string; data?: { html?: unknown } | string };
        const html = typeof body.data === 'string' ? body.data : body.data?.html;
        if (body.apiStatus === 'success' && typeof html === 'string' && html) return html;
        console.error(`[fetchRenderedHtml] Geekflare failed for ${url}:`, JSON.stringify(body).slice(0, 300));
        return null;
    } catch (e: any) {
        console.error('[fetchRenderedHtml] Geekflare error:', e?.message || e);
        return null;
    }
}
