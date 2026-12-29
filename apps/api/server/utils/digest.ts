/**
 * Custom digest: settings, generation, storage, delivery.
 *
 * Two Parse classes (both created on first save, owner-only ACL):
 *
 *   digestSettings  one row per user. Schedule, delivery, AI source, the
 *                   private feed token and the next-run timestamps the
 *                   dispatchers query.
 *   digests         one row per generated digest. `payload` is the full
 *                   `DigestPayload` (see digestCore.ts), so the list, the
 *                   viewer, the email and the Atom feed all read the same row.
 *
 * The pure parts (schedule maths, prompt, parser, renderers) are in
 * digestCore.ts and bookmarkStats.ts. See docs/digest-feature-architecture.md.
 */

import { siteUrl } from './site';
import Parse from 'parse/node.js';
import { HTTPError } from 'nitro/h3';
import { initParseForBoards, makeOwnerAcl } from './boardUtils';
import { getOpenAI, getTextModel } from './aiClients';
import { aiWritingModel } from './aiWriting';
import { getAiLanguage } from './aiLanguage';
import { sendEmail } from './serverUtils';
import { RSS_ITEMS, RSS_FEEDS } from './rssUtils';
import {
  DEFAULT_DIGEST_SETTINGS, SUGGESTED_TIMES, buildDigestMessages, buildFallbackDigest, digestWindow, newFeedToken,
  nextDigestRun, parseDigestAnswer, pickCandidates, renderDigestHtml, sanitizePayload,
  type CandidateItem, type DigestFrequency, type DigestPayload, type DigestSettings, type StatsEmailFrequency,
} from './digestCore';
import { computeBookmarkStats, PERIOD_DAYS, HEATMAP_DAYS, type ActivityInput, type BookmarkStats, type StatsPeriod, type StatsRow } from './bookmarkStats';
import { statsDigestEmail } from '../../emailTemplates/statsDigestTemplate';
import { userHasPlanFeature } from './plans';
import { notifyDigest } from './digestPush';

export const DIGEST_SETTINGS_CLASS = 'digestSettings';
export const DIGESTS_CLASS = 'digests';

/** Reasoning models spend tokens before the answer; too low a cap gives an empty reply. */
const DIGEST_MAX_TOKENS = 4_000;
/** Manual "generate now" cooldown, so a button cannot become a cost loop. */
export const MANUAL_COOLDOWN_MS = 10 * 60_000;

const Settings = Parse.Object.extend(DIGEST_SETTINGS_CLASS);
const Digests = Parse.Object.extend(DIGESTS_CLASS);

const userPointer = (objectId: string) => ({ __type: 'Pointer', className: '_User', objectId }) as any;

const websiteUrl = siteUrl;
const backendUrl = () => (process.env.VITE_BACKEND_URL || 'http://localhost:3003').replace(/\/+$/, '');

export const digestOpenUrl = (id: string) => `${websiteUrl()}/digest/${id}`;
export const insightsUrl = (period: StatsPeriod = 'weekly') => `${websiteUrl()}/insights?period=${period}`;
export const feedUrl = (token: string) => `${backendUrl()}/v1/public/digest/feed/${token}`;
export const unsubscribeUrl = (token: string, kind: 'digest' | 'stats') =>
  `${backendUrl()}/v1/public/digest/unsubscribe/${token}?kind=${kind}`;

// ─── Settings ────────────────────────────────────────────────────────────────

export async function getSettingsRow(userId: string): Promise<Parse.Object | undefined> {
  initParseForBoards();
  return new Parse.Query(Settings).equalTo('user', userPointer(userId)).first({ useMasterKey: true });
}

function statsNextAfter(frequency: StatsEmailFrequency, timezone: string, from: Date = new Date()): Date | null {
  if (frequency === 'off') return null;
  // Weekly: Monday morning. Monthly: the first Monday of a month, same hour.
  const base = nextDigestRun({ frequency: 'weekly', time: '08:00', weekday: 1, timezone }, from);
  if (frequency === 'weekly') return base;
  let candidate = base;
  for (let i = 0; i < 6 && candidate.getUTCDate() > 7; i++) {
    candidate = nextDigestRun({ frequency: 'weekly', time: '08:00', weekday: 1, timezone }, new Date(candidate.getTime() + 1000));
  }
  return candidate;
}

