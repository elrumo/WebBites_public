/**
 * Custom digest: the pure half.
 *
 * Everything here works on plain objects, so it can be tested without Parse,
 * Redis or a network (`npm run test:digest`): the schedule maths, the digest
 * payload (what the web and native viewers render), the AI prompt and its
 * answer parser, the deterministic fallback, and the two renderers that turn a
 * payload into email HTML and an Atom entry.
 *
 * The payload is the contract between server, web and Swift. Version 1:
 *
 *   {
 *     version: 1,
 *     title, tagline, intro,
 *     period: { from, to },                       ISO strings
 *     sections: [{ id, heading, blurb, items: [{ id, title, link, source,
 *                  sourceIcon, image, publishedAt, blurb }] }],
 *     stats: { items, feeds, readingMinutes },
 *     ai: { source: 'server' | 'device' | 'fallback', model }
 *   }
 *
 * Items are copied into the payload rather than referenced, so a digest keeps
 * reading the same after the feed's retention purge has removed the article.
 */

import crypto from 'crypto';

// ─── Settings ────────────────────────────────────────────────────────────────

export const DIGEST_FREQUENCIES = ['morning', 'daily', 'weekly'] as const;
export type DigestFrequency = typeof DIGEST_FREQUENCIES[number];

export const DIGEST_AI_SOURCES = ['server', 'device'] as const;
export type DigestAiSource = typeof DIGEST_AI_SOURCES[number];

export const DIGEST_STYLES = ['classic', 'magazine', 'stories', 'bento'] as const;
export type DigestStyle = typeof DIGEST_STYLES[number];

export const STATS_EMAIL_FREQUENCIES = ['weekly', 'monthly', 'off'] as const;
export type StatsEmailFrequency = typeof STATS_EMAIL_FREQUENCIES[number];

export interface DigestDelivery {
  /** Saved and listed in the app (always true: every digest is kept). */
  inApp: boolean;
  /** A local notification on iOS/macOS at the set time. */
  notification: boolean;
  /** The digest is also mailed to the account address. */
  email: boolean;
}

export interface DigestSettings {
  enabled: boolean;
  frequency: DigestFrequency;
  /** Local time of day, `HH:MM`, in `timezone`. */
  time: string;
  /** 0 = Sunday … 6 = Saturday. Only read for `weekly`. */
  weekday: number;
  timezone: string;
  delivery: DigestDelivery;
  aiSource: DigestAiSource;
  style: DigestStyle;
  statsEmail: StatsEmailFrequency;
}

export const DEFAULT_DIGEST_SETTINGS: DigestSettings = {
  enabled: false,
  frequency: 'morning',
  time: '07:30',
  weekday: 1,
  timezone: 'UTC',
  delivery: { inApp: true, notification: true, email: false },
  aiSource: 'server',
  style: 'magazine',
  // On by default; the opt-out lives in settings and in the email footer.
  statsEmail: 'weekly',
};

/** What a frequency suggests for the time of day, before the user picks one. */
export const SUGGESTED_TIMES: Record<DigestFrequency, string> = {
  morning: '07:30',
  daily: '18:00',
  weekly: '09:00',
};

export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function isValidTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/**
 * A partial settings object from a client, cleaned: unknown keys dropped,
 * invalid values dropped (not coerced), so a bad field never wipes a good one.
 */
