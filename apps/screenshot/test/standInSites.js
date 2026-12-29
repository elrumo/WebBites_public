'use strict';
// Loaded into the service by the tests (node --require), so that "the internet" is on this machine.
// STAND_IN maps a hostname to the address DNS gives for it. A connection to such a name, once the
// service has decided to make it, lands on 127.0.0.1; any other connection is left alone.
const dns = require('node:dns').promises;
const net = require('node:net');

const names = JSON.parse(process.env.STAND_IN || '{}');

const lookup = dns.lookup;
dns.lookup = async (host, options) =>
  (names[host] ? [{ address: names[host], family: net.isIP(names[host]) }] : lookup.call(dns, host, options));

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0] : null;
  const options = normalized ? normalized[0] : args[0];
  if (options && typeof options === 'object' && names[options.host]) {
    const local = { ...options, host: '127.0.0.1', lookup: undefined };
    if (normalized) normalized[0] = local; else args[0] = local;
  }
  return connect.apply(this, args);
};