/**
 * The user's settings row, created with defaults on first touch. The stats
 * email is on by default, so a new row starts with it scheduled.
 */
export async function ensureSettingsRow(userId: string, timezone?: string): Promise<Parse.Object> {
  const existing = await getSettingsRow(userId);
  if (existing) return existing;
  const row = new Settings();
  const tz = timezone || DEFAULT_DIGEST_SETTINGS.timezone;
  row.set('user', userPointer(userId));
  row.set('enabled', DEFAULT_DIGEST_SETTINGS.enabled);
  row.set('frequency', DEFAULT_DIGEST_SETTINGS.frequency);
  row.set('time', DEFAULT_DIGEST_SETTINGS.time);
  row.set('weekday', DEFAULT_DIGEST_SETTINGS.weekday);
  row.set('timezone', tz);
  row.set('delivery', DEFAULT_DIGEST_SETTINGS.delivery);
  row.set('aiSource', DEFAULT_DIGEST_SETTINGS.aiSource);
  row.set('style', DEFAULT_DIGEST_SETTINGS.style);
  row.set('statsEmail', DEFAULT_DIGEST_SETTINGS.statsEmail);
  row.set('statsNextRunAt', statsNextAfter(DEFAULT_DIGEST_SETTINGS.statsEmail, tz));
  row.set('feedToken', newFeedToken());
  row.setACL(makeOwnerAcl(userId));
  try {
    return await row.save(null, { useMasterKey: true });
  } catch (error) {
    // Two devices opening settings at once: the loser reads the winner's row.
    const raced = await getSettingsRow(userId);
    if (raced) return raced;
    throw error;
  }
}

export function settingsOf(row: Parse.Object): DigestSettings {
  return {
    enabled: row.get('enabled') === true,
    frequency: row.get('frequency') || DEFAULT_DIGEST_SETTINGS.frequency,
    time: row.get('time') || DEFAULT_DIGEST_SETTINGS.time,
    weekday: typeof row.get('weekday') === 'number' ? row.get('weekday') : DEFAULT_DIGEST_SETTINGS.weekday,
    timezone: row.get('timezone') || DEFAULT_DIGEST_SETTINGS.timezone,
    delivery: { ...DEFAULT_DIGEST_SETTINGS.delivery, ...(row.get('delivery') || {}), inApp: true },
    aiSource: row.get('aiSource') || DEFAULT_DIGEST_SETTINGS.aiSource,
    style: row.get('style') || DEFAULT_DIGEST_SETTINGS.style,
    statsEmail: row.get('statsEmail') || DEFAULT_DIGEST_SETTINGS.statsEmail,
  };
}

/**
 * Server-written (LLM) digests are a paid feature, the same entitlement as the
 * feed-item summaries (`aiSummaries`). Free accounts keep the feature: their
 * digest is the no-AI fallback (`buildFallbackDigest`), which costs no model call.
 */
export const canUseServerAi = (userId: string): Promise<boolean> => userHasPlanFeature(userId, 'aiSummaries');

/** The settings as the API returns them, with whether this account's server AI is on. */
export async function settingsResponse(userId: string, row: Parse.Object) {
  return serializeSettings(row, await canUseServerAi(userId).catch(() => false));
}

export function serializeSettings(row: Parse.Object, serverAiAllowed: boolean = true) {
  const iso = (v: any) => v?.toISOString?.() ?? null;
  return {
    ...settingsOf(row),
    /** False on the free plan: `aiSource: "server"` then writes the no-AI fallback digest. */
    serverAiAllowed,
    nextRunAt: row.get('enabled') === true ? iso(row.get('nextRunAt')) : null,
    lastRunAt: iso(row.get('lastRunAt')),
    lastError: row.get('lastError') || null,
    statsNextRunAt: row.get('statsEmail') === 'off' ? null : iso(row.get('statsNextRunAt')),
    feedUrl: feedUrl(row.get('feedToken')),
  };
}

