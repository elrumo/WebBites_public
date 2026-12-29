// node app/utils/externalUrl.test.js
import assert from 'node:assert/strict'
import { httpUrl, openExternal } from './externalUrl.js'

// Web addresses, in their normal form
assert.equal(httpUrl('https://example.com/a?b=c#d'), 'https://example.com/a?b=c#d')
assert.equal(httpUrl(' HTTP://Example.com '), 'http://example.com/')

// Anything else is not one: other schemes however they are spelled, relative paths, nothing at all
for (const raw of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:alert(1)',
  'javascript:alert(1)//https://example.com', 'data:text/html,hi', 'blob:https://example.com/x', 'file:///etc/hosts',
  'vbscript:x', 'mailto:me@example.com', '//example.com', '/app', 'example.com', '', null, undefined, {}, 7]) {
  assert.equal(httpUrl(raw), null, String(raw))
}

// Opens only those, in a tab that cannot reach back
{
  const opened = []
  globalThis.window = { open: (...args) => opened.push(args) }
  assert.equal(openExternal('javascript:alert(1)'), false)
  assert.equal(openExternal(null), false)
  assert.deepEqual(opened, [])
  assert.equal(openExternal('https://example.com'), true)
  assert.deepEqual(opened, [['https://example.com/', '_blank', 'noopener']])
}

console.log('externalUrl: ok')
