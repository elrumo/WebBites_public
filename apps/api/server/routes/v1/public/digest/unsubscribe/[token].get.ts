import { defineHandler, getQuery, getRouterParam, setResponseHeader } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { escapeHtml, isWellFormedFeedToken } from '#root/server/utils/digestCore';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Unsubscribe page for digest emails',
    description: 'The link in an email footer. Shows a button that POSTs to the same path; a GET alone changes nothing, so mail scanners that open links cannot unsubscribe anyone.',
    responses: { '200': { description: 'HTML' } },
  },
});

export default defineHandler(async (event) => {
  const token = String(getRouterParam(event, 'token') || '');
  const kind = getQuery(event).kind === 'digest' ? 'digest' : 'stats';
  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8');
  const what = kind === 'digest' ? 'digest emails' : 'weekly and monthly bookmark summary emails';
  const form = isWellFormedFeedToken(token)
    ? `<form method="post" action="?kind=${kind}"><button type="submit" style="font:600 15px system-ui;padding:12px 22px;border:0;border-radius:999px;background:#6d5ff5;color:#fff;cursor:pointer">Stop sending me ${escapeHtml(what)}</button></form>`
    : '<p>This link is not valid any more.</p>';
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WebBites emails</title></head>
<body style="font:16px/1.5 system-ui;max-width:420px;margin:15vh auto;padding:0 20px;color:#111"><h1 style="font-size:22px">WebBites emails</h1>${form}
<p style="color:#777;font-size:13px">You can turn them back on any time in WebBites, under Settings.</p></body></html>`;
});
