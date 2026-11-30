import { siteUrl } from '#root/server/utils/site';
import { defineHandler, getRouterParam, HTTPError, setResponseHeaders } from 'nitro/h3';
import { defineRouteMeta } from 'nitro';
import crypto from 'crypto';
import Parse from 'parse/node.js';
import { initParseForBoards } from '#root/server/utils/boardUtils';
import { DIGESTS_CLASS, digestOpenUrl, feedUrl, findSettingsByToken } from '#root/server/utils/digest';
import { isWellFormedFeedToken, renderAtomFeed, sanitizePayload, type FeedEntry } from '#root/server/utils/digestCore';

defineRouteMeta({
  openAPI: {
    tags: ['Digest'],
    summary: 'A user\'s digests as an Atom feed',
    description: 'Public in the sense that it needs no sign-in: the 192-bit random token in the path is the credential, which is how feed readers authenticate. Newest 50 digests, each with the full text as HTML. Rotate the token with `POST /v1/digest/feed/rotate`.',
    responses: { '200': { description: 'Atom XML' }, '404': { description: 'Unknown token' } },
  },
});

export default defineHandler(async (event) => {
  const token = String(getRouterParam(event, 'token') || '');
  // Same answer for a malformed and an unknown token: no oracle.
  if (!isWellFormedFeedToken(token)) throw new HTTPError({ statusCode: 404, statusMessage: 'Not found' });
  initParseForBoards();
  const settings = await findSettingsByToken(token);
  if (!settings) throw new HTTPError({ statusCode: 404, statusMessage: 'Not found' });

  const userId = settings.get('user').id as string;
  const rows = await new Parse.Query(DIGESTS_CLASS)
    .equalTo('user', { __type: 'Pointer', className: '_User', objectId: userId })
    .descending('createdAt')
    .limit(50)
    .find({ useMasterKey: true });

  const entries: FeedEntry[] = [];
  for (const row of rows) {
    const payload = sanitizePayload(row.get('payload'));
    if (payload) entries.push({ id: row.id, createdAt: row.createdAt as Date, payload });
  }

  const xml = renderAtomFeed({
    selfUrl: feedUrl(token),
    siteUrl: siteUrl(),
    // A hash, so the feed's id never reveals the token or the account.
    feedId: crypto.createHash('sha256').update(token).digest('hex').slice(0, 32),
    entries,
    openUrl: digestOpenUrl,
  });
  setResponseHeaders(event, { 'Content-Type': 'application/atom+xml; charset=utf-8', 'Cache-Control': 'private, max-age=300' });
  return xml;
});
