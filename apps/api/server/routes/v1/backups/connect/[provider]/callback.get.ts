import { defineRouteMeta } from 'nitro'
import { defineHandler, getQuery, getRouterParam, sendRedirect, HTTPError } from 'nitro/h3';
import { connectAnswer, connectPage } from '#root/server/utils/connectConfirm';
import { peekOAuthState, takeOAuthState } from '#root/server/utils/importConnectors';
import { isOAuthProvider, oauthProviderName } from '#root/server/utils/backupDestinations';
import { siteUrl } from '#root/server/utils/site';

defineRouteMeta({
  openAPI: {
    tags: ['Backups'],
    summary: 'Google Drive / Dropbox OAuth callback',
    description: 'The provider redirects here. Shows which account is being connected, with a button that POSTs to the same path; a GET alone connects nothing.',
    responses: { 200: { description: 'HTML' }, 302: { description: 'Declined: back to the web app' } },
  },
});

export default defineHandler(async (event) => {
  const provider = String(getRouterParam(event, 'provider'));
  if (!isOAuthProvider(provider)) throw new HTTPError({ statusCode: 404, statusMessage: `Unknown provider "${provider}"` });

  const { code, state } = connectAnswer(getQuery(event));
  const pending = await peekOAuthState(state);
  if (!pending) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link has expired — start again from Settings › Backups.' });

  const cancel = `${siteUrl()}/app?backupConnect=${provider}&error=denied`;
  if (!code) {
    await takeOAuthState(state);
    return sendRedirect(event, cancel);
  }
  const service = oauthProviderName(provider);
  return connectPage(event, { service, gives: `keep its backups in your ${service}`, userId: pending.userId, code, state, cancel });
});
