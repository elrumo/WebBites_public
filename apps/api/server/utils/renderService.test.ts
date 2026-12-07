/** Run: npm run test:renderService */
import { screenshotServiceBase, screenshotServiceUrl, screenshotServiceKey, geekflareKey, renderProvider, fetchRenderedHtml } from './renderService';

let pass = 0, fail = 0;
const check = (name: string, cond: boolean, detail = '') => {
    if (cond) { pass++; console.log(`  ok   ${name}`); }
    else { fail++; console.error(`  FAIL ${name}${detail ? `\n        ${detail}` : ''}`); }
};
const MANAGED = ['SCREENSHOT_SERVICE_URL', 'SCREENSHOT_API_KEY', 'GEEKFLARE_API_KEY', 'VITE_SITERELIC_KEY', 'SITERELIC_KEY', 'RENDER_PROVIDER'];
const reset = () => { for (const k of MANAGED) delete process.env[k]; };

reset();
check('no service configured by default (nothing is sent anywhere)', screenshotServiceBase() === null);
check('no endpoint URL without a base', screenshotServiceUrl('screenshot') === null && screenshotServiceUrl('render') === null);
check('no Geekflare key by default', geekflareKey() === null);
check('no renderer by default', renderProvider() === null);
check('key defaults to empty', screenshotServiceKey() === '');

process.env.SCREENSHOT_SERVICE_URL = 'http://screenshot:3000/';
check('trailing slash is dropped', screenshotServiceBase() === 'http://screenshot:3000');
check('endpoint URLs are built from the base', screenshotServiceUrl('screenshot') === 'http://screenshot:3000/screenshot'
    && screenshotServiceUrl('render') === 'http://screenshot:3000/render');

process.env.SCREENSHOT_SERVICE_URL = 'https://shots.example.com/screenshot';
check('a base that already names the endpoint still works', screenshotServiceUrl('render') === 'https://shots.example.com/render');

process.env.SCREENSHOT_SERVICE_URL = '   ';
check('blank counts as unset', screenshotServiceBase() === null);

process.env.SCREENSHOT_API_KEY = 'k';
process.env.VITE_SITERELIC_KEY = ' abc ';
check('key and the old Siterelic key name are read', screenshotServiceKey() === 'k' && geekflareKey() === 'abc');
process.env.GEEKFLARE_API_KEY = 'gf';
check('GEEKFLARE_API_KEY wins over the old names', geekflareKey() === 'gf');

// Which renderer
reset();
process.env.GEEKFLARE_API_KEY = 'gf';
check('Geekflare alone is used', renderProvider() === 'geekflare');
process.env.SCREENSHOT_SERVICE_URL = 'http://shots:3000';
check('both set: the screenshot service by default', renderProvider() === 'screenshot');
process.env.RENDER_PROVIDER = 'siterelic';
check('RENDER_PROVIDER=siterelic still means Geekflare', renderProvider() === 'geekflare');
process.env.RENDER_PROVIDER = 'geekflare';
delete process.env.GEEKFLARE_API_KEY;
check('Geekflare picked without a key falls to the screenshot service', renderProvider() === 'screenshot');
process.env.RENDER_PROVIDER = 'screenshot';
delete process.env.SCREENSHOT_SERVICE_URL;
process.env.GEEKFLARE_API_KEY = 'gf';
check('screenshot picked without a service renders nothing', renderProvider() === null);

// Fallback, with fetch stubbed. A public IP literal passes the SSRF preflight without DNS.
const PAGE = 'https://93.184.215.14/article';
const realFetch = globalThis.fetch;
let calls: string[] = [];
const stub = (geekflare: () => Response) => {
    calls = [];
    globalThis.fetch = (async (input: any) => {
        const u = String(input);
        calls.push(u);
        if (u.startsWith('https://api.geekflare.com/')) return geekflare();
        if (u === 'http://shots:3000/render') return Response.json({ html: '<p>from the service</p>' });
        throw new Error(`unexpected fetch ${u}`);
    }) as typeof fetch;
};
const json = (body: unknown, status = 200) => Response.json(body, { status });

async function fallbackChecks() {
    reset();
    process.env.RENDER_PROVIDER = 'geekflare';
    process.env.GEEKFLARE_API_KEY = 'gf';
    process.env.SCREENSHOT_SERVICE_URL = 'http://shots:3000';

    stub(() => json({ apiStatus: 'success', data: { html: '<p>from geekflare</p>' } }));
    check('Geekflare\'s data.html is used', await fetchRenderedHtml(PAGE) === '<p>from geekflare</p>' && calls.length === 1);

    stub(() => json({ apiStatus: 'failed', message: 'Invalid API key' }, 401));
    check('a 401 from Geekflare falls back to the screenshot service',
        await fetchRenderedHtml(PAGE) === '<p>from the service</p>' && calls.length === 2, calls.join(', '));

    stub(() => json({ apiStatus: 'failed', data: null }));
    check('a failed Geekflare answer falls back too', await fetchRenderedHtml(PAGE) === '<p>from the service</p>');

    stub(() => { throw new Error('network down'); });
    check('a Geekflare network error falls back too', await fetchRenderedHtml(PAGE) === '<p>from the service</p>');

    delete process.env.SCREENSHOT_SERVICE_URL;
    stub(() => json({}, 402));
    check('no backup configured: null', await fetchRenderedHtml(PAGE) === null && calls.length === 1);

    process.env.SCREENSHOT_SERVICE_URL = 'http://shots:3000';
    stub(() => json({}, 500));
    check('a private address is never sent anywhere', await fetchRenderedHtml('http://10.0.0.5/') === null && calls.length === 0);
}

fallbackChecks().finally(() => {
    globalThis.fetch = realFetch;
    reset();
    console.log(`\n${pass} passed, ${fail} failed`);
    process.exit(fail ? 1 : 0);
});
