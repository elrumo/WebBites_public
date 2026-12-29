/** Which links from other people may be followed:  tsx server/utils/safeLink.test.ts */

import { isUnsafeLink, safeLink, webLink, withSafeLinks } from './safeLink'

let pass = 0, fail = 0
const check = (label: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log(`FAIL: ${label}`) } }

for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', '\u0001javascript:x', 'java\nscript:x', 'java\tscript:x',
  'vbscript:x', 'data:text/html,x', 'blob:https://a.test/1', 'file:///etc/hosts']) {
  check(`left out: ${JSON.stringify(url)}`, isUnsafeLink(url) && safeLink(url) === null && webLink(url) === null)
}
for (const url of ['https://a.test/x?y=javascript:1', 'http://a.test', 'a.test/page', 'mailto:me@a.test', '']) {
  check(`kept: ${JSON.stringify(url)}`, safeLink(url) === url)
}
check('only web pages', webLink('https://a.test/') === 'https://a.test/' && webLink('mailto:me@a.test') === null && webLink('a.test') === null)
check('not a string', safeLink({ $ne: 1 }) === null && safeLink(undefined) === null)

const card = { name: 'Mug', price: 12, url: 'javascript:x', image: 'data:image/png;base64,AA', offers: [{ url: 'https://shop.test' }, { url: 'data:text/html,x' }], at: null }
check('inside a stored card', JSON.stringify(withSafeLinks(card)) === JSON.stringify({ ...card, url: null, offers: [{ url: 'https://shop.test' }, { url: null }] }))
check('nothing to clean', withSafeLinks(null) === null && withSafeLinks(undefined) === undefined)

console.log(`safeLink: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