/** Applies a cleaned patch and reschedules whatever it affects. */
export async function updateSettings(userId: string, patch: Partial<DigestSettings>): Promise<Parse.Object> {
  const row = await ensureSettingsRow(userId, patch.timezone);
  const before = settingsOf(row);
  const next: DigestSettings = { ...before, ...patch, delivery: { ...before.delivery, ...(patch.delivery || {}), inApp: true } };

  // A new cadence without its own time takes that cadence's usual time.
  if (patch.frequency && patch.frequency !== before.frequency && !patch.time) {
    next.time = SUGGESTED_TIMES[patch.frequency];
  }
  for (const key of Object.keys(next) as Array<keyof DigestSettings>) row.set(key, next[key]);

  const scheduleChanged = next.frequency !== before.frequency || next.time !== before.time
    || next.weekday !== before.weekday || next.timezone !== before.timezone;
  if (next.enabled && (!before.enabled || scheduleChanged || !row.get('nextRunAt'))) {
    row.set('nextRunAt', nextDigestRun(next));
  }
  if (next.statsEmail !== before.statsEmail || next.timezone !== before.timezone) {
    row.set('statsNextRunAt', statsNextAfter(next.statsEmail, next.timezone));
  }
  return row.save(null, { useMasterKey: true });
}

export async function rotateFeedToken(userId: string): Promise<Parse.Object> {
  const row = await ensureSettingsRow(userId);
  row.set('feedToken', newFeedToken());
  return row.save(null, { useMasterKey: true });
}

export async function findSettingsByToken(token: string): Promise<Parse.Object | undefined> {
  initParseForBoards();
  return new Parse.Query(Settings).equalTo('feedToken', token).first({ useMasterKey: true });
}

// ─── Candidates ──────────────────────────────────────────────────────────────

/**
 * New articles from the user's active subscriptions in the window. Items from
 * before the user subscribed are left out, same as the unread counter.
 */
export async function gatherCandidates(userId: string, from: Date, to: Date): Promise<CandidateItem[]> {
  initParseForBoards();
  const subs = await new Parse.Query('rssSubscriptions')
    .equalTo('user', userPointer(userId))
    .notEqualTo('isDeleted', true)
    .include('feed')
    .limit(1000)
    .find({ useMasterKey: true });
  if (!subs.length) return [];

  const feedMeta = new Map<string, { title: string; icon: string | null; since: Date | null }>();
  for (const sub of subs) {
    const feed = sub.get('feed');
    if (!feed) continue;
    feedMeta.set(feed.id, {
      title: sub.get('customTitle') || feed.get('title') || feed.get('feedUrl') || 'Feed',
      icon: feed.get('iconUrl') || null,
      since: sub.get('subscribedAt') || null,
    });
  }

  const feedPointers = [...feedMeta.keys()].map((id) => ({ __type: 'Pointer', className: RSS_FEEDS, objectId: id }) as any);
  const rows = await new Parse.Query(RSS_ITEMS)
    .containedIn('feed', feedPointers)
    .greaterThan('publishedAt', from)
    .lessThanOrEqualTo('publishedAt', to)
    .descending('publishedAt')
    .limit(600)
    .find({ useMasterKey: true });

  const out: CandidateItem[] = [];
  for (const row of rows) {
    const meta = feedMeta.get(row.get('feed')?.id);
    if (!meta) continue;
    const publishedAt: Date | undefined = row.get('publishedAt');
    if (meta.since && publishedAt && publishedAt < meta.since) continue;
    const link = row.get('link');
    const title = row.get('title');
    if (!link || !title) continue;
    const summary = row.get('aiSummary');
    out.push({
      id: row.id,
      title,
      link,
      source: meta.title,
      sourceIcon: meta.icon,
      image: row.get('imageUrl') || null,
      publishedAt: publishedAt?.toISOString() ?? null,
      text: (typeof summary === 'string' && summary) || row.get('rssContentText') || '',
    });
  }
  return out;
}

