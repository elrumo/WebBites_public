// node server/utils/drawingImage.test.js
import assert from 'node:assert/strict'
import { drawingImageName, drawingImageType } from './drawingImage.js'

assert.deepEqual(drawingImageType('image/jpeg'), { mime: 'image/jpeg', extension: 'jpg' })
assert.deepEqual(drawingImageType(' IMAGE/PNG; charset=binary'), { mime: 'image/png', extension: 'png' })

// Nothing a browser would open as a page, and nothing that is not a type
for (const type of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'image/', 'image/png,text/html', 'constructor', '', null, undefined, {}]) {
  assert.equal(drawingImageType(type), null, String(type))
}

// The extension is the picture's own, whatever the name says
assert.equal(drawingImageName('asset:a1b2.png', 'png'), 'asset-a1b2.png')
assert.equal(drawingImageName('photo.html', 'jpg'), 'photo.jpg')
assert.equal(drawingImageName('a.html.png', 'png'), 'a-html.png')
assert.equal(drawingImageName('../../x/y.png', 'png'), '-x-y.png')
assert.equal(drawingImageName('x'.repeat(500), 'png').length, 84)
for (const name of [undefined, null, '', '.png', '///']) assert.equal(drawingImageName(name, 'png'), 'drawing-asset.png')

console.log('drawingImage: ok')
