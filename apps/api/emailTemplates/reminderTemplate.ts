import { escapeHtml } from '../server/utils/digestCore';

/** A bookmark reminder. Table layout and inline styles only, like every other mail here. */

const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const serif = "Georgia,'Times New Roman',serif";

export function reminderEmail({ title, site, openUrl, appName }: { title: string; site: string; openUrl: string; appName: string }): { subject: string; html: string; text: string } {
  const subject = `Reminder: ${title}`.replace(/\s+/g, ' ').slice(0, 150);
  const showSite = site && site !== title;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 16px;background:#fafaf7"><div style="max-width:560px;margin:0 auto">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td>
<div style="font-family:${sans};font-size:14px;color:#6b6b6b">You asked to be reminded of this bookmark.</div>
<div style="font-family:${serif};font-size:26px;line-height:1.25;font-weight:700;color:#111;margin:10px 0 4px">${escapeHtml(title)}</div>
${showSite ? `<div style="font-family:${sans};font-size:14px;color:#6b6b6b">${escapeHtml(site)}</div>` : ''}
</td></tr>
<tr><td style="padding:22px 0 24px"><a href="${escapeHtml(openUrl)}" style="display:inline-block;font-family:${sans};font-size:14px;font-weight:600;color:#fff;background:#6d5ff5;text-decoration:none;padding:11px 20px;border-radius:999px">Open the bookmark</a></td></tr>
<tr><td style="padding:18px 0 0;border-top:1px solid #e5e5e5;font-family:${sans};font-size:12px;color:#6b6b6b;line-height:1.5">It is still on your to-do list in ${escapeHtml(appName)}. Mark it as done there once you are finished with it.</td></tr>
</table></div></body></html>`;
  const text = [
    'You asked to be reminded of this bookmark.',
    '',
    showSite ? `${title} (${site})` : title,
    `Open it: ${openUrl}`,
  ].join('\n');
  return { subject, html, text };
}
