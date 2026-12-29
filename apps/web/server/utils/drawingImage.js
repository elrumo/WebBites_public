/**
 * What a drawing's image may be, and the extension its file gets.
 *
 * Pictures only, by their declared type: the file is served from an address people open in a tab, so
 * it must never be something a browser treats as a page. SVG is one of those, and is not here.
 */
const EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/heic': 'heic',
}

/** `{ mime, extension }` for a content type we keep (parameters and case ignored), or null. */
export function drawingImageType(contentType) {
  const mime = String(contentType ?? '').split(';')[0].trim().toLowerCase()
  return Object.hasOwn(EXTENSIONS, mime) ? { mime, extension: EXTENSIONS[mime] } : null
}

/** The name a file is stored under: the client's, without its extension and anything but plain characters. */
export function drawingImageName(name, extension) {
  const base = String(name ?? '').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-').slice(0, 80)
  return `${/\w/.test(base) ? base : 'drawing-asset'}.${extension}`
}
