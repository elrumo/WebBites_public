/** Small enough to travel with list/search rows; no provider credentials required. */
export interface Place {
  provider: 'google' | 'apple'; mapsUrl: string; name: string; address: string;
  latitude: number | null; longitude: number | null; phone: string; website: string;
  rating: number | null; image: string;
}
export function placeProvider(value: string): Place['provider'] | null {
  try {
    const u = new URL(value), h = u.hostname.toLowerCase();
    if (!['https:', 'http:'].includes(u.protocol)) return null;
    if (h === 'maps.apple.com') return 'apple';
    if (h === 'maps.app.goo.gl' || (h === 'goo.gl' && u.pathname.startsWith('/maps'))) return 'google';
    if ((h === 'google.com' || h === 'www.google.com' || h === 'maps.google.com') && (h === 'maps.google.com' || /^\/maps(?:\/|$)/.test(u.pathname))) return 'google';
  } catch {}
  return null;
}
const text = (v: unknown) => typeof v === 'string' ? v.trim().slice(0, 2000) : '';
const webUrl = (v: unknown) => { try { const u = new URL(text(v)); return ['https:', 'http:'].includes(u.protocol) ? u.href : ''; } catch { return ''; } };
const number = (v: unknown, min: number, max: number) => {
  if (!['number', 'string'].includes(typeof v) || v === '') return null;
  const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
/** JSON-LD is passed in by the HTML adapter. URL facts remain useful behind consent walls. */
export function placeFromData(url: string, node: any = {}, meta: any = {}): Place | null {
  const provider = placeProvider(url); if (!provider) return null;
  const u = new URL(url), p = u.searchParams;
  const coords = (p.get('ll') || p.get('q') || u.pathname.match(/@(-?[\d.]+,-?[\d.]+)/)?.[1] || '').split(',');
  const titleParts = text(meta.title).split(/\s+·\s+/);
  const pin = u.href.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
  const rawAddress = node.address;
  const address = typeof rawAddress === 'string' ? rawAddress : [rawAddress?.streetAddress, rawAddress?.addressLocality, rawAddress?.addressRegion, rawAddress?.postalCode, rawAddress?.addressCountry].map(text).filter(Boolean).join(', ');
  let pathName = ''; try { pathName = decodeURIComponent(u.pathname.match(/\/place\/([^/]+)/)?.[1]?.replace(/\+/g, ' ') || ''); } catch {}
  return {
    provider, mapsUrl: u.href, name: text(node.name || titleParts[0] || p.get('q') || p.get('query') || p.get('name') || pathName).replace(/\s*[-–·]\s*(Google|Apple) Maps\s*$/, '') || 'Saved place',
    address: text(address || p.get('address') || titleParts[1]),
    latitude: number(node.geo?.latitude ?? pin?.[1] ?? coords[0], -90, 90), longitude: number(node.geo?.longitude ?? pin?.[2] ?? coords[1], -180, 180),
    phone: text(node.telephone), website: webUrl(node.url), rating: number(node.aggregateRating?.ratingValue, 0, 5), image: webUrl(Array.isArray(node.image) ? node.image[0] : node.image || meta.image),
  };
}
export function applyPlace(row: { set(key: string, value: any): unknown; get(key: string): any }, place: Place) {
  row.set('type', 'place'); row.set('subType', ['place', place.provider + 'Maps']); row.set('place', place);
  if (!row.get('siteTitle') || /^(Google Maps|Apple Maps|Saved place)$/i.test(row.get('siteTitle'))) row.set('siteTitle', place.name);
  if (!row.get('siteDescription')) row.set('siteDescription', place.address);
  if (place.image) row.set('OGImage', place.image);
}
