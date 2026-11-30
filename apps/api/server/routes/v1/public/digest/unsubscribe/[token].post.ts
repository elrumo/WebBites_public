import { defineHandler, getQuery, getRouterParam, setResponseHeader } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import { optOutByToken } from '#root/server/utils/digest';
import { isWellFormedFeedToken } from '#root/server/utils/digestCore';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'Confirm unsubscribing from digest emails',
    description: 'Turns off the digest email (`kind=digest`) or the bookmark stats email (`kind=stats`, the default) for the account the token belongs to.',
    responses: { '200': { description: 'HTML confirmation' } },
  },
});

export default defineHandler(async (event) => {
  const token = String(getRouterParam(event, 'token') || '');
  const kind = getQuery(event).kind === 'digest' ? 'digest' : 'stats';
  const done = isWellFormedFeedToken(token) && (await optOutByToken(token, kind));
  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WebBites emails</title></head>
<body style="font:16px/1.5 system-ui;max-width:420px;margin:15vh auto;padding:0 20px;color:#111"><h1 style="font-size:22px">${done ? 'Done. No more of those emails.' : 'This link is not valid any more.'}</h1>
<p style="color:#777;font-size:13px">You can turn them back on any time in WebBites, under Settings.</p></body></html>`;
});
