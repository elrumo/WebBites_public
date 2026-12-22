const running = new Map<string, Promise<unknown>>()

/**
 * Callers that arrive while the same `work` is running share its answer. Nothing is kept once it
 * settles, so an answer is never older than the request that started it. Not for writes.
 */
export function singleFlight<T>(key: string, work: () => Promise<T>): Promise<T> {
  const existing = running.get(key)
  if (existing) return existing as Promise<T>
  const promise = work().finally(() => running.delete(key))
  running.set(key, promise)
  return promise
}
