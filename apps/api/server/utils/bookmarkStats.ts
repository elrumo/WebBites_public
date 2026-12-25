/**
 * What a user's saved bookmarks say about them. Pure: it takes plain rows and a
 * clock, so the weekly/monthly stats email, the "wrapped" experience and the
 * dashboard all read one result (`npm run test:digest`).
 *
 * "Tips of the day" in the card is read as *rhythm*: the weekday and hour a
 * user saves most, which is what a tip about when to read is built on.
 */

export interface StatsRow {
  createdAt: Date;
  type: string | null;
  tags: string[];
  url: string | null;
  title: string | null;
  summary: string | null;
  /** The bookmark, its picture and when it was last opened, for the activity part. */
  id?: string;
  image?: string | null;
  openedAt?: Date | null;
}

export type StatsPeriod = 'weekly' | 'monthly' | 'year';

export interface BookmarkerType {
  id: 'night_owl' | 'early_bird' | 'video_binger' | 'visual_collector' | 'note_taker' | 'researcher'
    | 'librarian' | 'weekend_saver' | 'streaker' | 'explorer' | 'newcomer';
  title: string;
  blurb: string;
}

/** One bookmark in the recap's lists. */
export interface ActivityItem { id: string; title: string; url: string | null; image: string | null; type: string }

/**
 * What the person did with their bookmarks in the period, next to what they saved. There is no comparison
 * with the period before: a bookmark only knows when it was *last* opened, so an earlier period loses every
 * bookmark that was opened again since.
 */
export interface BookmarkActivity {
  /** Bookmarks opened, whenever they were saved. */
  opened: number;
  /** Saved in the period and never opened. */
  unopened: number;
  articlesRead: number;
  todosDone: number;
  /** Still to do now, whenever they were saved. */
  todosOpen: number;
  /** Newest first, at most `ACTIVITY_ITEMS` each. */
  savedItems: ActivityItem[];
  openedItems: ActivityItem[];
}

export interface ActivityInput {
  /** Bookmarks opened in the period, last opened first. */
  opened: StatsRow[];
  articlesRead: number;
  todosDone: number;
  todosOpen: number;
}

export const ACTIVITY_ITEMS = 12;

export interface BookmarkStats {
  period: StatsPeriod;
  from: string;
  to: string;
  timezone: string;
  total: number;
  previousTotal: number;
  /** Percent change against the previous period, null when there was none. */
  change: number | null;
  allTime: number;
  types: Array<{ type: string; count: number; pct: number }>;
  topTags: Array<{ tag: string; count: number }>;
  topDomains: Array<{ domain: string; count: number }>;
  /** Last 26 weeks of saves, one entry per day, oldest first. */
  heatmap: Array<{ date: string; count: number }>;
  rhythm: { weekdays: number[]; hours: number[]; busiestWeekday: number | null; busiestHour: number | null };
  streak: { current: number; longest: number };
  bookmarkerType: BookmarkerType;
  highlights: Array<{ title: string; url: string | null; summary: string | null }>;
  activity: BookmarkActivity;
  summary: string;
}

const DAY = 86_400_000;
export const HEATMAP_DAYS = 26 * 7;

export const PERIOD_DAYS: Record<StatsPeriod, number> = { weekly: 7, monthly: 30, year: 365 };

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A local calendar date as `YYYY-MM-DD` plus its weekday and hour, in a zone. */
function localKey(date: Date, formatter: Intl.DateTimeFormat) {
  const p = formatter.formatToParts(date);
  const n = (t: string) => p.find((x) => x.type === t)?.value ?? '0';
  const year = n('year'), month = n('month').padStart(2, '0'), day = n('day').padStart(2, '0');
  const hour = Number(n('hour')) % 24;
  const weekday = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))).getUTCDay();
  return { date: `${year}-${month}-${day}`, hour, weekday };
}

export function domainOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase() || null;
  } catch {
    return null;
  }
}

const top = <T extends string>(counts: Map<T, number>, n: number) =>
  [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);

function maxIndex(values: number[]): number | null {
  let best = -1, at: number | null = null;
  values.forEach((v, i) => { if (v > best) { best = v; at = i; } });
  return best > 0 ? at : null;
}