export function sanitizeSettingsPatch(input: any): Partial<DigestSettings> {
  const out: Partial<DigestSettings> = {};
  if (!input || typeof input !== 'object') return out;
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled;
  if ((DIGEST_FREQUENCIES as readonly string[]).includes(input.frequency)) out.frequency = input.frequency;
  if (isValidTime(input.time)) out.time = input.time;
  if (Number.isInteger(input.weekday) && input.weekday >= 0 && input.weekday <= 6) out.weekday = input.weekday;
  if (isValidTimezone(input.timezone)) out.timezone = input.timezone;
  if ((DIGEST_AI_SOURCES as readonly string[]).includes(input.aiSource)) out.aiSource = input.aiSource;
  if ((DIGEST_STYLES as readonly string[]).includes(input.style)) out.style = input.style;
  if ((STATS_EMAIL_FREQUENCIES as readonly string[]).includes(input.statsEmail)) out.statsEmail = input.statsEmail;
  if (input.delivery && typeof input.delivery === 'object') {
    const d: Partial<DigestDelivery> = {};
    if (typeof input.delivery.notification === 'boolean') d.notification = input.delivery.notification;
    if (typeof input.delivery.email === 'boolean') d.email = input.delivery.email;
    // inApp is not optional: every digest is kept on the feed.
    out.delivery = { inApp: true, notification: true, email: false, ...d };
  }
  return out;
}

// ─── Schedule ────────────────────────────────────────────────────────────────

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();
function zoneFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = zoneFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    zoneFormatters.set(timeZone, f);
  }
  return f;
}

/** The wall clock in `timeZone` at `date`, as numbers. */
export function zonedParts(date: Date, timeZone: string) {
  const parts = zoneFormatter(timeZone).formatToParts(date);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: n('year'), month: n('month'), day: n('day'), hour: n('hour') % 24, minute: n('minute'), second: n('second') };
}

/** Milliseconds `timeZone` is ahead of UTC at `date`. */
function offsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which the wall clock in `timeZone` reads the given time. */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  // Twice: the first pass can land on the wrong side of a DST change.
  const first = guess - offsetMs(new Date(guess), timeZone);
  return new Date(guess - offsetMs(new Date(first), timeZone));
}

/**
 * The next time a digest is due strictly after `after`: the settings' local
 * time of day, on the right weekday for `weekly`.
 */
export function nextDigestRun(
  settings: Pick<DigestSettings, 'frequency' | 'time' | 'weekday' | 'timezone'>,
  after: Date = new Date(),
): Date {
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : 'UTC';
  const [hour, minute] = (isValidTime(settings.time) ? settings.time : SUGGESTED_TIMES[settings.frequency]).split(':').map(Number);
  const today = zonedParts(after, timezone);
  for (let k = 0; k <= 8; k++) {
    // Date.UTC normalises day overflow, which makes the calendar walk trivial.
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + k));
    if (settings.frequency === 'weekly' && day.getUTCDay() !== settings.weekday) continue;
    const candidate = zonedTimeToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, timezone);
    if (candidate.getTime() > after.getTime()) return candidate;
  }
  // Unreachable for a valid weekday; keep the dispatcher moving regardless.
  return new Date(after.getTime() + 86_400_000);
}

/**
 * How far back a digest looks: since the last one, but never less than six
 * hours (a manual "generate now" right after a run still has something) and
 * never more than the cadence plus slack (a user who was away does not get a
 * month of articles).
 */
export function digestWindow(frequency: DigestFrequency, lastRunAt: Date | null, now: Date = new Date()) {
  const max = (frequency === 'weekly' ? 8 : 2) * 86_400_000;
  const min = 6 * 3_600_000;
  const sinceLast = lastRunAt ? now.getTime() - lastRunAt.getTime() : max;
  const span = Math.min(max, Math.max(min, sinceLast));
  return { from: new Date(now.getTime() - span), to: now };
}

// ─── Tokens ──────────────────────────────────────────────────────────────────

/** Unguessable and URL-safe: 192 bits, hex, so route-lowercasing cannot corrupt it. */
export function newFeedToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function isWellFormedFeedToken(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{48}$/.test(value);
}

// ─── Payload ─────────────────────────────────────────────────────────────────

export interface DigestItem {
  id: string;
  title: string;
  link: string;
  source: string;
  sourceIcon: string | null;
  image: string | null;
  publishedAt: string | null;
  blurb: string;
}

export interface DigestSection {
  id: string;
  heading: string;
  blurb: string;
  items: DigestItem[];
}

