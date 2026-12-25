/**
 * Bookmark reminders: "remind me about this on Friday at nine", by email or as a notification from the
 * native apps.
 *
 * The date and the channel are columns on the bookmark (`remindAt`, `remindVia`; the rules are in
 * apps/parse/src/todoState.js). The clients write them, this sends what is due, every few minutes, and
 * takes the date off the bookmark once the reminder is out. The bookmark stays a to-do.
 *
 * Sending comes before clearing: a crash in between reminds someone twice, the other order would forget it.
 * A reminder that cannot be sent stays due and is tried again, for a day.
 */

import Parse from 'parse/node.js';
import { reminderEmail } from '../../emailTemplates/reminderTemplate';
import type { ApnsAlert } from './apns';
import { accountEmail } from './digest';
import { pushToUser } from './digestPush';
import { isMailEnabled } from './mailer';
import { sendEmail } from './serverUtils';
import { appName, siteUrl } from './site';

export type ReminderChannel = 'email' | 'push';

export interface Reminder {
  id: string;
  userId: string;
  title: string;
  url: string;
  /** Hidden bookmarks: neither a lock screen nor an inbox gets to show what it is about. */
  hidden: boolean;
  remindAt: Date;
  remindVia: string;
}

const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;

/**
 * What to try, in order. The channel the person picked comes first and the other one is the way out when it
 * does not work: no app installed, notifications off, no mail server. A reminder in the wrong place beats none.
 */
export function reminderChannels(remindVia: string, { mailReady }: { mailReady: boolean }): ReminderChannel[] {
  const order: ReminderChannel[] = remindVia === 'notification' ? ['push', 'email'] : ['email', 'push'];
  return order.filter((channel) => channel !== 'email' || mailReady);
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function host(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** The name a reminder goes by: its title, else its site, and nothing telling for a hidden bookmark. */
export function reminderTitle(reminder: Pick<Reminder, 'title' | 'url' | 'hidden'>): string {
  if (reminder.hidden) return 'A private bookmark';
  return reminder.title.trim() || host(reminder.url) || 'A bookmark you saved';
}

export const reminderOpenUrl = (id: string): string => `${siteUrl()}/app?bookmarkId=${encodeURIComponent(id)}`;

export function reminderAlert(reminder: Reminder): ApnsAlert {
  const site = reminder.hidden ? '' : host(reminder.url);
  const title = reminderTitle(reminder);
  return {
    title: 'Reminder',
    body: clip(site && site !== title ? `${title} (${site})` : title, 200),
    threadId: 'reminders',
    custom: { bookmark: reminder.id },
    collapseId: `reminder-${reminder.id}`,
  };
}

export interface ReminderDeps {
  mailReady: () => boolean;
  /** Whether at least one device got it. */
  push: (userId: string, alert: ApnsAlert) => Promise<boolean>;
  email: (userId: string, mail: { subject: string; html: string; text: string }) => Promise<boolean>;
}

export type ReminderOutcome = ReminderChannel | 'device' | 'failed';

/** Sends one reminder through the first channel that takes it. `device`: an app rings for it by itself. */
export async function sendReminder(reminder: Reminder, deps: ReminderDeps): Promise<ReminderOutcome> {
  if (reminder.remindVia === 'device') return 'device';
  for (const channel of reminderChannels(reminder.remindVia, { mailReady: deps.mailReady() })) {
    const sent = channel === 'push'
      ? await deps.push(reminder.userId, reminderAlert(reminder)).catch(() => false)
      : await deps.email(reminder.userId, reminderEmail({
        title: reminderTitle(reminder),
        site: reminder.hidden ? '' : host(reminder.url),
        openUrl: reminderOpenUrl(reminder.id),
        appName: appName(),
      })).catch(() => false);
    if (sent) return channel;
  }
  return 'failed';
}

/** Whether to take the date off the bookmark now: it went out, or it has been failing for a day. */
export const reminderIsOver = (outcome: ReminderOutcome, remindAt: Date, now: Date): boolean =>
  outcome !== 'failed' || now.getTime() - remindAt.getTime() > GIVE_UP_AFTER_MS;

const realDeps: ReminderDeps = {
  mailReady: isMailEnabled,
  push: async (userId, alert) => ((await pushToUser(userId, alert)) ?? 0) > 0,
  email: async (userId, mail) => {
    const { email } = await accountEmail(userId);
    if (!email) return false;
    const result = await sendEmail({ userEmail: email, emailHtml: mail.html, subject: mail.subject, name: '', text: mail.text });
    return result?.success === true;
  },
};

/** Takes the reminder off, unless the person has moved it to another time meanwhile. */
async function clearReminder(id: string, remindAt: Date): Promise<void> {
  const row = await new Parse.Query('websites').equalTo('objectId', id).equalTo('remindAt', remindAt).select('remindAt').first({ useMasterKey: true });
  if (!row) return;
  row.unset('remindAt');
  row.unset('remindVia');
  await row.save(null, { useMasterKey: true });
}

export interface ReminderRun { due: number; email: number; push: number; device: number; failed: number }

/** Sends everything that is due, oldest first. */
export async function sendDueReminders(limit = 500, now = new Date(), deps: ReminderDeps = realDeps): Promise<ReminderRun> {
  const query = new Parse.Query('websites');
  query.lessThanOrEqualTo('remindAt', now);
  query.ascending('remindAt');
  query.select('user', 'siteTitle', 'url', 'isDeleted', 'hiddenFrom', 'remindAt', 'remindVia');
  query.limit(limit);
  const rows = await query.find({ useMasterKey: true });

  const run: ReminderRun = { due: rows.length, email: 0, push: 0, device: 0, failed: 0 };
  for (const row of rows) {
    const remindAt = row.get('remindAt') as Date;
    try {
      const userId = row.get('user')?.id;
      // In the trash, or nobody's: nothing to remind anyone of.
      if (!userId || row.get('isDeleted') === true) {
        await clearReminder(row.id!, remindAt);
        continue;
      }
      const outcome = await sendReminder({
        id: row.id!,
        userId,
        title: row.get('siteTitle') || '',
        url: row.get('url') || '',
        hidden: Boolean(row.get('hiddenFrom')),
        remindAt,
        remindVia: row.get('remindVia') || 'email',
      }, deps);
      run[outcome]++;
      if (reminderIsOver(outcome, remindAt, now)) await clearReminder(row.id!, remindAt);
    } catch (error: any) {
      run.failed++;
      console.error(`[reminders] ${row.id} failed:`, error?.message || error);
    }
  }
  return run;
}
