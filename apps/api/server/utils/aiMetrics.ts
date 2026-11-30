import { getRedisClient, ensureRedisConnected } from './redis'

/**
 * Telemetry for AI writing (POST /v1/ai/write), shown on the website's admin
 * page. Same shape as apiMetrics.ts: one Redis hash per UTC hour,
 * `ai_metrics:YYYYMMDDHH`, shared by every replica.
 *
 *   req:<action>:<tier>:<outcome>   requests, by how they ended
 *   ms:<action>                     summed duration of answered requests
 *   ttft:<action> / ttftn:<action>  summed time to first token, and samples
 *   tin:<tier> / tout:<tier>        prompt / completion tokens
 *   user:<userId>                   answered requests per user
 *   utok:<userId>                   tokens per user
 *   utier:<userId>                  the user's tier when last seen
 *   limit:<userId>                  set when the user hit the monthly allowance
 *
 * Fields are bounded: actions, tiers and outcomes are fixed lists; users are
 * the only open-ended field, as in apiMetrics.
 */

export const AI_METRICS_RETENTION_HOURS = 90 * 24
const PREFIX = 'ai_metrics:'

export const AI_OUTCOMES = [
  'ok',               // answered
  'empty',            // the model came back with nothing (refunded)
  'failed',           // the model call failed before any text (refunded)
  'partial',          // the model stopped partway (counted)
  'cancelled',        // the user pressed Stop or closed the panel
  'refused_monthly',  // monthly allowance spent
  'refused_rate',     // per-minute limit
  'unavailable',      // meter down, nothing run
  'too_long',         // input over the plan's size limit
] as const
export type AiOutcome = typeof AI_OUTCOMES[number]

const FAILED: AiOutcome[] = ['empty', 'failed', 'partial', 'unavailable']
const REFUSED: AiOutcome[] = ['refused_monthly', 'refused_rate', 'too_long']

export function aiHourKey(d: Date): string {
  return PREFIX + d.toISOString().slice(0, 13).replace(/[-T]/g, '')
}

export interface AiMetricEvent {
  action: string
  tier: string
  outcome: AiOutcome
  userId?: string
  /** Whole request, for answered ones. */
  ms?: number
  /** Time to first token, for streamed answers. */
  ttftMs?: number
  tokensIn?: number
  tokensOut?: number
}

/**
 * Records one request. Never throws and never delays the response: telemetry
 * that can fail a user's request is worse than none.
 */
export function recordAiMetric(event: AiMetricEvent): void {
  try {
    const key = aiHourKey(new Date())
    const multi = getRedisClient().multi()
      .hIncrBy(key, `req:${event.action}:${event.tier}:${event.outcome}`, 1)
    if (event.outcome === 'ok' && event.ms) multi.hIncrBy(key, `ms:${event.action}`, Math.round(event.ms))
    if (event.ttftMs) {
      multi.hIncrBy(key, `ttft:${event.action}`, Math.round(event.ttftMs))
      multi.hIncrBy(key, `ttftn:${event.action}`, 1)
    }
    const tokens = (event.tokensIn || 0) + (event.tokensOut || 0)
    if (event.tokensIn) multi.hIncrBy(key, `tin:${event.tier}`, Math.round(event.tokensIn))
    if (event.tokensOut) multi.hIncrBy(key, `tout:${event.tier}`, Math.round(event.tokensOut))
    if (event.userId) {
      multi.hSet(key, `utier:${event.userId}`, event.tier)
      if (event.outcome === 'ok') multi.hIncrBy(key, `user:${event.userId}`, 1)
      if (tokens) multi.hIncrBy(key, `utok:${event.userId}`, Math.round(tokens))
      if (event.outcome === 'refused_monthly') multi.hSet(key, `limit:${event.userId}`, '1')
    }
    multi.expire(key, AI_METRICS_RETENTION_HOURS * 3600)
    ensureRedisConnected().then(() => multi.exec()).catch((error) => {
      console.warn('[aiMetrics] not recorded:', error?.message)
    })
  } catch (error: any) {
    console.warn('[aiMetrics] not recorded:', error?.message)
  }
}

type Hash = Record<string, string>

export interface AiMetrics {
  series: { hour: string; requests: number; ok: number; failed: number; refused: number; tokens: number }[]
  totals: {
    requests: number
    ok: number
    failed: number
    refused: number
    cancelled: number
    successRate: number
    tokensIn: number
    tokensOut: number
    uniqueUsers: number
    usersAtLimit: number
    avgMs: number
    avgTtftMs: number
  }
  outcomes: Record<AiOutcome, number>
  actions: { action: string; requests: number; ok: number; failed: number; avgMs: number; avgTtftMs: number }[]
  tiers: { tier: string; requests: number; ok: number; refused: number; users: number; tokensIn: number; tokensOut: number }[]
  users: { userId: string; tier: string; requests: number; tokens: number }[]
}