export interface DigestPayload {
  version: 1;
  title: string;
  tagline: string;
  intro: string;
  period: { from: string; to: string };
  sections: DigestSection[];
  stats: { items: number; feeds: number; readingMinutes: number };
  ai: { source: 'server' | 'device' | 'fallback'; model: string | null };
}

/** A candidate article, as the generator gathers it from `rssItems`. */
export interface CandidateItem {
  id: string;
  title: string;
  link: string;
  source: string;
  sourceIcon: string | null;
  image: string | null;
  publishedAt: string | null;
  text: string;
}

const clip = (value: unknown, max: number): string => {
  const s = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

const httpUrl = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
};

const isoOrNull = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

export const MAX_SECTIONS = 8;
export const MAX_ITEMS_PER_SECTION = 12;

/** Estimated minutes to read the headlines and blurbs. Not the articles. */
function readingMinutes(sections: DigestSection[]): number {
  const words = sections.reduce((n, s) => n + s.items.reduce((m, i) => m + (i.title + ' ' + i.blurb).split(/\s+/).length, 0), 0);
  return Math.max(1, Math.round(words / 200));
}

/**
 * Validates and cleans a payload from anywhere (the model, a device upload).
 * Returns null when there is nothing worth keeping. Every string is clipped,
 * every link must be http(s), and counts are recomputed, never trusted.
 */
export function sanitizePayload(input: any, fallbackAi: DigestPayload['ai'] = { source: 'server', model: null }): DigestPayload | null {
  if (!input || typeof input !== 'object' || !Array.isArray(input.sections)) return null;

  const sections: DigestSection[] = [];
  const seen = new Set<string>();
  for (const raw of input.sections.slice(0, MAX_SECTIONS)) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) continue;
    const items: DigestItem[] = [];
    for (const it of raw.items.slice(0, MAX_ITEMS_PER_SECTION)) {
      const link = httpUrl(it?.link);
      const title = clip(it?.title, 240);
      if (!link || !title) continue;
      const id = clip(it?.id, 64) || crypto.createHash('sha1').update(link).digest('hex').slice(0, 16);
      if (seen.has(id)) continue;
      seen.add(id);
      items.push({
        id,
        title,
        link,
        source: clip(it?.source, 120),
        sourceIcon: httpUrl(it?.sourceIcon),
        image: httpUrl(it?.image),
        publishedAt: isoOrNull(it?.publishedAt),
        blurb: clip(it?.blurb, 400),
      });
    }
    if (!items.length) continue;
    sections.push({
      id: clip(raw.id, 40) || `s${sections.length + 1}`,
      heading: clip(raw.heading, 120) || 'More to read',
      blurb: clip(raw.blurb, 300),
      items,
    });
  }
  if (!sections.length) return null;

  const from = isoOrNull(input.period?.from) ?? new Date(Date.now() - 86_400_000).toISOString();
  const to = isoOrNull(input.period?.to) ?? new Date().toISOString();
  const source = input.ai?.source === 'device' || input.ai?.source === 'fallback' || input.ai?.source === 'server'
    ? input.ai.source
    : fallbackAi.source;
  const itemCount = sections.reduce((n, s) => n + s.items.length, 0);
  const feeds = new Set(sections.flatMap((s) => s.items.map((i) => i.source))).size;

  return {
    version: 1,
    title: clip(input.title, 140) || 'Your digest',
    tagline: clip(input.tagline, 200),
    intro: clip(input.intro, 700),
    period: { from, to },
    sections,
    stats: { items: itemCount, feeds, readingMinutes: readingMinutes(sections) },
    ai: { source, model: clip(input.ai?.model ?? fallbackAi.model, 60) || null },
  };
}

// ─── Deterministic fallback ──────────────────────────────────────────────────

const KIND_TITLES: Record<DigestFrequency, string> = {
  morning: 'Your morning briefing',
  daily: 'Your daily digest',
  weekly: 'Your week in reading',
};

