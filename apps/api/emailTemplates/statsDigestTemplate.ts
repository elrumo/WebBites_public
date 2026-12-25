import { escapeHtml } from '../server/utils/digestCore';
import { hourLabel, weekdayName, type BookmarkStats } from '../server/utils/bookmarkStats';

/**
 * The weekly / monthly "your bookmarks" email. Table layout and inline styles
 * only, like every other mail here. The interactive version (the wrapped
 * stories and the dashboard) is at `insightsUrl`.
 */

const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";
const serif = "Georgia,'Times New Roman',serif";

const HEAT = ['#ebedf0', '#c6d3ff', '#9aa9ff', '#6d5ff5', '#4a38d6'];

function heatColor(count: number, max: number): string {
  if (count <= 0 || max <= 0) return HEAT[0];
  const level = Math.min(4, Math.max(1, Math.ceil((count / max) * 4)));
  return HEAT[level];
}

/** GitHub-style grid: one column per week, Sunday at the top. */
export function heatmapHtml(heatmap: BookmarkStats['heatmap']): string {
  if (!heatmap.length) return '';
  const max = Math.max(...heatmap.map((d) => d.count));
  const first = new Date(`${heatmap[0].date}T00:00:00Z`).getUTCDay();
  const cells: Array<{ date: string; count: number } | null> = [...new Array(first).fill(null), ...heatmap];
  const weeks: Array<typeof cells> = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  const rows = [0, 1, 2, 3, 4, 5, 6].map((d) => `<tr>${weeks.map((w) => {
    const cell = w[d];
    const bg = cell ? heatColor(cell.count, max) : 'transparent';
    return `<td width="9" height="9" title="${cell ? escapeHtml(`${cell.date}: ${cell.count}`) : ''}" style="width:9px;height:9px;background:${bg};border-radius:2px;font-size:0;line-height:0">&nbsp;</td><td width="2" style="width:2px;font-size:0">&nbsp;</td>`;
  }).join('')}</tr><tr><td colspan="${weeks.length * 2}" height="2" style="height:2px;font-size:0;line-height:0">&nbsp;</td></tr>`).join('');
  return `<table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:separate">${rows}</table>`;
}

function bar(label: string, count: number, pct: number): string {
  return `<tr><td style="font-family:${sans};font-size:13px;color:#333;padding:3px 10px 3px 0;white-space:nowrap">${escapeHtml(label)}</td>
<td width="100%" style="padding:3px 0"><div style="background:#ebedf0;border-radius:4px"><div style="width:${Math.max(3, pct)}%;background:#6d5ff5;border-radius:4px;height:8px;font-size:0;line-height:0">&nbsp;</div></div></td>
<td style="font-family:${sans};font-size:12px;color:#8a8a8a;padding:3px 0 3px 10px">${count}</td></tr>`;
}

