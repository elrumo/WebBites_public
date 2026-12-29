/**
 * `npm run test:digest` — the pure half of the custom digest: schedule maths,
 * settings cleaning, the model-answer parser, the fallback, the payload
 * sanitiser, the Atom/HTML renderers, and the bookmark stats.
 */
import assert from 'node:assert/strict';
import {
  nextDigestRun, digestWindow, sanitizeSettingsPatch, extractJsonObject, parseDigestAnswer, buildFallbackDigest,
  pickCandidates, sanitizePayload, renderAtomFeed, renderDigestHtml, newFeedToken, isWellFormedFeedToken, zonedTimeToUtc,
  type CandidateItem,
} from './digestCore';
import { computeBookmarkStats, computeStreaks, classifyBookmarker, type StatsRow } from './bookmarkStats';
import { statsDigestEmail } from '../../emailTemplates/statsDigestTemplate';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jwtVerify, decodeProtectedHeader, decodeJwt } from 'jose';
import Parse from 'parse/node.js';
import { loadApnsConfig, apnsJwt, resetApnsTokenCache, sendApnsAlert, buildApnsPayload, isDeadToken, type ApnsConfig } from './apns';
import { parsePushTokenBody, pushDigestToDevices, digestAlert } from './digestPush';
import { userHasPlanFeature, clearUserFeatureMemo } from './plans';
import dispatchTask from '../tasks/digest/dispatch';
import { writeWithAi } from './digest';

// ── Schedule ─────────────────────────────────────────────────────────────────
// 07:30 in Madrid in January is 06:30 UTC; in July (CEST) it is 05:30 UTC.
assert.equal(zonedTimeToUtc(2026, 1, 15, 7, 30, 'Europe/Madrid').toISOString(), '2026-01-15T06:30:00.000Z');
assert.equal(zonedTimeToUtc(2026, 7, 15, 7, 30, 'Europe/Madrid').toISOString(), '2026-07-15T05:30:00.000Z');

const madrid = { frequency: 'morning' as const, time: '07:30', weekday: 1, timezone: 'Europe/Madrid' };
// Before today's time: later today. After: tomorrow.
assert.equal(nextDigestRun(madrid, new Date('2026-01-15T05:00:00Z')).toISOString(), '2026-01-15T06:30:00.000Z');
assert.equal(nextDigestRun(madrid, new Date('2026-01-15T06:30:00Z')).toISOString(), '2026-01-16T06:30:00.000Z');
// Across the spring DST change the wall clock holds at 07:30.
assert.equal(nextDigestRun(madrid, new Date('2026-03-28T10:00:00Z')).toISOString(), '2026-03-29T05:30:00.000Z');
// Weekly: Monday 09:00 in New York. 2026-01-15 is a Thursday.
const weekly = { frequency: 'weekly' as const, time: '09:00', weekday: 1, timezone: 'America/New_York' };
assert.equal(nextDigestRun(weekly, new Date('2026-01-15T12:00:00Z')).toISOString(), '2026-01-19T14:00:00.000Z');
// An invalid zone or time degrades to UTC / the cadence's usual time, never throws.
assert.ok(nextDigestRun({ frequency: 'daily', time: 'nope', weekday: 0, timezone: 'Mars/Base' }, new Date('2026-01-15T12:00:00Z')) > new Date('2026-01-15T12:00:00Z'));

// Window: never below 6 h, never above the cadence plus slack.
const now = new Date('2026-01-15T12:00:00Z');
assert.equal(digestWindow('daily', new Date('2026-01-15T11:00:00Z'), now).from.toISOString(), '2026-01-15T06:00:00.000Z');
assert.equal(digestWindow('daily', new Date('2025-12-01T00:00:00Z'), now).from.toISOString(), '2026-01-13T12:00:00.000Z');
assert.equal(digestWindow('weekly', null, now).from.toISOString(), '2026-01-07T12:00:00.000Z');