const toItem = (c: CandidateItem, blurb = ''): DigestItem => ({
  id: c.id,
  title: clip(c.title, 240),
  link: c.link,
  source: clip(c.source, 120),
  sourceIcon: c.sourceIcon,
  image: c.image,
  publishedAt: c.publishedAt,
  blurb: clip(blurb || c.text, 220),
});

/**
 * A digest with no AI: one section per busiest feed, newest first. Used when
 * the model is unreachable or returns nonsense, so a due digest is never
 * simply missing.
 */
export function buildFallbackDigest(
  candidates: CandidateItem[],
  frequency: DigestFrequency,
  period: { from: Date; to: Date },
): DigestPayload | null {
  if (!candidates.length) return null;
  const byFeed = new Map<string, CandidateItem[]>();
  for (const c of candidates) {
    const key = c.source || 'Other';
    (byFeed.get(key) ?? byFeed.set(key, []).get(key)!).push(c);
  }
  const ordered = [...byFeed.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, MAX_SECTIONS);
  const sections: DigestSection[] = ordered.map(([source, rows], i) => ({
    id: `s${i + 1}`,
    heading: source,
    blurb: '',
    items: rows
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      .slice(0, 5)
      .map((c) => toItem(c)),
  }));
  const itemCount = sections.reduce((n, s) => n + s.items.length, 0);
  return {
    version: 1,
    title: KIND_TITLES[frequency],
    tagline: `${itemCount} new ${itemCount === 1 ? 'article' : 'articles'} from ${sections.length} ${sections.length === 1 ? 'feed' : 'feeds'}`,
    intro: '',
    period: { from: period.from.toISOString(), to: period.to.toISOString() },
    sections,
    stats: { items: itemCount, feeds: sections.length, readingMinutes: readingMinutes(sections) },
    ai: { source: 'fallback', model: null },
  };
}

// ─── AI prompt ───────────────────────────────────────────────────────────────

/** How many candidates the model sees. More costs tokens and rarely helps. */
export const MAX_PROMPT_CANDIDATES = 48;

/**
 * At most `perFeed` per feed, newest first, `total` overall: a noisy feed
 * cannot crowd out a quiet one the reader subscribed to on purpose.
 */
export function pickCandidates(all: CandidateItem[], perFeed = 6, total = MAX_PROMPT_CANDIDATES): CandidateItem[] {
  const sorted = [...all].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''));
  const taken = new Map<string, number>();
  const out: CandidateItem[] = [];
  for (const c of sorted) {
    const n = taken.get(c.source) ?? 0;
    if (n >= perFeed) continue;
    taken.set(c.source, n + 1);
    out.push(c);
    if (out.length >= total) break;
  }
  return out;
}

export function buildDigestMessages(
  candidates: CandidateItem[],
  frequency: DigestFrequency,
  language: string,
): Array<{ role: 'system' | 'user'; content: string }> {
  const cadence = frequency === 'weekly' ? 'weekly roundup' : frequency === 'morning' ? 'morning briefing' : 'daily digest';
  const system = [
    `You are the editor of a personal ${cadence}, built from articles in the reader's own feed subscriptions.`,
    `Write in ${language}. Be concrete, warm and brief. Never invent facts: use only what the article text says.`,
    'Group the articles into 2 to 6 themed sections that read like a good newsletter (not one section per feed unless that is the natural grouping).',
    'Open with the most important or interesting story. Order sections by importance.',
    'Reply with ONE JSON object and nothing else (no markdown fences), in this shape:',
    '{"title": string (a short, specific headline for this issue, not "Daily digest"),',
    ' "tagline": string (one line),',
    ' "intro": string (2-3 sentences setting up what is worth the reader\'s time today),',
    ' "sections": [{"heading": string, "blurb": string (one sentence), "items": [{"id": string (copied exactly from the input), "blurb": string (one sentence saying why this is worth opening, in your own words)}]}]}',
    'Use each id at most once. Skip articles that are noise. Do not output titles, links or images: they are filled in from the ids.',
  ].join('\n');

  const lines = candidates.map((c) =>
    JSON.stringify({ id: c.id, source: c.source, title: clip(c.title, 160), published: c.publishedAt, text: clip(c.text, 360) }),
  );
  return [
    { role: 'system', content: system },
    { role: 'user', content: `Articles (one JSON object per line):\n${lines.join('\n')}` },
  ];
}

