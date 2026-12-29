'use strict';
// Decides which hosts may be reached on behalf of a user: public internet addresses only.
// `checkUrl` answers for a URL before it is asked for; `resolvePublic` gives guardProxy.js the
// addresses it may connect to, so what is checked and what is dialled are the same thing.

const dns = require('node:dns').promises;
const net = require('node:net');

const blocked = new net.BlockList();
for (const [addr, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(addr, bits, 'ipv4');
for (const [addr, bits] of [
  ['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
  // ranges that carry an IPv4 address inside them (NAT64, Teredo, 6to4)
  ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2001::', 32], ['2002::', 16],
]) {
  blocked.addSubnet(addr, bits, 'ipv6');
}

function isBlockedAddress(address) {
  let a = address.replace(/^\[|\]$/g, '');
  // ::ffff:10.0.0.1 -> the IPv4 behind it
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  if (mapped) a = mapped[1];
  const family = net.isIP(a);
  if (!family) return true;
  return blocked.check(a, family === 4 ? 'ipv4' : 'ipv6');
}

const cache = new Map(); // hostname -> { addresses, until }; addresses is null when it is blocked
const TTL_MS = 30_000;

/**
 * The addresses `hostname` may be reached at. Every answer has to be public: one private address
 * is enough to refuse the name.
 * @returns {Promise<{addresses:{address:string,family:number}[]}|{error:string}>}
 */
async function resolvePublic(hostname, { allowPrivate = false } = {}) {
  const host = String(hostname).replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return { error: 'Missing hostname' };
  const family = net.isIP(host);
  if (family) {
    return !allowPrivate && isBlockedAddress(host) ? { error: 'Blocked address' } : { addresses: [{ address: host, family }] };
  }
  const name = host.replace(/\.$/, '');
  if (!allowPrivate && (!name.includes('.') || /\.(local|internal|localhost)$/.test(name))) return { error: 'Blocked host' };

  const hit = cache.get(host);
  if (hit && hit.until > Date.now()) return hit.addresses ? { addresses: hit.addresses } : { error: 'Blocked address' };

  let found;
  let timer;
  try {
    found = await Promise.race([
      dns.lookup(host, { all: true }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('DNS lookup timeout')), 3000); }),
    ]);
  } catch (e) {
    return { error: e && e.code === 'ENOTFOUND' ? 'DNS_PROBE_FINISHED_NXDOMAIN' : (e && e.message) || 'DNS lookup failed' };
  } finally {
    clearTimeout(timer);
  }
  if (!found.length) return { error: 'DNS lookup failed' };
  const addresses = allowPrivate || found.every((x) => !isBlockedAddress(x.address)) ? found : null;
  if (cache.size > 5000) cache.clear();
  cache.set(host, { addresses, until: Date.now() + TTL_MS });
  return addresses ? { addresses } : { error: 'Blocked address' };
}

/** @returns {Promise<{ok:true}|{error:string}>} */
async function checkUrl(rawUrl, { allowPrivate = false } = {}) {
  let u;
  try { u = new URL(rawUrl); } catch { return { error: 'Invalid URL' }; }
  if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:') return { ok: true };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'Unsupported protocol' };
  if (allowPrivate) return { ok: true };
  const target = await resolvePublic(u.hostname);
  return 'error' in target ? target : { ok: true };
}

module.exports = { checkUrl, resolvePublic, isBlockedAddress };
