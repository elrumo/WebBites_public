/**
 * How often one person may do something in a stretch of time: guess a board's password, have us send
 * an email, make us call a paid model. The general rate limit (`middleware/api-rate-limit.ts`) allows
 * far more requests than any of those should be.
 *
 * A use is counted before the work starts, so requests sent together cannot all pass on the same count.
 * Counts live in Redis, shared by every instance of the API. While Redis is down they are kept in this
 * process instead: that neither opens the limit nor stops people from using the app.
 */

import { HTTPError } from 'nitro/h3'
import { ensureRedisConnected, getRedisClient } from './redis'

export interface Cap {
  /** Uses allowed inside the window. */
  max: number
  windowSeconds: number
}

const HOUR = 60 * 60
const DAY = 24 * HOUR

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

export const CAPS = {
  /** Wrong passwords per person and board. Cleared by the right one. */
  boardPassword: { max: 5, windowSeconds: 5 * 60 },
  /** People a board can be shared with per day: each is an email or a notification to somebody else. */
  boardInvite: { max: number('BOARD_INVITES_PER_DAY', 30), windowSeconds: DAY },
  /** Digest and stats emails a person asks for, on top of the scheduled ones. */
  digestEmail: { max: number('DIGEST_EMAILS_PER_DAY', 10), windowSeconds: DAY },
  /** Matching a library to boards with a model. */
  smartBoards: { max: number('SMART_BOARD_RUNS_PER_DAY', 60), windowSeconds: DAY },
  /** Summaries asked for page by page (the extension, the reader). */
  pageSummary: { max: number('PAGE_SUMMARIES_PER_DAY', 200), windowSeconds: DAY },
  /** Pages a person has us fetch and read for them outside of saving; a hard one is opened in a browser. */
  pageContent: { max: number('PAGE_READS_PER_DAY', 500), windowSeconds: DAY },
  /** Articles read aloud, on top of the plan's monthly allowance, which is counted a moment later. */
  speech: { max: number('AUDIO_STREAMS_PER_HOUR', 60), windowSeconds: HOUR },
  /** Times one audio address can be opened: players ask again to replay, and some ask twice to start. */
  speechToken: { max: 6, windowSeconds: 15 * 60 },
  /** Bookmarks run through the whole pipeline again. */
  reprocess: { max: number('REPROCESSED_BOOKMARKS_PER_DAY', 200), windowSeconds: DAY },
} satisfies Record<string, Cap>

export type CapName = keyof typeof CAPS

export type CapOutcome = { ok: true } | { ok: false; retryAfter: number }

// Refusals are not counted, so a client that keeps trying does not push its own window further away.
const RESERVE_LUA = `
  local used = tonumber(redis.call('GET', KEYS[1]) or '0')
  local uses = tonumber(ARGV[1])
  if used + uses > tonumber(ARGV[2]) then return { 0, redis.call('TTL', KEYS[1]) } end
  redis.call('INCRBY', KEYS[1], uses)
  if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3])) end
  return { 1, redis.call('TTL', KEYS[1]) }
`

const keyOf = (name: CapName, who: string) => `cap:${name}:${who}`

/** The same rule in memory. Exported for the tests. */
export class MemoryCaps {
  private counts = new Map<string, { used: number; until: number }>()

  reserve(key: string, uses: number, { max, windowSeconds }: Cap, now = Date.now()): CapOutcome {
    if (this.counts.size > 10_000) {
      for (const [k, entry] of this.counts) if (entry.until <= now) this.counts.delete(k)
    }
    let entry = this.counts.get(key)
    if (!entry || entry.until <= now) entry = { used: 0, until: now + windowSeconds * 1000 }
    if (entry.used + uses > max) return { ok: false, retryAfter: Math.max(1, Math.ceil((entry.until - now) / 1000)) }
    entry.used += uses
    this.counts.set(key, entry)
    return { ok: true }
  }

  clear(key: string): void {
    this.counts.delete(key)
  }
}

const memory = new MemoryCaps()

/** Count `uses` against the cap, or say how long until there is room again. */
export async function reserveCap(name: CapName, who: string, uses = 1): Promise<CapOutcome> {
  const cap: Cap = CAPS[name]
  const key = keyOf(name, who)
  try {
    const redis = getRedisClient()
    await ensureRedisConnected()
    const [ok, ttl] = (await redis.eval(RESERVE_LUA, {
      keys: [key],
      arguments: [String(uses), String(cap.max), String(cap.windowSeconds)],
    })) as [number, number]
    return Number(ok) === 1 ? { ok: true } : { ok: false, retryAfter: Math.max(1, Number(ttl) || cap.windowSeconds) }
  } catch (error: any) {
    console.warn(`[usageCap] ${name}: Redis unavailable, counting in this process:`, error?.message)
    return memory.reserve(key, uses, cap)
  }
}

/** Forget what was counted, e.g. once the right password was given. */
export async function clearCap(name: CapName, who: string): Promise<void> {
  const key = keyOf(name, who)
  memory.clear(key)
  try {
    const redis = getRedisClient()
    await ensureRedisConnected()
    await redis.del(key)
  } catch { /* the window runs out on its own */ }
}

/** `reserveCap` for a route: a 429 with `message` when there is no room. */
export async function requireCap(name: CapName, who: string, message: string, uses = 1): Promise<void> {
  const outcome = await reserveCap(name, who, uses)
  if (outcome.ok === false) {
    throw new HTTPError({
      statusCode: 429,
      statusMessage: message,
      headers: { 'Retry-After': String(outcome.retryAfter) },
      data: { errorCode: 'LIMIT_REACHED', retryAfter: outcome.retryAfter },
    })
  }
}
