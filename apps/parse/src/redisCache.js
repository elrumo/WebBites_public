'use strict';
/**
 * Parse's Redis cache, when a missing Redis has to cost a cache miss and nothing more.
 *
 * Parse asks this cache about every request that carries a session token, before it asks the
 * database. The stock adapter waits for Redis for as long as it takes: with Redis gone, or its
 * connection dead without either side noticing, every signed-in request hung until the client
 * gave up, while requests without a token kept answering and the health check stayed green.
 */
const { RedisCacheAdapter } = require('parse-server');

/** How long an answer is worth waiting for. The database has it in about as much. */
const WAIT_MS = 500;

function buildRedisCache(url) {
  const cache = new RedisCacheAdapter({
    url,
    // Offline, a command fails at once instead of joining a queue.
    disableOfflineQueue: true,
    // A dead connection is noticed by the pings it doesn't answer, and opened again: left to
    // itself the client treats a silent socket as the end and never reconnects.
    pingInterval: 5000,
    socket: {
      socketTimeout: 15000,
      reconnectStrategy: (retries) => Math.min((retries + 1) * 200, 3000),
    },
  });

  // `connect` too, or Parse would not start without Redis. Failures are swallowed because Parse
  // does not await its writes, and an unhandled rejection ends the process; the adapter has
  // logged them. A `del` that is lost is made good by the entry's own expiry, 30 seconds.
  for (const name of ['connect', 'get', 'put', 'del', 'clear']) {
    const run = cache[name].bind(cache);
    cache[name] = async (...args) => {
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(resolve, WAIT_MS, null); });
      try {
        return await Promise.race([run(...args), late]);
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    };
  }
  return cache;
}

module.exports = { buildRedisCache, WAIT_MS };