export function statsDigestEmail(stats: BookmarkStats, options: { insightsUrl: string; unsubscribeUrl: string }): { subject: string; html: string; text: string } {
  const label = stats.period === 'weekly' ? 'week' : stats.period === 'monthly' ? 'month' : 'year';
  const subject = stats.total
    ? `Your ${label} in bookmarks: ${stats.total} saved, you are ${stats.bookmarkerType.title.replace(/^The /, 'the ')}`
    : `Your ${label} in bookmarks`;

  const types = stats.types.slice(0, 5).map((t) => bar(t.type === 'website' ? 'Web pages' : `${t.type[0].toUpperCase()}${t.type.slice(1)}s`, t.count, t.pct)).join('');
  const tags = stats.topTags.slice(0, 6).map((t) => `<span style="display:inline-block;font-family:${sans};font-size:12px;color:#4a38d6;background:#eeecff;border-radius:999px;padding:4px 10px;margin:0 6px 6px 0">#${escapeHtml(t.tag)} <span style="opacity:.6">${t.count}</span></span>`).join('');
  const domains = stats.topDomains.slice(0, 4).map((d) => `<div style="font-family:${sans};font-size:13px;color:#444;padding:2px 0">${escapeHtml(d.domain)} <span style="color:#8a8a8a">${d.count}</span></div>`).join('');
  const highlights = stats.highlights.map((h) => `<div style="padding:0 0 12px"><a href="${escapeHtml(h.url || options.insightsUrl)}" style="font-family:${serif};font-size:16px;font-weight:700;color:#111;text-decoration:none">${escapeHtml(h.title)}</a>${h.summary ? `<div style="font-family:${sans};font-size:13px;line-height:1.5;color:#555;margin-top:2px">${escapeHtml(h.summary)}</div>` : ''}</div>`).join('');

  const busiestDay = weekdayName(stats.rhythm.busiestWeekday);
  const busiestHour = hourLabel(stats.rhythm.busiestHour);
  const rhythm = busiestDay && busiestHour
    ? `You save most on <b>${busiestDay}s</b>, around <b>${busiestHour}</b>. A good time to schedule your reading.`
    : '';

  // Only what there is something to say about: a row of zeros is no news.
  const a = stats.activity;
  const activityParts = [
    a.opened ? `opened <b>${a.opened}</b> ${a.opened === 1 ? 'bookmark' : 'bookmarks'}` : '',
    a.articlesRead ? `read <b>${a.articlesRead}</b> feed ${a.articlesRead === 1 ? 'article' : 'articles'}` : '',
    a.todosDone ? `finished <b>${a.todosDone}</b> ${a.todosDone === 1 ? 'to-do' : 'to-dos'}` : '',
  ].filter(Boolean);
  const activityLine = activityParts.length
    ? `You ${activityParts.length > 1 ? `${activityParts.slice(0, -1).join(', ')} and ${activityParts[activityParts.length - 1]}` : activityParts[0]}.${a.unopened ? ` ${a.unopened} of what you saved ${a.unopened === 1 ? 'is' : 'are'} still unopened.` : ''}`
    : '';

  const section = (title: string, inner: string) => inner
    ? `<tr><td style="padding:22px 0 0"><div style="font-family:${sans};font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6d5ff5;font-weight:700;margin-bottom:10px">${title}</div>${inner}</td></tr>`
    : '';

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px 16px;background:#fafaf7"><div style="max-width:560px;margin:0 auto">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0">
<tr><td>
<div style="font-family:${sans};font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#8a8a8a">Your ${label} in WebBites</div>
<div style="font-family:${serif};font-size:56px;line-height:1;font-weight:700;color:#111;margin:10px 0 4px">${stats.total}</div>
<div style="font-family:${serif};font-size:18px;color:#444">${escapeHtml(stats.summary)}</div>
${stats.change !== null ? `<div style="font-family:${sans};font-size:13px;color:${stats.change >= 0 ? '#1a7f4b' : '#b3541e'};margin-top:6px">${stats.change >= 0 ? '+' : ''}${stats.change}% vs the ${label} before</div>` : ''}
</td></tr>
<tr><td style="padding:22px 0 0"><div style="background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:16px">
<div style="font-family:${sans};font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#8a8a8a">You are</div>
<div style="font-family:${serif};font-size:26px;font-weight:700;color:#111;margin:4px 0">${escapeHtml(stats.bookmarkerType.title)}</div>
<div style="font-family:${sans};font-size:14px;line-height:1.5;color:#444">${escapeHtml(stats.bookmarkerType.blurb)}</div></div></td></tr>
${section('What you got through', activityLine ? `<div style="font-family:${sans};font-size:14px;line-height:1.5;color:#444">${activityLine}</div>` : '')}
${section('What you save', types ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${types}</table>` : '')}
${section('Last 26 weeks', `${heatmapHtml(stats.heatmap)}<div style="font-family:${sans};font-size:12px;color:#8a8a8a;margin-top:6px">Current streak ${stats.streak.current} ${stats.streak.current === 1 ? 'day' : 'days'} &middot; longest ${stats.streak.longest}</div>`)}
${section('Your rhythm', rhythm ? `<div style="font-family:${sans};font-size:14px;line-height:1.5;color:#444">${rhythm}</div>` : '')}
${section('Top tags', tags)}
${section('Top sites', domains)}
${section('Worth a second look', highlights)}
<tr><td style="padding:26px 0 24px"><a href="${escapeHtml(options.insightsUrl)}" style="display:inline-block;font-family:${sans};font-size:14px;font-weight:600;color:#fff;background:#6d5ff5;text-decoration:none;padding:11px 20px;border-radius:999px">Play your wrapped</a></td></tr>
<tr><td style="padding:18px 0 0;border-top:1px solid #e5e5e5;font-family:${sans};font-size:12px;color:#8a8a8a;line-height:1.5">${stats.allTime} bookmarks saved in total. <a href="${escapeHtml(options.unsubscribeUrl)}" style="color:#8a8a8a">Stop these emails</a> or change how often they come in WebBites settings.</td></tr>
</table></div></body></html>`;

  const text = [
    subject,
    '',
    stats.summary,
    `You are ${stats.bookmarkerType.title}: ${stats.bookmarkerType.blurb}`,
    activityLine.replace(/<\/?b>/g, ''),
    stats.topTags.length ? `Top tags: ${stats.topTags.slice(0, 5).map((t) => `#${t.tag}`).join(', ')}` : '',
    `Streak: ${stats.streak.current} days (longest ${stats.streak.longest}).`,
    '',
    `Play your wrapped: ${options.insightsUrl}`,
    `Stop these emails: ${options.unsubscribeUrl}`,
  ].filter((l) => l !== '').join('\n');

  return { subject, html, text };
}
