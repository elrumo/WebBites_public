/**
 * Push to the native apps: device-token storage and the send, for a freshly
 * written digest and for bookmark reminders (reminders.ts).
 *
 * `digestDevices` (created on first save, owner-only ACL, erased in
 * `beforeDelete`): `user`, `token` (lowercase hex), `environment`
 * (`sandbox|production`), `platform` (`ios|macos`), `lastSeenAt`. A token
 * belongs to one account: registering it again moves it.
 *
 * Push never fails digest generation: `notifyDigest` swallows everything.
 */

import Parse from 'parse/node.js';
import { HTTPError } from 'nitro/h3';
import { initParseForBoards, makeOwnerAcl } from './boardUtils';
import {
  asApnsEnvironment, isDeadToken, loadApnsConfig, sendApnsAlert,
  type ApnsAlert, type ApnsConfig, type ApnsDevice, type ApnsEnvironment, type ApnsResult,
} from './apns';
import type { DigestPayload } from './digestCore';

export const DIGEST_DEVICES_CLASS = 'digestDevices';
const Devices = Parse.Object.extend(DIGEST_DEVICES_CLASS);
const userPointer = (objectId: string) => ({ __type: 'Pointer', className: '_User', objectId }) as any;

const TOKEN_PATTERN = /^[0-9a-f]{32,200}$/;
const MAX_DEVICES_PER_USER = 20;

export interface PushTokenInput { token: string; environment: ApnsEnvironment; platform: 'ios' | 'macos' }

/** Validates a registration body. Throws a 400 on anything off. */
export function parsePushTokenBody(body: any): PushTokenInput {
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (!TOKEN_PATTERN.test(token)) throw new HTTPError({ statusCode: 400, statusMessage: 'token must be the hex device token' });
  if (body.environment !== 'sandbox' && body.environment !== 'production') {
    throw new HTTPError({ statusCode: 400, statusMessage: 'environment must be "sandbox" or "production"' });
  }
  if (body.platform !== 'ios' && body.platform !== 'macos') {
    throw new HTTPError({ statusCode: 400, statusMessage: 'platform must be "ios" or "macos"' });
  }
  return { token, environment: body.environment, platform: body.platform };
}

export function parseTokenOnly(body: any): string {
  const token = typeof body?.token === 'string' ? body.token.trim().toLowerCase() : '';
  if (!TOKEN_PATTERN.test(token)) throw new HTTPError({ statusCode: 400, statusMessage: 'token must be the hex device token' });
  return token;
}

export async function registerDevice(userId: string, input: PushTokenInput): Promise<void> {
  initParseForBoards();
  const existing = await new Parse.Query(Devices).equalTo('token', input.token).first({ useMasterKey: true });
  const row = existing ?? new Devices();
  row.set('token', input.token);
  row.set('user', userPointer(userId));
  row.set('environment', input.environment);
  row.set('platform', input.platform);
  row.set('lastSeenAt', new Date());
  row.setACL(makeOwnerAcl(userId));
  if (!existing) {
    // A runaway client cannot grow the table without bound.
    const mine = await new Parse.Query(Devices).equalTo('user', userPointer(userId)).count({ useMasterKey: true });
    if (mine >= MAX_DEVICES_PER_USER) throw new HTTPError({ statusCode: 400, statusMessage: 'Too many registered devices' });
  }
  await row.save(null, { useMasterKey: true });
}

export async function removeDevice(userId: string, token: string): Promise<number> {
  initParseForBoards();
  const rows = await new Parse.Query(Devices).equalTo('user', userPointer(userId)).equalTo('token', token).find({ useMasterKey: true });
  await Parse.Object.destroyAll(rows, { useMasterKey: true });
  return rows.length;
}

let warnedUnconfigured = false;

export interface PushDeps {
  config: ApnsConfig | null;
  send: (config: ApnsConfig, devices: ApnsDevice[], alert: ApnsAlert) => Promise<ApnsResult[]>;
  onDead: (token: string) => Promise<void> | void;
}

export function digestAlert(digestId: string, payload: Pick<DigestPayload, 'title' | 'tagline' | 'intro'>): ApnsAlert {
  const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return {
    title: clip(payload.title || 'Your digest', 120),
    body: clip(payload.tagline || payload.intro || 'Your digest is ready.', 200),
    threadId: 'digest',
    custom: { digest: digestId },
    collapseId: digestId,
  };
}

/**
 * Sends the alert to every device in `devices`; drops tokens Apple says are dead.
 * Returns how many were delivered, or null when push is not configured.
 */
export async function pushAlertToDevices(devices: ApnsDevice[], alert: ApnsAlert, deps: PushDeps): Promise<number | null> {
  if (!deps.config) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      console.log('[push] APNs is not configured (APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID): push is off');
    }
    return null;
  }
  if (!devices.length) return 0;
  const results = await deps.send(deps.config, devices, alert);
  let delivered = 0;
  for (let i = 0; i < results.length; i++) {
    if (results[i].ok) delivered++;
    else if (isDeadToken(results[i])) await Promise.resolve(deps.onDead(devices[i].token)).catch(() => { });
    else console.error(`[push] failed (${results[i].status} ${results[i].reason || ''})`);
  }
  return delivered;
}

export const pushDigestToDevices = (devices: ApnsDevice[], digestId: string, payload: DigestPayload, deps: PushDeps) =>
  pushAlertToDevices(devices, digestAlert(digestId, payload), deps);

/** Whether this server can push at all. The apps schedule their own notifications when it cannot. */
export const pushConfigured = (): boolean => loadApnsConfig() !== null;

/**
 * Sends an alert to all of a user's devices, wired to Parse and the real APNs. Swallows every
 * failure. Returns how many got it, or null when push is not configured or the send broke.
 */
export async function pushToUser(userId: string, alert: ApnsAlert): Promise<number | null> {
  try {
    const config = loadApnsConfig();
    if (!config) return await pushAlertToDevices([], alert, { config: null, send: sendApnsAlert, onDead: () => { } });
    initParseForBoards();
    const rows = await new Parse.Query(Devices).equalTo('user', userPointer(userId)).limit(MAX_DEVICES_PER_USER).find({ useMasterKey: true });
    const devices: ApnsDevice[] = rows.map((r) => ({ token: r.get('token'), environment: asApnsEnvironment(r.get('environment'), config.environment) }));
    return await pushAlertToDevices(devices, alert, {
      config,
      send: sendApnsAlert,
      onDead: async (token) => { await Promise.all(rows.filter((r) => r.get('token') === token).map((r) => r.destroy({ useMasterKey: true }))); },
    });
  } catch (error: any) {
    console.error('[push] failed:', error?.message);
    return null;
  }
}

export const notifyDigest = (userId: string, digestId: string, payload: DigestPayload): Promise<number | null> =>
  pushToUser(userId, digestAlert(digestId, payload));
