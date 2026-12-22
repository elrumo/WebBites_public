/**
 * Run with:  npm run test:apiKeys
 *
 * A revoked API key stops working on every instance at once: each request asks Redis. The last good
 * answer is used only while Redis cannot be asked.
 */
import { createApiKey, revokeApiKey, validateApiKey, hashApiKey } from './api-keys'

let pass = 0, fail = 0
const check = (name: string, ok: boolean) => { ok ? pass++ : (fail++, console.error('FAIL', name)) }

const strings = new Map<string, string>()
let down = false
const ask = <T>(answer: () => T) => async () => { if (down) throw new Error('Redis unavailable'); return answer() }
// What redis.ts keeps its client in.
;(globalThis as any).redisClient = {
  isReady: true,
  get: (k: string) => ask(() => strings.get(k) ?? null)(),
  set: (k: string, v: string) => ask(() => { strings.set(k, v) })(),
  del: (k: string) => ask(() => strings.delete(k))(),
  hSet: ask(() => 1), sAdd: ask(() => 1), sRem: ask(() => 1), expire: ask(() => 1),
}

async function main() {
  const { key } = await createApiKey('u1')
  check('a new key works', await validateApiKey(key) === 'u1')

  // Revoked by another instance: only Redis knows.
  const saved = strings.get(`api_key_hash:${hashApiKey(key)}`)!
  strings.delete(`api_key_hash:${hashApiKey(key)}`)
  check('revoked elsewhere: refused at once', await validateApiKey(key) === null)
  down = true
  check('and a Redis outage does not bring it back', await validateApiKey(key).then(() => false, () => true))
  down = false

  strings.set(`api_key_hash:${hashApiKey(key)}`, saved)
  await validateApiKey(key)
  down = true
  check('Redis outage: a key that just worked still does', await validateApiKey(key) === 'u1')
  check('Redis outage: an unknown key is an error, not a yes', await validateApiKey('wb_live_unknown').then(() => false, () => true))
  down = false

  await revokeApiKey(key)
  check('revoked here: refused', await validateApiKey(key) === null)

  console.log(`\napi-keys: ${pass} passed, ${fail} failed`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
