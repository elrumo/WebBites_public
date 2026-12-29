'use strict';
// The browser's only way out. Chromium is started with this loopback proxy, so every connection it
// opens (pages, redirects, iframes, sub-resources, WebSockets) is made here: the name is resolved
// once, refused unless it is public (netguard.js), and dialled at the addresses that were checked.
// HTTPS stays end to end: CONNECT only carries the bytes, and Chromium verifies the certificate.

const http = require('node:http');
const net = require('node:net');
const { resolvePublic } = require('./netguard');

const IDLE_MS = 120_000;

// About one connection, not about the message: never passed on (RFC 9110, 7.6.1).
const HOP_BY_HOP = [
  'connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
];
function endToEnd(headers) {
  const out = { ...headers };
  for (const name of [...HOP_BY_HOP, ...String(headers.connection || '').toLowerCase().split(',').map((s) => s.trim())]) delete out[name];
  return out;
}

/** Connection options that can only reach the addresses that were checked: no second DNS answer. */
const pinned = (hostname, port, addresses) => ({
  host: hostname,
  port,
  lookup: (_host, options, done) => (options.all ? done(null, addresses) : done(null, addresses[0].address, addresses[0].family)),
  autoSelectFamilyAttemptTimeout: 1000,
});

/** "host:port" or "[v6]:port", as CONNECT writes it. */
function parseAuthority(authority) {
  const match = /^(?:\[([0-9a-f:.]+)\]|([^:[\]/@]+)):(\d{1,5})$/i.exec(authority || '');
  const port = match ? Number(match[3]) : 0;
  return port > 0 && port < 65536 ? { hostname: match[1] || match[2], port } : null;
}

/** http:// pages: the browser sends the whole request here. */
async function forward(req, res, allowPrivate) {
  const refuse = (status) => { if (!res.headersSent) res.writeHead(status); res.end(); };
  req.on('error', () => {});
  res.on('error', () => {});

  let url;
  try { url = new URL(req.url); } catch { return refuse(400); }
  if (url.protocol !== 'http:') return refuse(400);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const target = await resolvePublic(hostname, { allowPrivate });
  if ('error' in target) return refuse(403);
  if (res.destroyed) return;

  const upstream = http.request({
    ...pinned(hostname, Number(url.port) || 80, target.addresses),
    agent: false,
    method: req.method,
    path: url.pathname + url.search,
    headers: endToEnd(req.headers),
  });
  upstream.setTimeout(IDLE_MS, () => upstream.destroy());
  upstream.on('response', (answer) => {
    answer.on('error', () => res.destroy());
    try { res.writeHead(answer.statusCode, endToEnd(answer.headers)); } catch { answer.destroy(); return refuse(502); }
    answer.pipe(res);
  });
  upstream.on('error', () => (res.headersSent ? res.destroy() : refuse(502)));
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

/** https:// and WebSockets: the browser asks for a tunnel and speaks to the site through it. */
async function tunnel(req, socket, head, allowPrivate) {
  socket.on('error', () => {});
  const authority = parseAuthority(req.url);
  const target = authority ? await resolvePublic(authority.hostname, { allowPrivate }) : { error: 'Invalid address' };
  if ('error' in target) return socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
  if (socket.destroyed) return;

  const upstream = net.connect(pinned(authority.hostname, authority.port, target.addresses));
  const close = () => { upstream.destroy(); socket.destroy(); };
  for (const end of [upstream, socket]) {
    end.setTimeout(IDLE_MS, close);
    end.on('close', close);
  }
  upstream.on('error', close);
  upstream.on('connect', () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
}

/** @returns {Promise<{port:number, close:() => void}>} */
function startGuardProxy({ allowPrivate = false } = {}) {
  const server = http.createServer((req, res) => {
    forward(req, res, allowPrivate).catch(() => res.destroy());
  });
  server.on('connect', (req, socket, head) => {
    tunnel(req, socket, head, allowPrivate).catch(() => socket.destroy());
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      close: () => { server.close(); server.closeAllConnections(); },
    }));
  });
}

module.exports = { startGuardProxy, parseAuthority };
