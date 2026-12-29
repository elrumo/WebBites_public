/** The page shown before another service is connected:  tsx server/utils/connectConfirm.test.ts */

import { connectAnswer, connectHtml } from './connectConfirm'

let pass = 0, fail = 0
const check = (label: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log(`FAIL: ${label}`) } }
const refused = (input: unknown) => { try { connectAnswer(input); return false } catch (error: any) { return error.status === 400 } }

const html = connectHtml({
  app: 'WebBites', service: 'Raindrop.io', gives: 'read your bookmarks', account: '"><script>alert(1)</script>@a.test',
  code: 'c"><img src=x>', state: "s'x", cancel: 'https://bites.test/app?importConnect=raindrop&error=denied',
})
check('names the account, as text', html.includes('&lt;script&gt;alert(1)&lt;/script&gt;@a.test') && !html.includes('<script'))
check('code and state cannot leave their fields', !html.includes('<img') && html.includes('name="code" value="c&quot;&gt;&lt;img src=x&gt;"'))
check('posts back to the same address', html.includes('<form method="post" action="?">'))

check('a code and a state', JSON.stringify(connectAnswer({ code: 'c', state: 's' })) === '{"state":"s","code":"c"}')
check('declined at the provider', connectAnswer({ code: 'c', state: 's', error: 'access_denied' }).code === null)
check('no state', refused({ code: 'c' }) && refused(null) && refused({ code: 'c', state: ['a', 'b'] }) && refused({ code: 'c', state: 'x'.repeat(201) }))
check('a repeated code is no code', connectAnswer({ code: ['a', 'b'], state: 's' }).code === null)

console.log(`connectConfirm: ${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