// ── Settings ─────────────────────────────────────────────────────────────────
assert.deepEqual(sanitizeSettingsPatch({ enabled: 'yes', frequency: 'hourly', time: '25:00', weekday: 9, timezone: 'x', style: 'neon' }), {});
const patch = sanitizeSettingsPatch({ enabled: true, frequency: 'weekly', time: '08:15', weekday: 0, timezone: 'Europe/Madrid', aiSource: 'device', delivery: { email: true, inApp: false }, junk: 1 });
assert.equal(patch.frequency, 'weekly');
assert.equal(patch.aiSource, 'device');
assert.equal(patch.delivery?.inApp, true, 'in-app delivery cannot be switched off');
assert.equal(patch.delivery?.email, true);
assert.ok(!('junk' in patch));

// Tokens
const token = newFeedToken();
assert.ok(isWellFormedFeedToken(token));
assert.notEqual(token, newFeedToken());
assert.ok(!isWellFormedFeedToken(token.toUpperCase()) && !isWellFormedFeedToken('short'));

// ── Digest assembly ──────────────────────────────────────────────────────────
const mk = (n: number, source = 'Feed A', extra: Partial<CandidateItem> = {}): CandidateItem => ({
  id: `i${n}`, title: `Article ${n}`, link: `https://example.com/${n}`, source, sourceIcon: null, image: null,
  publishedAt: new Date(Date.UTC(2026, 0, 15, 12 - n)).toISOString(), text: `Body of article ${n}`, ...extra,
});
const candidates = [mk(1), mk(2), mk(3, 'Feed B'), mk(4, 'Feed B'), mk(5, 'Feed C')];
const period = { from: new Date('2026-01-14T12:00:00Z'), to: now };

assert.equal(pickCandidates(Array.from({ length: 20 }, (_, i) => mk(i)), 6).length, 6, 'one noisy feed is capped');
assert.equal(pickCandidates([...Array.from({ length: 20 }, (_, i) => mk(i)), mk(99, 'Quiet')], 6).some((c) => c.source === 'Quiet'), true);

const fallback = buildFallbackDigest(candidates, 'morning', period)!;
assert.equal(fallback.ai.source, 'fallback');
assert.equal(fallback.sections.length, 3);
assert.equal(fallback.stats.items, 5);
assert.equal(buildFallbackDigest([], 'daily', period), null);

// JSON extraction survives fences, chatter and braces inside strings.
assert.deepEqual(extractJsonObject('Sure!\n```json\n{"a": "x}y", "b": {"c": 1}}\n```'), { a: 'x}y', b: { c: 1 } });
assert.equal(extractJsonObject('no json here'), null);
assert.equal(extractJsonObject('{"a": '), null);

const answer = JSON.stringify({
  title: 'The week the feeds got loud', tagline: 'Three things', intro: 'Hello.',
  sections: [
    { heading: 'Big', blurb: 'b', items: [{ id: 'i1', blurb: 'Because.' }, { id: 'i3', blurb: 'Also.' }, { id: 'ghost', blurb: 'invented' }] },
    { heading: 'Dup', items: [{ id: 'i1', blurb: 'again' }, { id: 'i5' }] },
  ],
});
const parsed = parseDigestAnswer(`\`\`\`json\n${answer}\n\`\`\``, candidates, period, 'm')!;
assert.equal(parsed.title, 'The week the feeds got loud');
assert.deepEqual(parsed.sections.map((s) => s.items.map((i) => i.id)), [['i1', 'i3'], ['i5']], 'invented ids and repeats are dropped');
assert.equal(parsed.sections[0].items[0].link, 'https://example.com/1', 'links come from the candidates, not the model');
assert.equal(parsed.ai.source, 'server');
assert.equal(parseDigestAnswer('{"sections": [{"heading": "x", "items": [{"id": "ghost"}]}]}', candidates, period, null), null);
assert.equal(parseDigestAnswer('I cannot do that', candidates, period, null), null);

