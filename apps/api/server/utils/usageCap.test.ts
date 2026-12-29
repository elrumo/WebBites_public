/**
 * How often one person may do something:  tsx server/utils/usageCap.test.ts
 */

import { MemoryCaps, reserveCap, requireCap, clearCap, CAPS } from './usageCap'

let pass = 0, fail = 0
const check = (label: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log(`FAIL: ${label}`) } }

// In memory.
const caps = new MemoryCaps()
const cap = { max: 3, windowSeconds: 10 }
check('room for three', [0, 1, 2].every(() => caps.reserve('k', 1, cap, 0).ok))
const full = caps.reserve('k', 1, cap, 4000)
check('not for a fourth, and it says how long to wait', full.ok === false && full.retryAfter === 6)
check('another person has their own count', caps.reserve('other', 1, cap, 0).ok)
check('room again after the window', caps.reserve('k', 1, cap, 10_001).ok)
check('several at once count as several', caps.reserve('many', 3, cap, 0).ok && !caps.reserve('many', 1, cap, 0).ok)
check('more than there is room for takes nothing', !caps.reserve('few', 4, cap, 0).ok && caps.reserve('few', 3, cap, 0).ok)

// Redis: the same rule, counted before the work starts.
const store = new Map<string, { n: number; ttl: number }>()
let down = false
;(globalThis as any).redisClient = {
  isReady: true,
  eval: async (_script: string, { keys: [key], arguments: [uses, max, ttl] }: any) => {
    if (down) throw new Error('Redis unavailable')
    const entry = store.get(key) ?? { n: 0, ttl: -1 }
    if (entry.n + Number(uses) > Number(max)) return [0, entry.ttl]
    entry.n += Number(uses)
    if (entry.ttl < 0) entry.ttl = Number(ttl)
    store.set(key, entry)
    return [1, entry.ttl]
  },
  del: async (key: string) => store.delete(key),
}

async function main() {
  const together = await Promise.all(Array.from({ length: 20 }, () => reserveCap('boardPassword', 'u1:b1')))
  check('of twenty guesses sent together, five are looked at', together.filter((o) => o.ok).length === CAPS.boardPassword.max)
  const error: any = await requireCap('boardPassword', 'u1:b1', 'Too many').catch((e) => e)
  check('a refusal is a 429 that says when to come back', error?.status === 429 && error.data.retryAfter === CAPS.boardPassword.windowSeconds)
  await clearCap('boardPassword', 'u1:b1')
  check('the right password clears the count', (await reserveCap('boardPassword', 'u1:b1')).ok)

  down = true
  const offline = await Promise.all(Array.from({ length: 20 }, () => reserveCap('boardPassword', 'u2:b1')))
  check('the limit holds while Redis is down', offline.filter((o) => o.ok).length === CAPS.boardPassword.max)

  console.log(`usageCap: ${pass} passed, ${fail} failed`)
  process.exit(fail ? 1 : 0)
}
main()