// ─── Generation ──────────────────────────────────────────────────────────────

export interface GenerateResult {
  digestId: string | null;
  payload: DigestPayload | null;
  /** Why nothing was made, when nothing was. */
  skipped?: 'no_articles' | 'cooldown';
  emailed: boolean;
}

/**
 * The digest text from the model. Returns null on any failure so the fallback can step in.
 * A model the endpoint does not serve is refused at once (LiteLLM 400, OpenAI 404), so that case moves on to
 * the default text model. Nothing slower does: the dispatcher's lock has no room for a second long call.
 */
export async function writeWithAi(candidates: CandidateItem[], frequency: DigestFrequency, language: string, period: { from: Date; to: Date }): Promise<DigestPayload | null> {
  for (const model of new Set([getTextModel(aiWritingModel()), getTextModel()])) {
    try {
      const completion = await getOpenAI('digest').chat.completions.create(
        {
          model,
          messages: buildDigestMessages(candidates, frequency, language),
          max_tokens: DIGEST_MAX_TOKENS,
          temperature: 0.5,
        } as any,
        { timeout: 90_000, maxRetries: 1 },
      );
      const answer = completion?.choices?.[0]?.message?.content || '';
      const payload = parseDigestAnswer(answer, candidates, period, model);
      if (!payload) console.error(`[digest] ${model} answer unusable, using the fallback. finish:`, completion?.choices?.[0]?.finish_reason);
      return payload;
    } catch (error: any) {
      console.error(`[digest] ${model} call failed:`, error?.status || '', error?.message);
      if (error?.status !== 400 && error?.status !== 404) return null;
    }
  }
  return null;
}

export async function storeDigest(userId: string, payload: DigestPayload, trigger: 'scheduled' | 'manual' | 'device'): Promise<Parse.Object> {
  const row = new Digests();
  row.set('user', userPointer(userId));
  row.set('title', payload.title);
  row.set('payload', payload);
  row.set('aiSource', payload.ai.source);
  row.set('trigger', trigger);
  row.set('periodFrom', new Date(payload.period.from));
  row.set('periodTo', new Date(payload.period.to));
  row.set('itemCount', payload.stats.items);
  row.setACL(makeOwnerAcl(userId));
  return row.save(null, { useMasterKey: true });
}

export async function accountEmail(userId: string): Promise<{ email: string | null; name: string }> {
  const user = await new Parse.Query(Parse.User).get(userId, { useMasterKey: true }).catch(() => null);
  const email = user?.get('email') || null;
  return { email, name: user?.get('name') || user?.get('firstName') || '' };
}

export async function emailDigest(userId: string, row: Parse.Object, token: string): Promise<boolean> {
  const { email } = await accountEmail(userId);
  if (!email) return false;
  const payload = row.get('payload') as DigestPayload;
  const html = renderDigestHtml(payload, { openUrl: digestOpenUrl(row.id), unsubscribeUrl: unsubscribeUrl(token, 'digest') });
  const text = `${payload.title}\n${payload.tagline}\n\n${payload.intro}\n\n${digestOpenUrl(row.id)}`;
  const result = await sendEmail({ userEmail: email, emailHtml: html, subject: payload.title, name: '', text });
  return result?.success === true;
}

/**
 * Writes this user's digest now: gathers articles since the last one, has the
 * model group and summarise them (the deterministic fallback when it cannot),
 * stores the row and, when asked, emails it.
 */