// The sanitiser is the gate for device uploads.
const dirty = sanitizePayload({
  title: 'T'.repeat(500), sections: [{ heading: 'H', items: [
    { id: 'a', title: 'ok', link: 'https://x.test/a', image: 'javascript:alert(1)' },
    { id: 'b', title: 'bad link', link: 'javascript:alert(1)' },
    { id: 'a', title: 'duplicate id', link: 'https://x.test/c' },
  ] }, { heading: 'empty', items: [] }],
}, { source: 'device', model: null })!;
assert.equal(dirty.title.length <= 140, true);
assert.equal(dirty.sections.length, 1);
assert.equal(dirty.sections[0].items.length, 1);
assert.equal(dirty.sections[0].items[0].image, null);
assert.equal(sanitizePayload({ sections: [] }), null);
assert.equal(sanitizePayload('nope'), null);

// ── Renderers ────────────────────────────────────────────────────────────────
const evil = sanitizePayload({ title: '<script>alert(1)</script>', sections: [{ heading: 'A & B', items: [{ id: 'z', title: 'x "quoted"', link: 'https://x.test/?a=1&b=2' }] }] })!;
const html = renderDigestHtml(evil, { openUrl: 'https://webbites.io/digest/1' });
assert.ok(!html.includes('<script>'), 'titles are escaped');
assert.ok(html.includes('&lt;script&gt;') && html.includes('A &amp; B'));
const atom = renderAtomFeed({ selfUrl: 'https://api/x', siteUrl: 'https://webbites.io', feedId: 'f', entries: [{ id: 'd1', createdAt: now, payload: evil }], openUrl: (id) => `https://webbites.io/digest/${id}` });
assert.ok(atom.startsWith('<?xml') && atom.includes('<entry>') && atom.includes('urn:webbites:digest:d1'));
assert.ok(!atom.includes('<script>'));
assert.ok(renderAtomFeed({ selfUrl: 's', siteUrl: 'u', feedId: 'f', entries: [], openUrl: () => '' }).includes('</feed>'), 'an empty feed is still a valid feed');

// ── Stats ────────────────────────────────────────────────────────────────────
const at = (iso: string, extra: Partial<StatsRow> = {}): StatsRow => ({
  createdAt: new Date(iso), type: 'website', tags: [], url: 'https://www.example.com/a', title: 'T', summary: null, ...extra,
});
const statsNow = new Date('2026-01-15T12:00:00Z'); // a Thursday
const rows: StatsRow[] = [
  at('2026-01-15T09:00:00Z', { type: 'video', tags: ['design', 'ux'], url: 'https://youtube.com/1' }),
  at('2026-01-14T09:00:00Z', { type: 'video', tags: ['design'], url: 'https://youtube.com/2' }),
  at('2026-01-13T09:00:00Z', { type: 'video', tags: ['design'], url: 'https://youtube.com/3' }),
  at('2026-01-12T20:00:00Z', { type: 'website', tags: ['css'] }),
  at('2026-01-02T20:00:00Z', { type: 'website' }), // previous week
];
const weeklyStats = computeBookmarkStats(rows, { period: 'weekly', now: statsNow, timezone: 'UTC', allTime: 40 });
assert.equal(weeklyStats.total, 4);
assert.equal(weeklyStats.previousTotal, 0 + rows.filter((r) => r.createdAt < new Date('2026-01-08T12:00:00Z') && r.createdAt >= new Date('2026-01-01T12:00:00Z')).length);
assert.equal(weeklyStats.types[0].type, 'video');
assert.equal(weeklyStats.types[0].pct, 75);
assert.equal(weeklyStats.topTags[0].tag, 'design');
assert.equal(weeklyStats.topTags[0].count, 3);
assert.equal(weeklyStats.topDomains[0].domain, 'youtube.com');
assert.equal(weeklyStats.streak.current, 4);
assert.equal(weeklyStats.streak.longest, 4);
assert.equal(weeklyStats.heatmap.length, 182);
assert.equal(weeklyStats.heatmap[weeklyStats.heatmap.length - 1].date, '2026-01-15');
assert.equal(weeklyStats.heatmap[weeklyStats.heatmap.length - 1].count, 1);
assert.equal(weeklyStats.bookmarkerType.id, 'video_binger');
assert.equal(weeklyStats.rhythm.busiestHour, 9);
assert.ok(weeklyStats.summary.includes('4 bookmarks') && weeklyStats.summary.includes('#design'));
assert.equal(computeBookmarkStats([], { period: 'weekly', now: statsNow }).bookmarkerType.id, 'newcomer');
assert.ok(computeBookmarkStats([], { period: 'monthly', now: statsNow }).summary.includes('did not save'));