/** The first balanced `{…}` in a model answer, which may be fenced or chatty. */
export function extractJsonObject(text: string): any | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(text.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * The model's answer turned into a payload. Titles, links and images come from
 * the candidates by id, never from the model, so it cannot invent a link.
 * Returns null when too little of the answer survives to be a digest.
 */
export function parseDigestAnswer(
  answer: string,
  candidates: CandidateItem[],
  period: { from: Date; to: Date },
  model: string | null,
): DigestPayload | null {
  const json = extractJsonObject(answer);
  if (!json || !Array.isArray(json.sections)) return null;
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const used = new Set<string>();
  const sections = [];
  for (const raw of json.sections) {
    const items = [];
    for (const it of Array.isArray(raw?.items) ? raw.items : []) {
      const c = typeof it?.id === 'string' ? byId.get(it.id) : undefined;
      if (!c || used.has(c.id)) continue;
      used.add(c.id);
      items.push({ ...toItem(c, typeof it.blurb === 'string' ? it.blurb : ''), blurb: clip(it.blurb, 400) || clip(c.text, 220) });
    }
    if (items.length) sections.push({ heading: raw.heading, blurb: raw.blurb, items });
  }
  const totalItems = sections.reduce((n, s) => n + s.items.length, 0);
  // A model that kept fewer than two articles gave up; the fallback is better.
  if (totalItems < Math.min(2, candidates.length)) return null;
  return sanitizePayload(
    {
      title: json.title,
      tagline: json.tagline,
      intro: json.intro,
      period: { from: period.from.toISOString(), to: period.to.toISOString() },
      sections,
      ai: { source: 'server', model },
    },
    { source: 'server', model },
  );
}

// ─── Rendering ───────────────────────────────────────────────────────────────

export const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const escapeXml = escapeHtml;

const formatPeriod = (payload: DigestPayload): string => {
  const f = new Date(payload.period.to);
  return f.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/**
 * The digest as HTML that survives email clients and feed readers: tables and
 * inline styles, no scripts, no web fonts. `style` picks one of the layouts;
 * the designed experiences (magazine, stories, bento) live in the web app,
 * which the "Open in WebBites" link leads to.
 */
export function renderDigestHtml(
  payload: DigestPayload,
  options: { openUrl?: string; unsubscribeUrl?: string; embed?: boolean } = {},
): string {
  const serif = "Georgia,'Times New Roman',serif";
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
  const sections = payload.sections.map((s, si) => {
    const items = s.items.map((i, ii) => {
      const lead = si === 0 && ii === 0;
      const image = lead && i.image
        ? `<a href="${escapeHtml(i.link)}"><img src="${escapeHtml(i.image)}" alt="" width="560" style="display:block;width:100%;max-width:560px;height:auto;border-radius:6px;margin:0 0 12px"></a>`
        : '';
      return `<tr><td style="padding:0 0 18px">${image}
<a href="${escapeHtml(i.link)}" style="font-family:${serif};font-size:${lead ? 22 : 17}px;line-height:1.3;color:#111;text-decoration:none;font-weight:700">${escapeHtml(i.title)}</a>
<div style="font-family:${sans};font-size:12px;color:#8a8a8a;margin:3px 0 4px">${escapeHtml(i.source)}</div>
${i.blurb ? `<div style="font-family:${sans};font-size:14px;line-height:1.5;color:#444">${escapeHtml(i.blurb)}</div>` : ''}</td></tr>`;
    }).join('');
    return `<tr><td style="padding:22px 0 6px;border-top:1px solid #e5e5e5">
<div style="font-family:${sans};font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6d5ff5;font-weight:700">${escapeHtml(s.heading)}</div>
${s.blurb ? `<div style="font-family:${serif};font-style:italic;font-size:14px;color:#666;margin:4px 0 14px">${escapeHtml(s.blurb)}</div>` : '<div style="height:10px"></div>'}
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${items}</table></td></tr>`;
  }).join('');

  const header = `<tr><td style="padding:0 0 18px">
<div style="font-family:${sans};font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8a8a8a">${escapeHtml(formatPeriod(payload))}</div>
<h1 style="font-family:${serif};font-size:30px;line-height:1.15;margin:8px 0 6px;color:#111">${escapeHtml(payload.title)}</h1>
${payload.tagline ? `<div style="font-family:${serif};font-style:italic;font-size:16px;color:#555">${escapeHtml(payload.tagline)}</div>` : ''}
${payload.intro ? `<p style="font-family:${sans};font-size:15px;line-height:1.6;color:#333;margin:14px 0 0">${escapeHtml(payload.intro)}</p>` : ''}</td></tr>`;

  const open = options.openUrl
    ? `<tr><td style="padding:10px 0 24px"><a href="${escapeHtml(options.openUrl)}" style="display:inline-block;font-family:${sans};font-size:14px;font-weight:600;color:#fff;background:#6d5ff5;text-decoration:none;padding:10px 18px;border-radius:999px">Open in WebBites</a></td></tr>`
    : '';
  const footer = options.unsubscribeUrl
    ? `<tr><td style="padding:22px 0 0;border-top:1px solid #e5e5e5;font-family:${sans};font-size:12px;color:#8a8a8a;line-height:1.5">${payload.stats.items} articles from ${payload.stats.feeds} feeds, about ${payload.stats.readingMinutes} min of headlines. <a href="${escapeHtml(options.unsubscribeUrl)}" style="color:#8a8a8a">Stop these emails</a></td></tr>`
    : '';

  const body = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px">${header}${open}${sections}${footer}</table>`;
  if (options.embed) return body;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(payload.title)}</title></head>
<body style="margin:0;padding:24px 16px;background:#fafaf7"><div style="max-width:560px;margin:0 auto">${body}</div></body></html>`;
}

export interface FeedEntry {
  id: string;
  createdAt: Date;
  payload: DigestPayload;
}

/**
 * The user's digests as an Atom feed. Each entry carries the whole digest as
 * HTML, so a feed reader shows it without a login, and links to the app for
 * the designed version.
 */
export function renderAtomFeed(options: {
  selfUrl: string;
  siteUrl: string;
  feedId: string;
  entries: FeedEntry[];
  openUrl: (id: string) => string;
}): string {
  const updated = (options.entries[0]?.createdAt ?? new Date()).toISOString();
  const entries = options.entries.map((e) => `  <entry>
    <id>urn:webbites:digest:${escapeXml(e.id)}</id>
    <title>${escapeXml(e.payload.title)}</title>
    <updated>${e.createdAt.toISOString()}</updated>
    <published>${e.createdAt.toISOString()}</published>
    <link rel="alternate" type="text/html" href="${escapeXml(options.openUrl(e.id))}"/>
    <summary>${escapeXml(e.payload.tagline || e.payload.intro || '')}</summary>
    <content type="html">${escapeXml(renderDigestHtml(e.payload, { embed: true, openUrl: options.openUrl(e.id) }))}</content>
  </entry>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>urn:webbites:digests:${escapeXml(options.feedId)}</id>
  <title>My WebBites digests</title>
  <subtitle>AI digests of your feeds, kept so you can read them any time.</subtitle>
  <updated>${updated}</updated>
  <link rel="self" type="application/atom+xml" href="${escapeXml(options.selfUrl)}"/>
  <link rel="alternate" type="text/html" href="${escapeXml(options.siteUrl)}"/>
  <generator>WebBites</generator>
${entries}
</feed>
`;
}