/** Consecutive-day runs from a set of `YYYY-MM-DD` keys. `current` ends today or yesterday. */
export function computeStreaks(days: Set<string>, todayKey: string): { current: number; longest: number } {
  const toMs = (k: string) => Date.parse(`${k}T00:00:00Z`);
  const sorted = [...days].sort();
  let longest = 0, run = 0, prev = 0;
  for (const k of sorted) {
    const t = toMs(k);
    run = prev && t - prev === DAY ? run + 1 : 1;
    longest = Math.max(longest, run);
    prev = t;
  }
  let current = 0;
  let cursor = toMs(todayKey);
  const key = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if (!days.has(key(cursor))) cursor -= DAY; // a streak survives until the day is over
  while (days.has(key(cursor))) { current++; cursor -= DAY; }
  return { current, longest };
}

/**
 * The "type of bookmarker you are": the first rule that clears its bar, in a
 * fixed order from most to least distinctive. Shares are of the period's saves.
 */
export function classifyBookmarker(input: {
  total: number;
  typeShare: Record<string, number>;
  nightShare: number;
  morningShare: number;
  weekendShare: number;
  taggedShare: number;
  uniqueTags: number;
  distinctTypes: number;
  streak: number;
}): BookmarkerType {
  const t = input.typeShare;
  const share = (...types: string[]) => types.reduce((n, k) => n + (t[k] ?? 0), 0);
  if (input.total < 3) {
    return { id: 'newcomer', title: 'The Newcomer', blurb: 'Just getting started. Save a few more things and your pattern will show up here.' };
  }
  if (share('video') >= 0.35) return { id: 'video_binger', title: 'The Video Binger', blurb: 'Most of what you keep is watchable. Your watch-later pile has a pile.' };
  if (share('image') >= 0.35) return { id: 'visual_collector', title: 'The Visual Collector', blurb: 'You save with your eyes: images, references, things that look like something.' };
  if (share('text') >= 0.3) return { id: 'note_taker', title: 'The Note Taker', blurb: 'You do not just save things, you write them down. Half your library is your own words.' };
  if (share('pdf', 'article') >= 0.35) return { id: 'researcher', title: 'The Researcher', blurb: 'Papers, long reads and reference material. You save to understand, not just to remember.' };
  if (input.nightShare >= 0.4) return { id: 'night_owl', title: 'The Night Owl', blurb: 'Most of your saves land after dark. The best rabbit holes start at 11 pm.' };
  if (input.morningShare >= 0.35) return { id: 'early_bird', title: 'The Early Bird', blurb: 'You do your collecting with the first coffee, before the day gets going.' };
  if (input.taggedShare >= 0.7 && input.uniqueTags >= 6) return { id: 'librarian', title: 'The Librarian', blurb: 'Nearly everything you save is tagged. Future you can actually find things.' };
  if (input.weekendShare >= 0.5) return { id: 'weekend_saver', title: 'The Weekend Saver', blurb: 'You browse on your own time. Saturdays and Sundays are when your library grows.' };
  if (input.streak >= 7) return { id: 'streaker', title: 'The Streaker', blurb: 'A week or more without missing a day. Consistency is the whole game.' };
  return { id: 'explorer', title: 'The Explorer', blurb: input.distinctTypes >= 3 ? 'A bit of everything: articles, videos, images and notes. Curious about all of it.' : 'Steady and curious. You save what catches your attention and keep going.' };
}

export function buildSummary(s: Pick<BookmarkStats, 'period' | 'total' | 'previousTotal' | 'change' | 'types' | 'topTags'>): string {
  const label = s.period === 'weekly' ? 'this week' : s.period === 'monthly' ? 'this month' : 'this year';
  if (s.total === 0) return `You did not save anything ${label}. A quiet stretch is fine; your library will be there.`;
  const noun = s.total === 1 ? 'bookmark' : 'bookmarks';
  let line = `You saved ${s.total} ${noun} ${label}`;
  if (s.change !== null && s.previousTotal > 0) {
    const diff = s.total - s.previousTotal;
    line += diff === 0 ? ', the same as before' : `, ${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than last time`;
  }
  const lead = s.types[0];
  if (lead && lead.pct >= 40) line += `, mostly ${lead.type === 'website' ? 'web pages' : `${lead.type}s`}`;
  if (s.topTags[0]) line += `, led by #${s.topTags[0].tag}`;
  return `${line}.`;
}

const activityItem = (r: StatsRow): ActivityItem =>
  ({ id: r.id as string, title: r.title || domainOf(r.url) || 'Untitled', url: r.url, image: r.image || null, type: r.type || 'website' });

/** `saved` is the period's own rows, in any order. */
export function computeActivity(saved: StatsRow[], input: ActivityInput = { opened: [], articlesRead: 0, todosDone: 0, todosOpen: 0 }): BookmarkActivity {
  const newest = [...saved].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return {
    opened: input.opened.length,
    unopened: saved.filter((r) => !r.openedAt).length,
    articlesRead: input.articlesRead,
    todosDone: input.todosDone,
    todosOpen: input.todosOpen,
    savedItems: newest.filter((r) => r.id).slice(0, ACTIVITY_ITEMS).map(activityItem),
    openedItems: input.opened.filter((r) => r.id).slice(0, ACTIVITY_ITEMS).map(activityItem),
  };
}