// What was done with the bookmarks: opened counts older saves too, unopened only the period's.
const active = computeBookmarkStats([
  at('2026-01-15T09:00:00Z', { id: 'a', openedAt: statsNow, image: 'https://i/a.png' }),
  at('2026-01-14T09:00:00Z', { id: 'b', title: null }),
], {
  period: 'weekly', now: statsNow,
  activity: { opened: [at('2025-11-01T09:00:00Z', { id: 'old', openedAt: statsNow }), at('2026-01-15T09:00:00Z', { id: 'a', openedAt: statsNow })], articlesRead: 7, todosDone: 1, todosOpen: 3 },
});
assert.deepEqual(
  [active.activity.opened, active.activity.unopened, active.activity.articlesRead, active.activity.todosDone, active.activity.todosOpen],
  [2, 1, 7, 1, 3],
);
assert.deepEqual(active.activity.savedItems.map((i) => [i.id, i.title, i.image]), [['a', 'T', 'https://i/a.png'], ['b', 'example.com', null]]);
assert.deepEqual(active.activity.openedItems.map((i) => i.id), ['old', 'a']);
assert.equal(weeklyStats.activity.opened, 0);

// Timezone moves a save across midnight in the heatmap.
const late = computeBookmarkStats([at('2026-01-14T16:00:00Z')], { period: 'weekly', now: statsNow, timezone: 'Asia/Tokyo' });
assert.equal(late.heatmap.filter((d) => d.count).map((d) => d.date).join(), '2026-01-15', 'Tokyo is already on the 15th');

// A streak survives until the day is over; a gap breaks it.
assert.deepEqual(computeStreaks(new Set(['2026-01-13', '2026-01-14']), '2026-01-15'), { current: 2, longest: 2 });
assert.deepEqual(computeStreaks(new Set(['2026-01-10', '2026-01-14']), '2026-01-15'), { current: 1, longest: 1 });

// Bookmarker types: every rule reachable.
const base = { total: 10, typeShare: {}, nightShare: 0, morningShare: 0, weekendShare: 0, taggedShare: 0, uniqueTags: 0, distinctTypes: 1, streak: 0 };
assert.equal(classifyBookmarker({ ...base, typeShare: { image: 0.5 } }).id, 'visual_collector');
assert.equal(classifyBookmarker({ ...base, typeShare: { text: 0.4 } }).id, 'note_taker');
assert.equal(classifyBookmarker({ ...base, typeShare: { pdf: 0.2, article: 0.2 } }).id, 'researcher');
assert.equal(classifyBookmarker({ ...base, nightShare: 0.5 }).id, 'night_owl');
assert.equal(classifyBookmarker({ ...base, morningShare: 0.5 }).id, 'early_bird');
assert.equal(classifyBookmarker({ ...base, taggedShare: 0.9, uniqueTags: 8 }).id, 'librarian');
assert.equal(classifyBookmarker({ ...base, weekendShare: 0.6 }).id, 'weekend_saver');
assert.equal(classifyBookmarker({ ...base, streak: 9 }).id, 'streaker');
assert.equal(classifyBookmarker(base).id, 'explorer');

