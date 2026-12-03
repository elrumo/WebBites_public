/** Run with:  npm run test:cookieSecure */
import { cookieSecure } from './cookieSecure'

let pass = 0, fail = 0
const check = (name: string, ok: boolean) => { ok ? pass++ : (fail++, console.error('FAIL', name)) }

check('https address: Secure', cookieSecure('https://notes.example.com') === true)
check('https address behind a proxy: Secure', cookieSecure('https://notes.example.com/') === true)
check('plain http on a LAN address: not Secure', cookieSecure('http://192.168.1.130:8180') === false)
check('plain http on a hostname: not Secure', cookieSecure('http://nas.local') === false)
check('plain http on a Tailscale address: not Secure', cookieSecure('http://100.64.0.7:8180') === false)
check('http://localhost keeps Secure (secure context)', cookieSecure('http://localhost:8180') === true)
check('http://127.0.0.1 keeps Secure', cookieSecure('http://127.0.0.1') === true)

console.log(`\ncookieSecure: ${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
