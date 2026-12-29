// node server/utils/securityHeaders.test.js
import assert from 'node:assert/strict'
import { securityHeaders } from './securityHeaders.js'

const hsts = (appUrl, isHttps = true) => securityHeaders({ appUrl, isHttps })['strict-transport-security']

// On every answer, however it is reached
for (const options of [{ appUrl: '', isHttps: false }, { appUrl: 'https://webbites.example.com/', isHttps: true }]) {
  const headers = securityHeaders(options)
  assert.equal(headers['content-security-policy'], "frame-ancestors 'self'")
  assert.equal(headers['x-frame-options'], 'SAMEORIGIN')
  assert.equal(headers['x-content-type-options'], 'nosniff')
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin')
}

// HSTS binds the whole host name for months, so only over https and with the name to ourselves
assert.equal(hsts('https://webbites.example.com/'), 'max-age=15552000')
assert.equal(hsts('https://webbites.example.com:443'), 'max-age=15552000')
assert.equal(hsts('https://webbites.example.com/', false), undefined)
assert.equal(hsts('https://nas.example.com:8443/'), undefined)
assert.equal(hsts('http://192.168.1.10:3000/'), undefined)
for (const appUrl of ['', undefined, 'webbites.example.com']) assert.equal(hsts(appUrl), undefined)

console.log('securityHeaders: ok')