const mail = statsDigestEmail(weeklyStats, { insightsUrl: 'https://webbites.io/insights', unsubscribeUrl: 'https://api/unsub' });
assert.ok(mail.subject.includes('4 saved'));
assert.ok(mail.html.includes('Video Binger') && mail.html.includes('Stop these emails'));
assert.ok(mail.text.includes('https://api/unsub'));
assert.ok(!mail.html.includes('What you got through'), 'nothing opened, nothing said');
const activeMail = statsDigestEmail(active, { insightsUrl: 'https://webbites.io/insights', unsubscribeUrl: 'https://api/unsub' });
assert.ok(activeMail.text.includes('You opened 2 bookmarks, read 7 feed articles and finished 1 to-do. 1 of what you saved is still unopened.'));


// ── APNs sender (http2 mocked, nothing leaves the process) ───────────────────
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const cfg: ApnsConfig = { keyPem, keyId: 'ABC123DEFG', teamId: 'TEAM123456', bundleId: 'io.webbites.app', environment: 'production' };

async function apnsTests() {
  // Config: all four vars or nothing; PEM inline (with \n escapes) or by path.
  assert.equal(loadApnsConfig({}), null);
  assert.equal(loadApnsConfig({ APNS_KEY_P8: keyPem, APNS_KEY_ID: 'k', APNS_TEAM_ID: 't' } as any), null, 'bundle id missing');
  const envBase = { APNS_KEY_ID: 'k', APNS_TEAM_ID: 't', APNS_BUNDLE_ID: 'b' };
  const inline = loadApnsConfig({ ...envBase, APNS_KEY_P8: keyPem.replace(/\n/g, '\\n') } as any)!;
  assert.equal(inline.keyPem, keyPem, 'escaped newlines are restored');
  assert.equal(inline.environment, 'production', 'APNS_ENV defaults to production');
  const dir = mkdtempSync(join(tmpdir(), 'apns-'));
  writeFileSync(join(dir, 'k.p8'), keyPem);
  assert.equal(loadApnsConfig({ ...envBase, APNS_KEY_P8: join(dir, 'k.p8'), APNS_ENV: 'sandbox' } as any)!.environment, 'sandbox');
  assert.equal(loadApnsConfig({ ...envBase, APNS_KEY_P8: join(dir, 'missing.p8') } as any), null, 'an unreadable key file disables push, never throws');

  // JWT shape: ES256, kid = key id, iss = team id, iat now; verifies with the public key; cached.
  resetApnsTokenCache();
  const jwt = await apnsJwt(cfg, 1_800_000_000_000);
  assert.deepEqual(decodeProtectedHeader(jwt), { alg: 'ES256', kid: 'ABC123DEFG' });
  assert.equal(decodeJwt(jwt).iss, 'TEAM123456');
  assert.equal(decodeJwt(jwt).iat, 1_800_000_000);
  await jwtVerify(jwt, publicKey, { currentDate: new Date(1_800_000_000_000) });
  assert.equal(await apnsJwt(cfg, 1_800_000_000_000 + 49 * 60_000), jwt, 'reused inside 50 minutes');
  assert.notEqual(await apnsJwt(cfg, 1_800_000_000_000 + 51 * 60_000), jwt, 'renewed after 50 minutes');

  // Payload
  const alert = digestAlert('dg1', { title: 'The week the feeds got loud', tagline: 'Three things', intro: 'Hello.' });
  const payload = buildApnsPayload(alert) as any;
  assert.deepEqual(payload.aps.alert, { title: 'The week the feeds got loud', body: 'Three things' });
  assert.equal(payload.aps['thread-id'], 'digest');
  assert.equal(payload.aps['content-available'], 1);
  assert.equal(payload.digest, 'dg1');
  assert.equal(digestAlert('x', { title: '', tagline: '', intro: 'Intro text' }).body, 'Intro text');

  // The fake http2: records hosts and requests, answers per token.
  const answers: Record<string, { status: number; body?: any; error?: string }> = {};
  const hosts: string[] = [];
  const requests: Array<{ headers: any; body: string }> = [];
  const connect = ((url: string) => {
    hosts.push(url);
    const session: any = new EventEmitter();
    session.close = () => { };
    session.request = (headers: any) => {
      const req: any = new EventEmitter();
      const record = { headers, body: '' };
      requests.push(record);
      req.setTimeout = () => { };
      req.close = () => { };
      req.end = (body: string) => {
        record.body = body;
        const token = String(headers[':path']).split('/').pop()!;
        const a = answers[token] || { status: 200 };
        setImmediate(() => {
          if (a.error) return req.emit('error', new Error(a.error));
          req.emit('response', { ':status': a.status });
          if (a.body) req.emit('data', JSON.stringify(a.body));
          req.emit('end');
        });
      };
      return req;
    };
    return session;
  }) as any;
  answers.okok = { status: 200 };
  answers.gone = { status: 410, body: { reason: 'Unregistered' } };
  answers.bad = { status: 400, body: { reason: 'BadDeviceToken' } };
  answers.busy = { status: 429, body: { reason: 'TooManyRequests' } };
  answers.down = { status: 0, error: 'socket hang up' };

  const results = await sendApnsAlert(cfg, [
    { token: 'okok', environment: 'sandbox' }, { token: 'gone', environment: 'production' },
    { token: 'bad', environment: 'production' }, { token: 'busy', environment: 'production' }, { token: 'down', environment: 'production' },
  ], alert, connect);
  assert.deepEqual(results.map((r) => r.ok), [true, false, false, false, false]);
  assert.deepEqual(results.map((r) => isDeadToken(r)), [false, true, true, false, false], '410 and BadDeviceToken are dead; 429 and transport errors are not');
  assert.equal(results[4].reason, 'socket hang up', 'a transport error is a result, not a throw');
  assert.deepEqual([...new Set(hosts)].sort(), ['https://api.push.apple.com', 'https://api.sandbox.push.apple.com'], 'one session per environment');
  assert.equal(hosts.length, 2);
  const first = requests.find((r) => r.headers[':path'] === '/3/device/okok')!;
  assert.equal(first.headers[':method'], 'POST');
  assert.equal(first.headers['apns-topic'], 'io.webbites.app');
  assert.equal(first.headers['apns-push-type'], 'alert');
  assert.equal(first.headers['apns-collapse-id'], 'dg1');
  assert.ok(String(first.headers.authorization).startsWith('bearer ey'));
  assert.equal(JSON.parse(first.body).digest, 'dg1');
  assert.deepEqual(await sendApnsAlert(cfg, [], alert, connect), []);

  // Orchestration: skipped when unconfigured; dead tokens are removed; failures never throw.
  const digest: any = { title: 'T', tagline: 'tag', intro: 'i' };
  let sends = 0;
  const countingSend = async (_c: any, devices: any[]) => { sends++; return devices.map(() => ({ ok: true, status: 200 })); };
  assert.equal(await pushDigestToDevices([{ token: 'okok', environment: 'production' }], 'd1', digest, { config: null, send: countingSend, onDead: () => { } }), null);
  assert.equal(sends, 0, 'no send when APNs is not configured');
  assert.equal(await pushDigestToDevices([], 'd1', digest, { config: cfg, send: countingSend, onDead: () => { } }), 0);
  assert.equal(sends, 0, 'no devices, no send');
  const dead: string[] = [];
  const delivered = await pushDigestToDevices(
    [{ token: 'okok', environment: 'production' }, { token: 'gone', environment: 'production' }, { token: 'bad', environment: 'sandbox' }, { token: 'busy', environment: 'production' }],
    'd1', digest, { config: cfg, send: (c, d, a) => sendApnsAlert(c, d, a, connect), onDead: (t) => { dead.push(t); } });
  assert.equal(delivered, 1);
  assert.deepEqual(dead.sort(), ['bad', 'gone'], 'only the dead tokens are deleted');

  // Registration contract
  assert.deepEqual(parsePushTokenBody({ token: 'AB'.repeat(32), environment: 'sandbox', platform: 'ios' }), { token: 'ab'.repeat(32), environment: 'sandbox', platform: 'ios' });
  for (const bad of [{}, { token: 'xyz', environment: 'sandbox', platform: 'ios' }, { token: 'ab'.repeat(32), environment: 'dev', platform: 'ios' }, { token: 'ab'.repeat(32), environment: 'sandbox', platform: 'tv' }]) {
    assert.throws(() => parsePushTokenBody(bad), (e: any) => e.status === 400 || e.statusCode === 400);
  }
}