export async function generateDigest(userId: string, options: { trigger: 'scheduled' | 'manual'; ignoreCooldown?: boolean } = { trigger: 'manual' }): Promise<GenerateResult> {
  const row = await ensureSettingsRow(userId);
  const settings = settingsOf(row);
  const now = new Date();

  const lastRunAt: Date | null = row.get('lastRunAt') || null;
  if (options.trigger === 'manual' && !options.ignoreCooldown && lastRunAt && now.getTime() - lastRunAt.getTime() < MANUAL_COOLDOWN_MS) {
    return { digestId: null, payload: null, skipped: 'cooldown', emailed: false };
  }

  const period = digestWindow(settings.frequency, lastRunAt, now);
  const all = await gatherCandidates(userId, period.from, period.to);
  const candidates = pickCandidates(all);
  if (!candidates.length) {
    row.set('lastError', null);
    if (options.trigger === 'scheduled') row.set('lastRunAt', now);
    await row.save(null, { useMasterKey: true });
    return { digestId: null, payload: null, skipped: 'no_articles', emailed: false };
  }

  // Free accounts never reach the model: the plan is checked before the call.
  const serverAi = await canUseServerAi(userId).catch(() => false);
  const language = serverAi ? await getAiLanguage(userId) : '';
  const payload = (serverAi ? await writeWithAi(candidates, settings.frequency, language, period) : null)
    ?? buildFallbackDigest(candidates, settings.frequency, period);
  if (!payload) return { digestId: null, payload: null, skipped: 'no_articles', emailed: false };

  const stored = await storeDigest(userId, payload, options.trigger);
  row.set('lastRunAt', now);
  row.set('lastError', null);
  await row.save(null, { useMasterKey: true });

  let emailed = false;
  if (settings.delivery.email) {
    emailed = await emailDigest(userId, stored, row.get('feedToken')).catch((error) => {
      console.error('[digest] email failed:', error?.message);
      return false;
    });
  }
  // Push when the user wants notifications. Never throws; a no-op until APNs is configured.
  if (settings.delivery.notification) await notifyDigest(userId, stored.id, payload);
  return { digestId: stored.id, payload, emailed };
}

/** A digest a device wrote with its own model: validated, stored, and emailed if asked. */
export async function acceptDeviceDigest(userId: string, input: unknown): Promise<{ digestId: string; emailed: boolean }> {
  const payload = sanitizePayload(input, { source: 'device', model: null });
  if (!payload) throw new HTTPError({ statusCode: 400, statusMessage: 'That digest has no readable articles' });
  payload.ai.source = 'device';
  const row = await ensureSettingsRow(userId);
  const stored = await storeDigest(userId, payload, 'device');
  row.set('lastRunAt', new Date());
  await row.save(null, { useMasterKey: true });
  let emailed = false;
  if (settingsOf(row).delivery.email) {
    emailed = await emailDigest(userId, stored, row.get('feedToken')).catch(() => false);
  }
  return { digestId: stored.id, emailed };
}

// ─── Reading ─────────────────────────────────────────────────────────────────

export function serializeDigest(row: Parse.Object, withPayload: boolean) {
  const payload = row.get('payload') as DigestPayload;
  return {
    id: row.id,
    title: row.get('title') || payload?.title || 'Digest',
    tagline: payload?.tagline || '',
    aiSource: row.get('aiSource') || payload?.ai?.source || 'server',
    itemCount: row.get('itemCount') ?? payload?.stats?.items ?? 0,
    periodFrom: row.get('periodFrom')?.toISOString?.() ?? null,
    periodTo: row.get('periodTo')?.toISOString?.() ?? null,
    createdAt: row.createdAt?.toISOString?.() ?? null,
    ...(withPayload ? { payload } : { cover: payload?.sections?.[0]?.items?.[0]?.image ?? null }),
  };
}

export async function listDigests(userId: string, options: { limit?: number; before?: string | null } = {}) {
  initParseForBoards();
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const query = new Parse.Query(Digests).equalTo('user', userPointer(userId)).descending('createdAt').limit(limit + 1);
  if (options.before && !Number.isNaN(Date.parse(options.before))) query.lessThan('createdAt', new Date(options.before));
  const rows = await query.find({ useMasterKey: true });
  const page = rows.slice(0, limit);
  return {
    digests: page.map((r) => serializeDigest(r, false)),
    nextBefore: rows.length > limit ? page[page.length - 1].createdAt?.toISOString() ?? null : null,
  };
}

export async function getDigestRow(userId: string, id: string): Promise<Parse.Object> {
  initParseForBoards();
  const row = await new Parse.Query(Digests).equalTo('user', userPointer(userId)).equalTo('objectId', id).first({ useMasterKey: true });
  if (!row) throw new HTTPError({ statusCode: 404, statusMessage: 'Digest not found' });
  return row;
}

