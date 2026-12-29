import { defineRouteMeta } from 'nitro'
import { defineHandler, getRouterParam, sendRedirect, HTTPError } from 'nitro/h3';
import { initParseForBoards } from '#root/server/utils/boardUtils';
import { saveBackupDestination } from '#root/server/utils/backups';
import { connectForm } from '#root/server/utils/connectConfirm';
import { takeOAuthState } from '#root/server/utils/importConnectors';
import { exchangeOAuthCode, isOAuthProvider, oauthProviderName } from '#root/server/utils/backupDestinations';
import { siteUrl } from '#root/server/utils/site';

defineRouteMeta({
  openAPI: {
    tags: ['Backups'],
    summary: 'Finish connecting Google Drive / Dropbox',
    description: 'The button on the callback page. The refresh token is stored encrypted and the browser goes back to `/app?backupConnect={provider}`.',
    responses: { 302: { description: 'Back to the web app' } },
  },
});

export default defineHandler(async (event) => {
  const provider = String(getRouterParam(event, 'provider'));
  if (!isOAuthProvider(provider)) throw new HTTPError({ statusCode: 404, statusMessage: `Unknown provider "${provider}"` });

  const { code, state } = await connectForm(event);
  const pending = await takeOAuthState(state);
  if (!pending) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link has expired — start again from Settings › Backups.' });

  const back = `${siteUrl()}/app?backupConnect=${provider}`;
  try {
    initParseForBoards();
    const { secret, folderId } = await exchangeOAuthCode(provider, code);
    await saveBackupDestination(pending.userId, provider, secret, oauthProviderName(provider), folderId);
  } catch (err: any) {
    console.error(`[backups] ${provider} connect failed for ${pending.userId}:`, err?.message || err);
    return sendRedirect(event, `${back}&error=failed`, 303);
  }
  return sendRedirect(event, back, 303);
});
