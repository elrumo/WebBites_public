import { HTTPError, readBody, setResponseHeader } from 'nitro/h3'
import type { H3Event } from 'nitro/h3'
import Parse from 'parse/node.js'
import { initParseForBoards } from './boardUtils'
import { escapeHtml } from './digestCore'
import { appName } from './site'

/**
 * The last step of connecting another service: the page that says whose WebBites account it is for.
 *
 * The provider sends the browser back with a code and the `state` made for whoever started. Nothing
 * says they are the same person: a link started by one person can be opened by another, whose
 * bookmarks or files would then belong to the first one's account. So the callback changes nothing on
 * its own. It names the account and shows a button, which posts the code back.
 */
export async function connectPage(event: H3Event, { service, gives, userId, code, state, cancel }: {
  service: string
  /** What the account gets, as the end of "This lets it …". */
  gives: string
  userId: string
  code: string
  state: string
  cancel: string
}): Promise<string> {
  initParseForBoards()
  const user = await new Parse.Query(Parse.User).select('email', 'username').get(userId, { useMasterKey: true })
  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8')
  // Not in a frame, where the button could be put under somebody's pointer.
  setResponseHeader(event, 'Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
  setResponseHeader(event, 'X-Frame-Options', 'DENY')
  setResponseHeader(event, 'Referrer-Policy', 'no-referrer')
  setResponseHeader(event, 'Cache-Control', 'no-store')
  return connectHtml({ app: appName(), service, gives, account: user.get('email') || user.get('username') || '', code, state, cancel })
}

export function connectHtml(page: { app: string; service: string; gives: string; account: string; code: string; state: string; cancel: string }): string {
  const { app, service, gives, account, code, state, cancel } = Object.fromEntries(
    Object.entries(page).map(([key, value]) => [key, escapeHtml(value)])) as typeof page
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Connect ${service}</title></head>
<body style="font:16px/1.5 system-ui;max-width:420px;margin:15vh auto;padding:0 20px;color:#111;background:#fff"><h1 style="font-size:22px">Connect ${service}?</h1>
<p>Your ${service} account will be connected to this ${app} account:</p><p style="font-weight:600;overflow-wrap:anywhere">${account}</p><p>This lets it ${gives}.</p>
<form method="post" action="?"><input type="hidden" name="code" value="${code}"><input type="hidden" name="state" value="${state}"><button type="submit" style="font:600 15px system-ui;padding:12px 22px;border:0;border-radius:999px;background:#6d5ff5;color:#fff;cursor:pointer">Connect</button> <a href="${cancel}" style="padding:12px 16px;color:#555">Cancel</a></form>
<p style="color:#666;font-size:13px">If this is not your account, or you did not start this yourself, choose Cancel.</p></body></html>`
}

/** `code` and `state` as one short string each: from the provider's redirect, or the page's own form. */
export function connectAnswer(input: any): { code: string | null; state: string } {
  const text = (value: unknown, max: number) => (typeof value === 'string' && value.length > 0 && value.length <= max ? value : null)
  const state = text(input?.state, 200)
  if (!state) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link is not valid. Start again.' })
  return { state, code: input.error ? null : text(input.code, 4096) }
}

export async function connectForm(event: H3Event): Promise<{ code: string; state: string }> {
  const { code, state } = connectAnswer(await readBody(event).catch(() => null))
  if (!code) throw new HTTPError({ statusCode: 400, statusMessage: 'That sign-in link is not valid. Start again.' })
  return { code, state }
}
