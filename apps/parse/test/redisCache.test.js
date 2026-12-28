// node test/redisCache.test.js
// A Redis that goes silent, or away, must cost a cache miss and not the request.
process.env.PARSE_SERVER_LOGS_FOLDER = 'null';
process.env.SILENT = '1';
const net = require('net');
const { buildRedisCache } = require('../src/redisCache');

let failed = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${!ok && detail ? `\n       ${detail}` : ''}`);
};
const LIMIT_MS = 1500;
const timed = async (promise) => {
  const start = Date.now();
  const value = await Promise.race([
    promise.catch((e) => `threw ${e.message}`),
    new Promise((resolve) => setTimeout(resolve, LIMIT_MS, 'hung')),
  ]);
  return { value, ms: Date.now() - start };
};

// Just enough Redis: GET answers "cached", everything else OK.
let silent = false;
const sockets = new Set();
const server = net.createServer((socket) => {
  sockets.add(socket);
  socket.on('error', () => {});
  socket.on('close', () => sockets.delete(socket));
  socket.on('data', (data) => {
    if (silent) return;
    for (const [, command] of data.toString().matchAll(/\*\d+\r\n\$\d+\r\n(\w+)/g)) {
      socket.write(command === 'GET' ? '$8\r\n"cached"\r\n' : '+OK\r\n');
    }
  });
});
const listen = (port = 0) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

(async () => {
  await listen();
  const { port } = server.address();
  const cache = buildRedisCache(`redis://127.0.0.1:${port}`);
  await cache.connect();
  check('a working Redis answers', (await cache.get('k')) === 'cached');

  silent = true;
  for (const [name, args] of [['get', ['k']], ['put', ['k', { a: 1 }]], ['del', ['k']]]) {
    const { value, ms } = await timed(cache[name](...args));
    check(`${name}: a silent Redis is a miss`, value === null, `${value} after ${ms} ms`);
  }

  const closed = new Promise((resolve) => server.close(resolve));
  sockets.forEach((socket) => socket.destroy());
  await closed;
  for (const [name, args] of [['get', ['k']], ['put', ['k', { a: 1 }]], ['del', ['k']]]) {
    const { value, ms } = await timed(cache[name](...args));
    check(`${name}: a Redis that is gone is a miss`, value == null, `${value} after ${ms} ms`);
  }

  const away = buildRedisCache(`redis://127.0.0.1:${port}`);
  const start = await timed(away.connect());
  check('Parse can start without Redis', start.value === null, `${start.value} after ${start.ms} ms`);

  silent = false;
  await listen(port);
  let back = null;
  for (let i = 0; i < 40 && back !== 'cached'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    back = await cache.get('k');
  }
  check('it is used again once it is back', back === 'cached', String(back));

  process.exit(failed ? 1 : 0);
})();