// ── Plan gating: server AI (digests, feed-item summaries) is paid-only ───────
// Parse's REST layer is stubbed: counts the queries so the memo and the "plan
// first" order are pinned without a server.
async function planGatingTests() {
  // Plans only gate anything when a billing provider is set; without one every feature is on.
  process.env.BILLING_PROVIDER = 'stripe';
  Parse.initialize('test-app-id', 'test-js-key', 'test-master-key');
  Parse.serverURL = 'https://parse.invalid/parse';
  const plans: Record<string, any> = {
    free: { __type: 'Object', className: 'plans', objectId: 'pFree', planId: 'free' },
    plus: { __type: 'Object', className: 'plans', objectId: 'pPlus', planId: 'plus-monthly' },
  };
  const users: Record<string, string> = { freeUser: 'free', paidUser: 'plus' };
  const calls: string[] = [];
  Parse.CoreManager.setRESTController({
    ajax: async () => { throw new Error('no network in tests'); },
    request: async (_method: string, path: string, data: any) => {
      calls.push(path);
      if (path === 'classes/_User') {
        const id = data?.where?.objectId;
        if (!users[id]) return { results: [] };
        return { results: [{ __type: 'Object', className: '_User', objectId: id, currentPlan: plans[users[id]] }] };
      }
      return { results: Object.values(plans) }; // the plans catalogue
    },
  } as any);

  clearUserFeatureMemo();
  assert.equal(await userHasPlanFeature('freeUser', 'aiSummaries'), false, 'free: no server AI');
  assert.equal(await userHasPlanFeature('paidUser', 'aiSummaries'), true, 'paid: server AI');
  const userQueries = () => calls.filter((c) => c === 'classes/_User').length;
  const before = userQueries();
  for (let i = 0; i < 5; i++) {
    assert.equal(await userHasPlanFeature('freeUser', 'aiSummaries'), false);
    assert.equal(await userHasPlanFeature('paidUser', 'aiSummaries'), true);
  }
  assert.equal(userQueries(), before, 'repeat checks are memoised: no extra user query');
  await assert.rejects(userHasPlanFeature('ghost', 'aiSummaries'), (e: any) => (e.status ?? e.statusCode) === 400, 'an unknown user is a 400, not a pass');
}

