'use strict';
// Starts the service twice (one that may reach private addresses so there is something local to
// capture, one that may not) and checks the contract. Needs Chromium, i.e. `npx playwright install chromium`.
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const dns = require('node:dns').promises;
const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkUrl, resolvePublic, isBlockedAddress } = require('../src/netguard');
const { startGuardProxy, parseAuthority } = require('../src/guardProxy');

let failures = 0;
const check = async (name, fn) => {
  try { await fn(); console.log('  ok  ', name); }
  catch (e) { failures++; console.log('  FAIL', name, '\n      ', e.message); }
};

const KEY = 'test-key';
const post = (port, p, body, key = KEY) =>
  fetch(`http://127.0.0.1:${port}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }));

function start(port, extra, nodeArgs = []) {
  const child = spawn(process.execPath, [...nodeArgs, path.join(__dirname, '../src/server.js')], {
    env: { PATH: process.env.PATH, NODE_PATH: process.env.NODE_PATH || '', HOME: process.env.HOME || '/tmp',
      PORT: String(port), SCREENSHOT_API_KEY: KEY, ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}), ...extra },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => { if (String(d).includes('listening')) resolve(child); });
    child.on('exit', (c) => reject(new Error('exited ' + c)));
  });
}

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));

/** Answers a WebSocket handshake and sends one text frame. */
function greetWebSocket(req, socket, text) {
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.on('error', () => {});
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(Buffer.concat([Buffer.from([0x81, text.length]), Buffer.from(text)]));
}

/** One request to a proxy on `port`, as a browser would send it. */
const throughProxy = (port, url, headers = {}) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: url, headers: { host: new URL(url).host, ...headers } }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', reject).end();
});
const connectThrough = (port, authority) => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: authority })
    .on('connect', (res, socket) => { socket.destroy(); resolve(res.statusCode); }).on('error', reject).end();
});

/**
 * A certificate authority made for this run and a certificate for `localhost` signed by it. The
 * authority is trusted by the browsers started with `home` as their HOME, and by nothing else.
 * Null when openssl or certutil (libnss3-tools) is not installed.
 */
function testAuthority() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'screenshot-test-'));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: home, stdio: 'ignore' });
  try {
    run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Screenshot test CA',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', 'ca.key', '-out', 'ca.pem');
    run('openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=localhost', '-keyout', 'site.key', '-out', 'site.csr');
    fs.writeFileSync(path.join(home, 'site.ext'), 'subjectAltName=DNS:localhost\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n');
    run('openssl', 'x509', '-req', '-in', 'site.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'site.ext', '-out', 'site.pem');
    const db = path.join(home, '.pki/nssdb');
    fs.mkdirSync(db, { recursive: true });
    run('certutil', '-d', `sql:${db}`, '-N', '--empty-password');
    run('certutil', '-d', `sql:${db}`, '-A', '-n', 'screenshot-test', '-t', 'C,,', '-i', 'ca.pem');
    return { home, key: fs.readFileSync(path.join(home, 'site.key')), cert: fs.readFileSync(path.join(home, 'site.pem')) };
  } catch (e) {
    fs.rmSync(home, { recursive: true, force: true });
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function main() {
  console.log('netguard');
  await check('blocks private, loopback, metadata and mapped addresses', async () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0'])
      assert.equal(isBlockedAddress(a), true, a);
    for (const a of ['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])
      assert.equal(isBlockedAddress(a), false, a);
  });
  await check('refuses internal names and odd schemes', async () => {
    for (const u of ['http://mongo/', 'http://api:3000/', 'http://foo.internal/', 'http://x.local/', 'file:///etc/passwd', 'ftp://example.com', 'http://[::1]/', 'http://2130706433/'])
      assert.ok('error' in (await checkUrl(u)), u);
  });
  await check('refuses IPv6 ranges that carry an IPv4 address', async () => {
    for (const a of ['64:ff9b::a00:1', '64:ff9b:1::a00:1', '2002:a00:1::1', '2001:0:a00:1::1', '::ffff:a00:1'])
      assert.equal(isBlockedAddress(a), true, a);
  });
  await check('one private answer is enough to refuse a name', async () => {
    const lookup = dns.lookup;
    dns.lookup = async () => [{ address: '1.1.1.1', family: 4 }, { address: '10.0.0.5', family: 4 }];
    try { assert.ok('error' in (await resolvePublic('mixed.example.com'))); } finally { dns.lookup = lookup; }
  });

  console.log('guard proxy');
  await check('reads the address of a tunnel', async () => {
    assert.deepEqual(parseAuthority('example.com:443'), { hostname: 'example.com', port: 443 });
    assert.deepEqual(parseAuthority('[::1]:8443'), { hostname: '::1', port: 8443 });
    for (const a of ['', 'example.com', 'example.com:0', 'example.com:70000', '::1:443', 'http://example.com:80']) assert.equal(parseAuthority(a), null, a);
  });
  {
    let hits = 0;
    let seen = {};
    const inside = http.createServer((req, res) => { hits++; seen = req.headers; res.setHeader('set-cookie', ['a=1', 'b=2']); res.end('inside'); });
    const insidePort = await listen(inside);
    const strictProxy = await startGuardProxy();
    const openProxy = await startGuardProxy({ allowPrivate: true });
    try {
      await check('refuses private addresses and names, for requests and tunnels', async () => {
        for (const host of ['127.0.0.1', '[::1]', 'localhost', '169.254.169.254', '10.0.0.5', 'redis', 'api.internal']) {
          assert.equal((await throughProxy(strictProxy.port, `http://${host}:${insidePort}/`)).status, 403, host);
          assert.equal(await connectThrough(strictProxy.port, `${host}:${insidePort}`), 403, host);
        }
        assert.equal(hits, 0);
      });
      await check('dials the address it checked, whatever DNS says a moment later', async () => {
        const lookup = dns.lookup;
        const connect = net.Socket.prototype.connect;
        const dialled = [];
        let lookups = 0;
        dns.lookup = async () => [{ address: lookups++ ? '127.0.0.1' : '1.1.1.1', family: 4 }];
        net.Socket.prototype.connect = function (...args) {
          const options = Array.isArray(args[0]) ? args[0][0] : args[0];
          if (options.host !== 'changes.example.com') return connect.apply(this, args);
          options.lookup(options.host, { all: true }, (_e, list) => dialled.push(...list.map((x) => x.address)));
          process.nextTick(() => this.destroy(new Error('not dialled in this test')));
          return this;
        };
        try {
          assert.equal((await throughProxy(strictProxy.port, 'http://changes.example.com/')).status, 502);
          await connectThrough(strictProxy.port, 'changes.example.com:443').catch(() => {});
        } finally { dns.lookup = lookup; net.Socket.prototype.connect = connect; }
        assert.deepEqual(dialled, ['1.1.1.1', '1.1.1.1']);
      });
      await check('passes a request on without the headers meant for the proxy', async () => {
        const r = await throughProxy(openProxy.port, `http://127.0.0.1:${insidePort}/`, { 'proxy-connection': 'keep-alive', 'proxy-authorization': 'x', 'x-page': 'yes' });
        assert.equal(r.status, 200); assert.equal(r.body, 'inside');
        assert.deepEqual(r.headers['set-cookie'], ['a=1', 'b=2']);
        assert.equal(seen['x-page'], 'yes');
        assert.ok(!('proxy-connection' in seen) && !('proxy-authorization' in seen));
      });
      await check('a site that does not answer is an error, not a crash', async () => {
        assert.equal((await throughProxy(openProxy.port, 'http://127.0.0.1:1/')).status, 502);
      });
    } finally {
      strictProxy.close(); openProxy.close(); inside.close();
    }
  }

  // a local page to capture
  const site = http.createServer((req, res) => {
    if (req.url === '/redirect') { res.writeHead(302, { location: 'http://169.254.169.254/latest/' }); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Hello</title><body style="margin:0"><h1 id=a>Rendered</h1><script>document.getElementById("a").textContent="Rendered by JS"</script><div style="height:3000px;background:linear-gradient(red,blue)"></div>');
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const sitePort = site.address().port;
  const pageUrl = `http://127.0.0.1:${sitePort}/`;

  // An internal service nobody may reach, and a public site that points at it in every way a page can.
  const reached = [];
  const internal = http.createServer((req, res) => { reached.push(req.url); res.writeHead(200, { 'access-control-allow-origin': '*' }); res.end('internal'); });
  internal.on('upgrade', (req, socket) => { reached.push('websocket ' + req.url); greetWebSocket(req, socket, 'internal'); });
  const internalPort = await listen(internal);
  const inner = (name, how) => `http://${name}:${internalPort}/${how}`;
  let adHits = 0;
  const publicSite = http.createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://site.test');
    const html = (body) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Public</title>' + body); };
    if (pathname === '/to') { res.writeHead(302, { location: searchParams.get('url') }); return res.end(); }
    if (pathname === '/ad.js') { adHits++; return res.end(''); }
    if (pathname === '/app.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('document.body.append("script ran")'); }
    if (pathname === '/chat') return html(`<p id=a></p><script>new WebSocket('ws://' + location.host + '/').onmessage = (m) => { a.textContent = 'chat says ' + m.data }</script>`);
    if (pathname === '/leaks') return html(['127.0.0.1', 'inside.test'].map((name) => {
      const to = (how) => '/to?url=' + encodeURIComponent(inner(name, how));
      return `<iframe src="${to('iframe-redirect')}"></iframe><iframe src="${inner(name, 'iframe')}"></iframe>
        <img src="${to('image-redirect')}"><script src="${to('script-redirect')}"></script><link rel=stylesheet href="${to('style-redirect')}">
        <script>fetch('${to('fetch-redirect')}', { mode: 'no-cors' }).catch(() => {});
          fetch('${inner(name, 'fetch')}', { mode: 'no-cors' }).catch(() => {});
          navigator.sendBeacon('${to('beacon-redirect')}');
          new WebSocket('ws://${name}:${internalPort}/socket');</script>`;
    }).join('') + '<p>still a page</p>');
    return html('<h1>Public page</h1><script src="/app.js"></script><script src="http://ads.doubleclick.net:' + publicPort + '/ad.js"></script>');
  });
  publicSite.on('upgrade', (req, socket) => greetWebSocket(req, socket, 'hello'));
  const publicPort = await listen(publicSite);
  const publicUrl = (p) => `http://site.test:${publicPort}${p}`;

  const authority = testAuthority();
  let tls = null;
  if (authority) {
    tls = https.createServer({ key: authority.key, cert: authority.cert }, (req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>Secure</title><p id=a></p><script>new WebSocket("wss://" + location.host + "/").onmessage = (m) => { a.textContent = "secure chat says " + m.data }</script>');
    });
    tls.on('upgrade', (req, socket) => greetWebSocket(req, socket, 'hello'));
  }
  const tlsUrl = tls && `https://localhost:${await listen(tls)}/`;

  const open = await start(4101, { ALLOW_PRIVATE_URLS: 'true' });
  const strict = await start(4102, {
    STAND_IN: JSON.stringify({ 'site.test': '1.1.1.1', 'other.test': '1.1.1.1', 'ads.doubleclick.net': '1.1.1.1', 'inside.test': '10.0.0.5' }),
  }, ['--require', path.join(__dirname, 'standInSites.js')]);
  const trusting = authority && await start(4103, { ALLOW_PRIVATE_URLS: 'true', HOME: authority.home });
  try {
    console.log('service (private URLs allowed, for the test page)');
    await check('/health answers without a key', async () => {
      const r = await fetch('http://127.0.0.1:4101/health');
      assert.equal(r.status, 200);
    });
    await check('rejects a missing or wrong key', async () => {
      assert.equal((await post(4101, '/screenshot', { url: pageUrl }, null)).status, 401);
      assert.equal((await post(4101, '/screenshot', { url: pageUrl }, 'nope')).status, 401);
    });
    await check('400 without a url', async () => {
      assert.equal((await post(4101, '/screenshot', {})).status, 400);
    });
    await check('viewport screenshot is a JPEG', async () => {
      const r = await post(4101, '/screenshot', { url: pageUrl });
      assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));
      const buf = Buffer.from(r.body.base64, 'base64');
      assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8);
      assert.equal(r.body.mime, 'image/jpeg');
    });
    await check('full page is taller than the viewport', async () => {
      const a = await post(4101, '/screenshot', { url: pageUrl });
      const b = await post(4101, '/screenshot', { url: pageUrl, fullPage: true });
      assert.equal(b.status, 200);
      assert.ok(Buffer.from(b.body.base64, 'base64').length > 0);
      // JPEG SOF0/SOF2 marker carries the height
      const dims = (buf) => { for (let i = 2; i < buf.length - 9;) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m >= 0xc0 && m <= 0xc2) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + buf.readUInt16BE(i + 2); } };
      const da = dims(Buffer.from(a.body.base64, 'base64')), db = dims(Buffer.from(b.body.base64, 'base64'));
      assert.equal(da.h, 900); assert.ok(db.h > 2500, 'full page height ' + db.h);
    });
    await check('/render runs the page JavaScript', async () => {
      const r = await post(4101, '/render', { url: pageUrl });
      assert.equal(r.status, 200);
      assert.match(r.body.html, /Rendered by JS/);
    });

    console.log('service (strict, as deployed)');
    await check('refuses a loopback page', async () => {
      const r = await post(4102, '/screenshot', { url: pageUrl });
      assert.equal(r.status, 422); assert.match(r.body.error, /Blocked/);
    });
    await check('refuses the metadata address and internal names', async () => {
      for (const u of ['http://169.254.169.254/latest/meta-data/', 'http://redis:6379/', 'http://10.0.0.5/', 'file:///etc/passwd']) {
        const r = await post(4102, '/render', { url: u });
        assert.equal(r.status, 422, u);
      }
    });
    await check('a public page renders, with its scripts and without its ads', async () => {
      const r = await post(4102, '/render', { url: publicUrl('/') });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.body.html, /Public page/); assert.match(r.body.html, /script ran/);
      assert.equal(adHits, 0);
      await post(4102, '/render', { url: publicUrl('/'), blockAds: false });
      assert.equal(adHits, 1);
    });
    await check('a redirect to another public page is followed', async () => {
      const r = await post(4102, '/render', { url: publicUrl('/to?url=' + encodeURIComponent('http://other.test:' + publicPort + '/')) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(new URL(r.body.finalUrl).hostname, 'other.test'); assert.match(r.body.html, /Public page/);
    });
    await check('a page can use its own WebSocket', async () => {
      const r = await post(4102, '/render', { url: publicUrl('/chat') });
      assert.match(r.body.html || '', /chat says hello/);
    });
    await check('a redirect to an address we refuse is an error', async () => {
      for (const name of ['127.0.0.1', 'inside.test', 'localhost', '[::1]']) {
        const r = await post(4102, '/screenshot', { url: publicUrl('/to?url=' + encodeURIComponent(inner(name, 'page-redirect'))) });
        assert.equal(r.status, 422, name + ' ' + r.status); assert.match(r.body.error, /Blocked/);
      }
      assert.deepEqual(reached, []);
    });
    await check('nothing on a page reaches an internal address: redirects, frames, fetch, beacons, WebSockets', async () => {
      const r = await post(4102, '/render', { url: publicUrl('/leaks') });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.match(r.body.html, /still a page/);
      assert.deepEqual(reached, []);
    });

    console.log('service (HTTPS)');
    if (!authority) console.log('  skipped: needs openssl and certutil (libnss3-tools)');
    else {
      await check('an https page and its secure WebSocket load through the proxy', async () => {
        const r = await post(4103, '/render', { url: tlsUrl });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        assert.match(r.body.html, /secure chat says hello/);
      });
      await check('a certificate the browser does not trust is still refused', async () => {
        const r = await post(4101, '/render', { url: tlsUrl });
        assert.equal(r.status, 502); assert.match(r.body.error, /ERR_CERT/);
      });
    }
  } finally {
    for (const child of [open, strict, trusting]) child?.kill();
    for (const server of [site, internal, publicSite, tls]) { server?.close(); server?.closeAllConnections(); }
    if (authority) fs.rmSync(authority.home, { recursive: true, force: true });
  }
  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
