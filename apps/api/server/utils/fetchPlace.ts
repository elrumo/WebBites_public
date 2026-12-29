import { JSDOM } from 'jsdom';
import { boundMarkup } from './markupScan';
import { safeFetch, readCappedBody } from './safeUrl';
import { placeProvider, placeFromData, type Place } from './place';

/** Resolve shared links through the normal SSRF guard, bounded in time and size. */
export async function fetchPlace(url: string, request: typeof safeFetch = safeFetch): Promise<Place | null> {
  const fallback = placeFromData(url); if (!fallback) return null;
  try {
    const response = await request(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'en' } });
    if (!response.ok) return fallback;
    const body = await readCappedBody(response, 2_000_000, { truncate: true });
    if (!body) return fallback;
    const dom = new JSDOM(boundMarkup(body.toString()));
    const document = dom.window.document;
    const meta = (key: string) => document.querySelector(`meta[property="${key}"]`)?.getAttribute('content') || '';
    const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
    const resolved = [canonical, response.url, url].find(v => v && placeProvider(v))!;
    if (/before you continue|consent|sign in/i.test(document.title)) { dom.window.close(); return placeFromData(resolved); }
    let placeNode: any = {};
    const walk = (value: any): void => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(walk); return; }
      if (value.geo || value.address || value['@type'] === 'Place') placeNode = value;
      if (value['@graph']) walk(value['@graph']);
    };
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { walk(JSON.parse(script.textContent || '')); } catch {}
    }
    const result = placeFromData(resolved, placeNode, { title: meta('og:title') || document.title, description: meta('og:description'), image: meta('og:image') });
    dom.window.close();
    return result;
  } catch { return fallback; }
}
