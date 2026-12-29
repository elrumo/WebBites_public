/**
 * `safeFetch` connects to the address it checked, under the site's own name.
 *
 * Bun only (that is what pins the address):  bun server/utils/safeFetch.test.ts
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchAt } from './safeUrl'

if (!process.versions.bun) throw new Error('Run this one with bun')
for (const name of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy']) delete process.env[name]

let pass = 0, fail = 0
const check = (label: string, ok: boolean) => { if (ok) pass++; else { fail++; console.log(`FAIL: ${label}`) } }

const dir = mkdtempSync(join(tmpdir(), 'safe-fetch-'))
const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' })
openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'cert.pem', '-days', '2',
  '-subj', '/CN=site.test', '-addext', 'subjectAltName=DNS:site.test')
const cert = readFileSync(join(dir, 'cert.pem'), 'utf8')
const key = readFileSync(join(dir, 'key.pem'), 'utf8')
rmSync(dir, { recursive: true })

const answer: http.RequestListener = (req, res) => {
  if (req.url === '/moved') { res.writeHead(302, { location: '/there' }); res.end(); return }
  res.end(JSON.stringify({ host: req.headers.host, url: req.url, agent: req.headers['user-agent'] }))
}
const listen = (server: http.Server | https.Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
const plain = http.createServer(answer)
const secure = https.createServer({ cert, key }, answer)
const [port, tlsPort] = await Promise.all([listen(plain), listen(secure)])
const signal = () => AbortSignal.timeout(5000)

// None of these names resolve: only the address passed in can have been used.
const page = `http://site.test:${port}/page?q=1`
let response = await fetchAt(page, ['127.0.0.1'], { headers: { 'user-agent': 'me' }, signal: signal() })
const seen: any = await response.json()
check('the site sees its own name', seen.host === `site.test:${port}` && seen.url === '/page?q=1' && seen.agent === 'me')
check('the response keeps the address of the page', response.url === page)

response = await fetchAt(`http://site.test:${port}/moved`, ['127.0.0.1'], { redirect: 'manual', signal: signal() })
check('redirects are left to the caller', response.status === 302 && response.headers.get('location') === '/there')

response = await fetchAt(`http://site.test:${port}/`, ['127.0.0.2', '127.0.0.1'], { signal: signal() })
check('the next address is tried when one does not answer', response.status === 200)

response = await fetchAt(`https://site.test:${tlsPort}/`, ['127.0.0.1'], { tls: { ca: cert }, signal: signal() })
check('https: the certificate is checked against the name', response.status === 200)
const refused = (url: string, options: any) => fetchAt(url, ['127.0.0.1'], { ...options, signal: signal() }).then(() => false, () => true)
check('https: another name is refused', await refused(`https://other.test:${tlsPort}/`, { tls: { ca: cert } }))
check('https: an unknown authority is refused', await refused(`https://site.test:${tlsPort}/`, {}))

plain.close(); secure.close()
console.log(`${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