// ── Dispatch: a digest someone turned on is written without any server flag ──
// The real task against a stubbed Parse and Redis. It used to need
// DIGEST_SCHEDULER=on, so a server without it kept a `nextRunAt` in the past.
async function dispatchTests() {
  process.env.VITE_PARSE_ID = 'test-app-id';
  process.env.VITE_PARSE_JS_KEY = 'test-js-key';
  process.env.VITE_PARSE_MASTER_KEY = 'test-master-key';
  process.env.VITE_PARSE_URL = 'https://parse.invalid/parse';
  (globalThis as any).redisClient = { isReady: true, set: async () => 'OK', del: async () => 1 };

  const missed = '2026-12-12T06:30:00.000Z'; // 07:30 in Madrid, long gone
  const date = (iso: string) => ({ __type: 'Date', iso });
  const settings: any = {
    objectId: 'settings1', user: { __type: 'Pointer', className: '_User', objectId: 'reader' }, enabled: true, aiSource: 'server',
    frequency: 'morning', time: '07:30', weekday: 1, timezone: 'Europe/Madrid', nextRunAt: date(missed),
  };
  Parse.CoreManager.setRESTController({
    ajax: async () => { throw new Error('no network in tests'); },
    request: async (method: string, path: string, data: any) => {
      if (method === 'PUT' && path === 'classes/digestSettings/settings1') {
        Object.assign(settings, data);
        return { updatedAt: new Date().toISOString() };
      }
      if (method === 'POST') return { objectId: 'execution1', createdAt: new Date().toISOString() };
      if (path !== 'classes/digestSettings') return { results: [] }; // no feeds, so nothing to write about
      const due = data?.where?.nextRunAt?.$lte;
      return { results: due && settings.nextRunAt.iso > due.iso ? [] : [{ ...settings, className: 'digestSettings' }] };
    },
  } as any);
  const run = () => (dispatchTask as any).run({}) as Promise<{ result: any }>;

  process.env.DIGEST_SCHEDULER = 'off';
  assert.deepEqual((await run()).result, { skipped: 'disabled' }, 'off is still off');
  assert.equal(settings.nextRunAt.iso, missed);

  delete process.env.DIGEST_SCHEDULER;
  assert.deepEqual((await run()).result, { due: 1, generated: 0, empty: 1, failed: 0 }, 'runs with no flag set');
  assert.ok(Date.parse(settings.nextRunAt.iso) > Date.now(), 'the next run is in the future again');
  assert.equal((await run()).result.due, 0, 'and it is not due twice');
}