export function computeBookmarkStats(
  rows: StatsRow[],
  options: { period: StatsPeriod; now?: Date; timezone?: string; allTime?: number; activity?: ActivityInput },
): BookmarkStats {
  const now = options.now ?? new Date();
  const timezone = options.timezone || 'UTC';
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' });
  } catch {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric' });
  }

  const days = PERIOD_DAYS[options.period];
  const from = new Date(now.getTime() - days * DAY);
  const previousFrom = new Date(from.getTime() - days * DAY);
  const heatFrom = new Date(now.getTime() - HEATMAP_DAYS * DAY);

  const inPeriod = rows.filter((r) => r.createdAt >= from && r.createdAt <= now);
  const previousTotal = rows.filter((r) => r.createdAt >= previousFrom && r.createdAt < from).length;

  const typeCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  const domainCounts = new Map<string, number>();
  const weekdays = new Array(7).fill(0);
  const hours = new Array(24).fill(0);
  let night = 0, morning = 0, weekend = 0, tagged = 0;

  for (const r of inPeriod) {
    const type = r.type || 'website';
    typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    const local = localKey(r.createdAt, formatter);
    weekdays[local.weekday]++;
    hours[local.hour]++;
    if (local.hour >= 22 || local.hour < 4) night++;
    if (local.hour >= 5 && local.hour < 9) morning++;
    if (local.weekday === 0 || local.weekday === 6) weekend++;
    const tags = (r.tags || []).filter((t) => typeof t === 'string' && t.trim());
    if (tags.length) tagged++;
    for (const tag of tags) tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    const domain = domainOf(r.url);
    if (domain) domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
  }

  // Heatmap and streaks look at the whole 26 weeks, whatever the period.
  const perDay = new Map<string, number>();
  for (const r of rows) {
    if (r.createdAt < heatFrom || r.createdAt > now) continue;
    const key = localKey(r.createdAt, formatter).date;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  const todayKey = localKey(now, formatter).date;
  const heatmap: BookmarkStats['heatmap'] = [];
  for (let i = HEATMAP_DAYS - 1; i >= 0; i--) {
    const date = localKey(new Date(now.getTime() - i * DAY), formatter).date;
    heatmap.push({ date, count: perDay.get(date) ?? 0 });
  }
  const streak = computeStreaks(new Set(perDay.keys()), todayKey);

  const total = inPeriod.length;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const types = top(typeCounts, 8).map(([type, count]) => ({ type, count, pct: pct(count) }));
  const typeShare = Object.fromEntries([...typeCounts].map(([k, v]) => [k, total ? v / total : 0]));
  const change = previousTotal > 0 ? Math.round(((total - previousTotal) / previousTotal) * 100) : null;
  const topTags = top(tagCounts, 8).map(([tag, count]) => ({ tag, count }));

  const stats: BookmarkStats = {
    period: options.period,
    from: from.toISOString(),
    to: now.toISOString(),
    timezone,
    total,
    previousTotal,
    change,
    allTime: options.allTime ?? rows.length,
    types,
    topTags,
    topDomains: top(domainCounts, 6).map(([domain, count]) => ({ domain, count })),
    heatmap,
    rhythm: { weekdays, hours, busiestWeekday: maxIndex(weekdays), busiestHour: maxIndex(hours) },
    streak,
    bookmarkerType: classifyBookmarker({
      total,
      typeShare,
      nightShare: total ? night / total : 0,
      morningShare: total ? morning / total : 0,
      weekendShare: total ? weekend / total : 0,
      taggedShare: total ? tagged / total : 0,
      uniqueTags: tagCounts.size,
      distinctTypes: typeCounts.size,
      streak: streak.current,
    }),
    highlights: inPeriod
      .filter((r) => r.title)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, 3)
      .map((r) => ({ title: r.title as string, url: r.url, summary: r.summary ? String(r.summary).slice(0, 220) : null })),
    activity: computeActivity(inPeriod, options.activity),
    summary: '',
  };
  stats.summary = buildSummary(stats);
  return stats;
}

export const weekdayName = (i: number | null) => (i === null ? null : WEEKDAYS[i]);

/** `14` → `2 pm`. */
export const hourLabel = (h: number | null) => (h === null ? null : `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'am' : 'pm'}`);