/** Folds hourly hashes (oldest first) into the admin payload. Pure, so it's testable. */
export function aggregateAiMetrics(hours: { hour: string; hash: Hash }[]): AiMetrics {
  const outcomes = Object.fromEntries(AI_OUTCOMES.map((o) => [o, 0])) as Record<AiOutcome, number>
  const actions = new Map<string, { requests: number; ok: number; failed: number; ms: number; ttft: number; ttftn: number }>()
  const tiers = new Map<string, { requests: number; ok: number; refused: number; tokensIn: number; tokensOut: number; users: Set<string> }>()
  const users = new Map<string, { tier: string; requests: number; tokens: number }>()
  const atLimit = new Set<string>()

  const action = (name: string) => {
    if (!actions.has(name)) actions.set(name, { requests: 0, ok: 0, failed: 0, ms: 0, ttft: 0, ttftn: 0 })
    return actions.get(name)!
  }
  const tier = (name: string) => {
    if (!tiers.has(name)) tiers.set(name, { requests: 0, ok: 0, refused: 0, tokensIn: 0, tokensOut: 0, users: new Set() })
    return tiers.get(name)!
  }
  const user = (id: string) => {
    if (!users.has(id)) users.set(id, { tier: '', requests: 0, tokens: 0 })
    return users.get(id)!
  }

  const series = hours.map(({ hour, hash }) => {
    const row = { hour, requests: 0, ok: 0, failed: 0, refused: 0, tokens: 0 }
    for (const [field, raw] of Object.entries(hash || {})) {
      const parts = field.split(':')
      const kind = parts[0]
      const n = Number(raw) || 0
      switch (kind) {
        case 'req': {
          const [, actionName, tierName, outcome] = parts as [string, string, string, AiOutcome]
          if (!(AI_OUTCOMES as readonly string[]).includes(outcome)) break
          outcomes[outcome] += n
          row.requests += n
          const a = action(actionName)
          const t = tier(tierName)
          a.requests += n
          t.requests += n
          if (outcome === 'ok') { row.ok += n; a.ok += n; t.ok += n }
          if (FAILED.includes(outcome)) { row.failed += n; a.failed += n }
          if (REFUSED.includes(outcome)) { row.refused += n; t.refused += n }
          break
        }
        case 'ms': action(parts[1]).ms += n; break
        case 'ttft': action(parts[1]).ttft += n; break
        case 'ttftn': action(parts[1]).ttftn += n; break
        case 'tin': tier(parts[1]).tokensIn += n; row.tokens += n; break
        case 'tout': tier(parts[1]).tokensOut += n; row.tokens += n; break
        case 'user': user(parts[1]).requests += n; break
        case 'utok': user(parts[1]).tokens += n; break
        case 'utier': user(parts[1]).tier = raw; break
        case 'limit': atLimit.add(parts[1]); break
      }
    }
    return row
  })

  for (const [id, u] of users) if (u.tier) tier(u.tier).users.add(id)

  const sum = (pick: (a: { ms: number; ttft: number; ttftn: number; ok: number }) => number) =>
    [...actions.values()].reduce((total, a) => total + pick(a), 0)
  const ok = outcomes.ok
  const failed = FAILED.reduce((total, o) => total + outcomes[o], 0)
  const refused = REFUSED.reduce((total, o) => total + outcomes[o], 0)
  const requests = AI_OUTCOMES.reduce((total, o) => total + outcomes[o], 0)
  const ran = ok + failed + outcomes.cancelled
  const ttftn = sum((a) => a.ttftn)
  const tierList = [...tiers].map(([name, t]) => ({
    tier: name, requests: t.requests, ok: t.ok, refused: t.refused, users: t.users.size, tokensIn: t.tokensIn, tokensOut: t.tokensOut,
  }))

  return {
    series,
    totals: {
      requests,
      ok,
      failed,
      refused,
      cancelled: outcomes.cancelled,
      successRate: ran ? ok / ran : 0,
      tokensIn: tierList.reduce((total, t) => total + t.tokensIn, 0),
      tokensOut: tierList.reduce((total, t) => total + t.tokensOut, 0),
      uniqueUsers: [...users.values()].filter((u) => u.requests > 0).length,
      usersAtLimit: atLimit.size,
      avgMs: ok ? Math.round(sum((a) => a.ms) / ok) : 0,
      avgTtftMs: ttftn ? Math.round(sum((a) => a.ttft) / ttftn) : 0,
    },
    outcomes,
    actions: [...actions].map(([name, a]) => ({
      action: name,
      requests: a.requests,
      ok: a.ok,
      failed: a.failed,
      avgMs: a.ok ? Math.round(a.ms / a.ok) : 0,
      avgTtftMs: a.ttftn ? Math.round(a.ttft / a.ttftn) : 0,
    })).sort((a, b) => b.requests - a.requests),
    tiers: tierList.sort((a, b) => b.requests - a.requests),
    users: [...users]
      .map(([userId, u]) => ({ userId, ...u }))
      .filter((u) => u.requests > 0 || u.tokens > 0)
      .sort((a, b) => b.requests - a.requests || b.tokens - a.tokens)
      .slice(0, 20),
  }
}

export async function readAiMetrics(hoursBack: number): Promise<AiMetrics> {
  const n = Math.min(Math.max(1, Math.floor(hoursBack) || 24), AI_METRICS_RETENTION_HOURS)
  const now = Date.now()
  const hours = Array.from({ length: n }, (_, i) => new Date(now - (n - 1 - i) * 3600_000))

  await ensureRedisConnected()
  const multi = getRedisClient().multi()
  for (const d of hours) multi.hGetAll(aiHourKey(d))
  const hashes = (await multi.exec()) as unknown as Hash[]

  return aggregateAiMetrics(hours.map((d, i) => ({ hour: d.toISOString().slice(0, 13) + ':00:00Z', hash: hashes[i] || {} })))
}
