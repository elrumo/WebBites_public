/**
 * Apple Push Notification service sender (token auth, HTTP/2).
 *
 * Disabled until configured. Env:
 *   APNS_KEY_P8     the .p8 key, either the PEM text (newlines may be written `\n`) or a path to the file
 *   APNS_KEY_ID     the 10-character key id
 *   APNS_TEAM_ID    the 10-character Apple team id
 *   APNS_BUNDLE_ID  the app's bundle id, sent as `apns-topic`
 *   APNS_ENV        `production` (default) or `sandbox`: the fallback for a device that did not say
 *
 * The JWT is ES256 (signed with `jose`, already a dependency) and reused for
 * 50 minutes: Apple rejects tokens older than an hour and throttles minting
 * more often than every 20 minutes. One HTTP/2 session per host per batch.
 *
 * `connect` is injectable so tests never open a socket.
 */

import { readFileSync } from 'node:fs';
import http2 from 'node:http2';
import { SignJWT, importPKCS8 } from 'jose';

export type ApnsEnvironment = 'production' | 'sandbox';

export interface ApnsConfig {
  keyPem: string;
  keyId: string;
  teamId: string;
  bundleId: string;
  environment: ApnsEnvironment;
}

export interface ApnsResult {
  ok: boolean;
  status: number;
  /** Apple's `reason` on a rejection, or a transport error message. */
  reason?: string;
}

export const APNS_HOSTS: Record<ApnsEnvironment, string> = {
  production: 'api.push.apple.com',
  sandbox: 'api.sandbox.push.apple.com',
};

export const asApnsEnvironment = (value: unknown, fallback: ApnsEnvironment = 'production'): ApnsEnvironment =>
  value === 'sandbox' || value === 'production' ? value : fallback;

/** The config from the environment, or null when push is not set up. */
export function loadApnsConfig(env: NodeJS.ProcessEnv = process.env): ApnsConfig | null {
  const raw = env.APNS_KEY_P8?.trim();
  const keyId = env.APNS_KEY_ID?.trim();
  const teamId = env.APNS_TEAM_ID?.trim();
  const bundleId = env.APNS_BUNDLE_ID?.trim();
  if (!raw || !keyId || !teamId || !bundleId) return null;
  let keyPem = raw;
  if (!raw.includes('BEGIN')) {
    try {
      keyPem = readFileSync(raw, 'utf8');
    } catch (error: any) {
      console.error('[apns] APNS_KEY_P8 is neither PEM text nor a readable file:', error?.message);
      return null;
    }
  }
  return { keyPem: keyPem.replace(/\\n/g, '\n'), keyId, teamId, bundleId, environment: asApnsEnvironment(env.APNS_ENV) };
}

const TOKEN_TTL_MS = 50 * 60_000;
let tokenCache: { key: string; jwt: string; at: number } | null = null;

export async function apnsJwt(config: ApnsConfig, now: number = Date.now()): Promise<string> {
  const key = `${config.teamId}:${config.keyId}`;
  if (tokenCache && tokenCache.key === key && now - tokenCache.at < TOKEN_TTL_MS) return tokenCache.jwt;
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: config.keyId })
    .setIssuer(config.teamId)
    .setIssuedAt(Math.floor(now / 1000))
    .sign(await importPKCS8(config.keyPem, 'ES256'));
  tokenCache = { key, jwt, at: now };
  return jwt;
}

export function resetApnsTokenCache(): void {
  tokenCache = null;
}

export interface ApnsAlert {
  title: string;
  body: string;
  threadId?: string;
  /** Extra top-level keys the app reads (`digest` = the digest id). */
  custom?: Record<string, string>;
  collapseId?: string;
}

export function buildApnsPayload(alert: ApnsAlert) {
  return {
    aps: {
      alert: { title: alert.title, body: alert.body },
      sound: 'default',
      'thread-id': alert.threadId,
      'content-available': 1,
    },
    ...(alert.custom || {}),
  };
}

type Connect = typeof http2.connect;
export interface ApnsDevice { token: string; environment: ApnsEnvironment }

/**
 * Sends one alert to each device. Never throws: every outcome, including a
 * transport failure, comes back as a result in the same order as `devices`.
 */
export async function sendApnsAlert(
  config: ApnsConfig,
  devices: ApnsDevice[],
  alert: ApnsAlert,
  connect: Connect = http2.connect,
): Promise<ApnsResult[]> {
  if (!devices.length) return [];
  let jwt: string;
  try {
    jwt = await apnsJwt(config);
  } catch (error: any) {
    console.error('[apns] could not sign the provider token:', error?.message);
    return devices.map(() => ({ ok: false, status: 0, reason: 'JWTSigningFailed' }));
  }
  const body = JSON.stringify(buildApnsPayload(alert));
  const sessions = new Map<ApnsEnvironment, http2.ClientHttp2Session>();
  const sessionFor = (environment: ApnsEnvironment) => {
    let session = sessions.get(environment);
    if (!session) {
      session = connect(`https://${APNS_HOSTS[environment]}`);
      session.on('error', () => { /* surfaced per request below */ });
      sessions.set(environment, session);
    }
    return session;
  };

  try {
    return await Promise.all(devices.map((device) => new Promise<ApnsResult>((resolve) => {
      let settled = false;
      const done = (result: ApnsResult) => { if (!settled) { settled = true; resolve(result); } };
      try {
        const session = sessionFor(device.environment);
        const req = session.request({
          ':method': 'POST',
          ':path': `/3/device/${device.token}`,
          authorization: `bearer ${jwt}`,
          'apns-topic': config.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          ...(alert.collapseId ? { 'apns-collapse-id': alert.collapseId.slice(0, 64) } : {}),
          'content-type': 'application/json',
        });
        req.setTimeout(10_000, () => { req.close(http2.constants.NGHTTP2_CANCEL); done({ ok: false, status: 0, reason: 'Timeout' }); });
        let status = 0;
        let text = '';
        req.on('response', (headers) => { status = Number(headers[':status']) || 0; });
        req.on('data', (chunk) => { text += chunk; });
        req.on('error', (error: any) => done({ ok: false, status: 0, reason: error?.message || 'RequestError' }));
        req.on('end', () => {
          let reason: string | undefined;
          try { reason = text ? JSON.parse(text).reason : undefined; } catch { /* not JSON */ }
          done({ ok: status === 200, status, reason });
        });
        req.end(body);
      } catch (error: any) {
        done({ ok: false, status: 0, reason: error?.message || 'ConnectFailed' });
      }
    })));
  } finally {
    for (const session of sessions.values()) { try { session.close(); } catch { /* already closed */ } }
  }
}

/** Apple says this token will never work again: drop it. */
export const isDeadToken = (result: ApnsResult): boolean =>
  result.status === 410 || result.reason === 'BadDeviceToken' || result.reason === 'Unregistered';