// ── AI writing: a writing model the endpoint does not serve ──────────────────
// webbites.io's default named a model its proxy does not list. The proxy answers
// 400 at once, and the digest was then silently the no-AI one.
async function aiWritingModelTests() {
  let asked: string[] = [];
  let reply: (model: string) => [number, unknown];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { model } = JSON.parse(body);
    asked.push(model);
    const [status, json] = reply(model);
    res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' }).end(JSON.stringify(json));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = { ...process.env };
  Object.assign(process.env, { AI_API_STYLE: 'openai', AI_API_KEY: 'test', AI_API_BASE_URL: base, AI_TEXT_MODEL: 'default-model', AI_WRITING_MODEL: 'gone-model' });
  const logError = console.error;
  console.error = () => { };
  const refused: [number, unknown] = [400, { error: { message: 'There are no healthy deployments for this model' } }];
  const written: [number, unknown] = [200, { choices: [{ finish_reason: 'stop', message: { content: answer } }] }];
  const write = () => { asked = []; return writeWithAi(candidates, 'morning', 'English', period); };
  try {
    reply = (model) => (model === 'gone-model' ? refused : written);
    assert.deepEqual((await write())?.ai, { source: 'server', model: 'default-model' }, 'the default text model writes it instead');
    assert.deepEqual(asked, ['gone-model', 'default-model']);

    reply = () => refused;
    assert.equal(await write(), null, 'both refused: the no-AI digest steps in');

    reply = () => [500, { error: { message: 'down' } }];
    assert.equal(await write(), null);
    assert.deepEqual(asked, ['gone-model'], 'a slow or broken endpoint is not asked twice');

    delete process.env.AI_WRITING_MODEL;
    reply = () => refused;
    await write();
    assert.deepEqual(asked, ['default-model'], 'one model configured, one call');
  } finally {
    process.env = env;
    console.error = logError;
    server.close();
  }
}

(async () => {
  await apnsTests();
  await planGatingTests();
  await dispatchTests();
  await aiWritingModelTests();
  console.log('digest tests passed');
})().catch((error) => { console.error(error); process.exit(1); });