// ─── Dispatch ────────────────────────────────────────────────────────────────

/**
 * Settings whose digest is due and that want the server to write it. Users on
 * `device` AI write their own and upload it. The caller advances `nextRunAt`
 * (see `claimDue`) before generating so a slow run is not picked up twice.
 */
export async function findDueDigests(limit: number): Promise<Parse.Object[]> {
  initParseForBoards();
  return new Parse.Query(Settings)
    .equalTo('enabled', true)
    .equalTo('aiSource', 'server')
    .lessThanOrEqualTo('nextRunAt', new Date())
    .ascending('nextRunAt')
    .limit(limit)
    .find({ useMasterKey: true });
}

/** Moves `nextRunAt` to the next occurrence. Returns false when someone else got there first. */
export async function claimDue(row: Parse.Object): Promise<boolean> {
  const before = row.get('nextRunAt') as Date | undefined;
  const fresh = await new Parse.Query(Settings).get(row.id, { useMasterKey: true }).catch(() => null);
  if (!fresh || fresh.get('nextRunAt')?.getTime() !== before?.getTime()) return false;
  fresh.set('nextRunAt', nextDigestRun(settingsOf(fresh)));
  await fresh.save(null, { useMasterKey: true });
  return true;
}

export async function findDueStatsEmails(limit: number): Promise<Parse.Object[]> {
  initParseForBoards();
  return new Parse.Query(Settings)
    .containedIn('statsEmail', ['weekly', 'monthly'])
    .lessThanOrEqualTo('statsNextRunAt', new Date())
    .ascending('statsNextRunAt')
    .limit(limit)
    .find({ useMasterKey: true });
}

// ─── Bookmark stats ──────────────────────────────────────────────────────────

const isHiddenRow = (r: Parse.Object): boolean => {
  const hidden = r.get('hiddenFrom');
  return Boolean(Array.isArray(hidden) ? hidden.length : hidden); // Private stays private
};

const STATS_COLUMNS = ['createdAt', 'type', 'tags', 'url', 'siteTitle', 'aiSummary', 'hiddenFrom', 'OGImage', 'openedAt'];

function statsRow(r: Parse.Object): StatsRow {
  const summary = r.get('aiSummary');
  return {
    id: r.id,
    createdAt: r.createdAt as Date,
    type: r.get('type') || 'website',
    tags: r.get('tags') || [],
    url: r.get('url') || null,
    title: r.get('siteTitle') || null,
    summary: typeof summary === 'string' ? summary : null,
    image: r.get('OGImage') || null,
    openedAt: r.get('openedAt') || null,
  };
}

const liveWebsites = (userId: string) =>
  new Parse.Query('websites').equalTo('user', userPointer(userId)).notEqualTo('isDeleted', true);

/** The saves a stats run needs: the period, the one before it, and the heatmap's 26 weeks. */
export async function loadStatsRows(userId: string, period: StatsPeriod, now: Date): Promise<{ rows: StatsRow[]; allTime: number }> {
  initParseForBoards();
  const days = Math.max(PERIOD_DAYS[period] * 2, HEATMAP_DAYS);
  const since = new Date(now.getTime() - days * 86_400_000);

  const allTime = await liveWebsites(userId).count({ useMasterKey: true }).catch(() => 0);
  const rows: StatsRow[] = [];
  let cursor: Date | null = null;
  // Newest first, paged by createdAt: skip() gets slow and capped on large libraries.
  for (let page = 0; page < 10; page++) {
    const q = liveWebsites(userId)
      .greaterThan('createdAt', since)
      .descending('createdAt')
      .limit(1000)
      .select(STATS_COLUMNS);
    if (cursor) q.lessThan('createdAt', cursor);
    const batch = await q.find({ useMasterKey: true });
    for (const r of batch) if (!isHiddenRow(r)) rows.push(statsRow(r));
    if (batch.length < 1000) break;
    cursor = batch[batch.length - 1].createdAt as Date;
  }
  return { rows, allTime };
}

