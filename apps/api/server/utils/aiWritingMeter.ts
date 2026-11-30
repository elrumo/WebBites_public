import type Parse from 'parse/node.js'
import { getRedisClient, ensureRedisConnected } from './redis'
import { buildEntitlements, getPlanTier } from './plans'
import { isBillingEnabled } from './billing'
import type { PlanTier } from '../types/plan.types'
import {
  AI_WRITING_LIMITS,
  aiRateKey,
  aiUsageKey,
  aiUsageMonth,
  buildAiWritingQuota,
  type AiWritingQuota,
} from './aiWriting'

const WINDOW_SECONDS = 60

// Same fixed window as publicApi.ts's meter.
const RATE_LIMIT_LUA = `
  local current = redis.call('INCR', KEYS[1])
  if current == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
  return { current, redis.call('TTL', KEYS[1]) }
`

export type AiMeterOutcome =
  // quota is null when there is no billing: nothing is counted against a monthly allowance.
  | { ok: true; quota: AiWritingQuota | null; refund: () => Promise<void> }
  | { ok: false; reason: 'rate' | 'monthly' | 'unavailable'; message: string; retryAfter?: number; quota?: AiWritingQuota }

/**
 * Reserves one AI writing request against the account's per-minute window and
 * monthly allowance. The request is counted before the model runs, so two
 * tabs can't both slip in under the last unit; `refund` gives it back when
 * the model call fails, so a provider outage doesn't spend anyone's allowance.
 *
 * Unlike the developer API's meter this fails *closed*: every request here
 * costs model tokens, and "metered for every account" can't hold while the
 * meter is down.
 */
export async function reserveAiWriting(userId: string, tier: PlanTier): Promise<AiMeterOutcome> {
  const limits = AI_WRITING_LIMITS[tier]
  const month = aiUsageMonth()
  const usageKey = aiUsageKey(userId, month)

  let redis: ReturnType<typeof getRedisClient>
  try {
    redis = getRedisClient()
    await ensureRedisConnected()
  } catch (error: any) {
    console.error('[aiWriting] meter unavailable, refusing request:', error?.message)
    return { ok: false, reason: 'unavailable', message: 'AI writing is unavailable right now. Try again in a minute.' }
  }

  try {
    const [countRaw, ttlRaw] = (await redis.eval(RATE_LIMIT_LUA, {
      keys: [aiRateKey(userId)],
      arguments: [String(WINDOW_SECONDS)],
    })) as [number, number]
    if (Number(countRaw) > limits.perMinute) {
      const retryAfter = Math.max(1, Number(ttlRaw) || WINDOW_SECONDS)
      return { ok: false, reason: 'rate', retryAfter, message: `Too many AI requests — try again in ${retryAfter}s.` }
    }

    // No billing (self-hosted): only the per-minute limit applies; there is no monthly allowance.
    if (!isBillingEnabled()) return { ok: true, quota: null, refund: async () => {} }

    const used = Number(await redis.hIncrBy(usageKey, 'total', 1))
    await redis.expire(usageKey, 40 * 86400)

    if (used > limits.perMonth) {
      // Over the line: don't keep counting refusals as use.
      await redis.hIncrBy(usageKey, 'total', -1)
      return {
        ok: false,
        reason: 'monthly',
        message: tier === 'free'
          ? `You've used this month's ${limits.perMonth} free AI requests. Upgrade to Plus for ${AI_WRITING_LIMITS.plus.perMonth.toLocaleString('en-US')} a month.`
          : `You've used this month's ${limits.perMonth.toLocaleString('en-US')} AI requests. They reset on the 1st.`,
        quota: buildAiWritingQuota(tier, used - 1, month),
      }
    }

    let refunded = false
    return {
      ok: true,
      quota: buildAiWritingQuota(tier, used, month),
      refund: async () => {
        if (refunded) return
        refunded = true
        await redis.hIncrBy(usageKey, 'total', -1).catch(() => {})
      },
    }
  } catch (error: any) {
    console.error('[aiWriting] meter failed, refusing request:', error?.message)
    return { ok: false, reason: 'unavailable', message: 'AI writing is unavailable right now. Try again in a minute.' }
  }
}

/**
 * Adds this month's AI allowance to an entitlements answer (`usage.ai`), in
 * the same quota shape as bookmarks and audio, so every client's usage view
 * can show it. Left out when the meter can't be read, rather than reporting
 * a made-up zero.
 */
export async function withAiUsage<T extends { usage: Record<string, any> }>(entitlements: T, userId: string, tier: PlanTier): Promise<T> {
  if (!isBillingEnabled()) return entitlements
  try {
    const redis = getRedisClient()
    await ensureRedisConnected()
    const used = Number(await redis.hGet(aiUsageKey(userId, aiUsageMonth()), 'total')) || 0
    const limit = AI_WRITING_LIMITS[tier].perMonth
    entitlements.usage.ai = {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      unlimited: false,
      exceeded: used >= limit,
    }
  } catch (error: any) {
    console.warn('[aiWriting] usage not added to entitlements:', error?.message)
  }
  return entitlements
}

/** `buildEntitlements` with this month's AI allowance in `usage.ai`. */
export async function buildEntitlementsWithAi(user: Parse.Object, plan: Parse.Object) {
  return withAiUsage(buildEntitlements(user, plan), user.id, getPlanTier(plan))
}

/** This month's allowance without spending any of it. Redis down reads as nothing used. */
export async function readAiWritingQuota(userId: string, tier: PlanTier): Promise<AiWritingQuota | null> {
  if (!isBillingEnabled()) return null
  const month = aiUsageMonth()
  try {
    const redis = getRedisClient()
    await ensureRedisConnected()
    const used = Number(await redis.hGet(aiUsageKey(userId, month), 'total')) || 0
    return buildAiWritingQuota(tier, used, month)
  } catch {
    return buildAiWritingQuota(tier, 0, month)
  }
}