/**
 * What the user opened, read and finished in the period. A part that cannot be counted is 0 rather than an
 * error: the rest of the stats are still worth showing.
 */
export async function loadActivity(userId: string, period: StatsPeriod, now: Date): Promise<ActivityInput> {
  initParseForBoards();
  const from = new Date(now.getTime() - PERIOD_DAYS[period] * 86_400_000);
  const zero = (what: string) => (error: any) => { console.error(`[digest] counting ${what} failed:`, error?.message); return 0; };
  // Counted like the to-do filter counts them: without the hidden ones.
  const todos = (status: 'todo' | 'done') =>
    liveWebsites(userId).equalTo('todoStatus', status).notContainedIn('hiddenFrom', ['library', 'everywhere', 'board']);
  // ponytail: opened is capped at 1000 a period, which a person does not reach.
  const [opened, articlesRead, todosDone, todosOpen] = await Promise.all([
    liveWebsites(userId).greaterThanOrEqualTo('openedAt', from).descending('openedAt').limit(1000).select(STATS_COLUMNS)
      .find({ useMasterKey: true }).catch((error) => { zero('opened bookmarks')(error); return [] as Parse.Object[]; }),
    new Parse.Query('rssReadMarks').equalTo('user', userPointer(userId)).greaterThanOrEqualTo('readAt', from)
      .count({ useMasterKey: true }).catch(zero('articles read')),
    todos('done').greaterThanOrEqualTo('doneAt', from).count({ useMasterKey: true }).catch(zero('finished to-dos')),
    todos('todo').count({ useMasterKey: true }).catch(zero('open to-dos')),
  ]);
  return { opened: opened.filter((r) => !isHiddenRow(r)).map(statsRow), articlesRead, todosDone, todosOpen };
}

export async function statsForUser(userId: string, period: StatsPeriod, timezone?: string, now: Date = new Date()): Promise<BookmarkStats> {
  const settings = await getSettingsRow(userId);
  const tz = timezone || settings?.get('timezone') || 'UTC';
  const [{ rows, allTime }, activity] = await Promise.all([loadStatsRows(userId, period, now), loadActivity(userId, period, now)]);
  return computeBookmarkStats(rows, { period, now, timezone: tz, allTime, activity });
}

/** Sends the stats email now and schedules the next one. Returns false when there is nobody to send to. */
export async function sendStatsEmail(userId: string, options: { reschedule?: boolean } = {}): Promise<boolean> {
  const row = await ensureSettingsRow(userId);
  const settings = settingsOf(row);
  const period: StatsPeriod = settings.statsEmail === 'monthly' ? 'monthly' : 'weekly';
  const { email } = await accountEmail(userId);

  if (options.reschedule) {
    row.set('statsNextRunAt', statsNextAfter(settings.statsEmail, settings.timezone));
    row.set('statsLastSentAt', new Date());
    await row.save(null, { useMasterKey: true });
  }
  if (!email) return false;

  const stats = await statsForUser(userId, period, settings.timezone);
  // Nothing saved in a quiet week and nothing in the library: not worth an email.
  if (stats.total === 0 && stats.allTime === 0) return false;
  const mail = statsDigestEmail(stats, { insightsUrl: insightsUrl(period), unsubscribeUrl: unsubscribeUrl(row.get('feedToken'), 'stats') });
  const result = await sendEmail({ userEmail: email, emailHtml: mail.html, subject: mail.subject, name: '', text: mail.text });
  return result?.success === true;
}

/** One-click opt-out from an email footer, authorised by the private token. */
export async function optOutByToken(token: string, kind: 'digest' | 'stats'): Promise<boolean> {
  const row = await findSettingsByToken(token);
  if (!row) return false;
  if (kind === 'stats') {
    row.set('statsEmail', 'off');
    row.set('statsNextRunAt', null);
  } else {
    row.set('delivery', { ...settingsOf(row).delivery, email: false });
  }
  await row.save(null, { useMasterKey: true });
  return true;
}
