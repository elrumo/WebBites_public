/**
 * Reminders: which way they go out, what they say, and when they are taken off the bookmark.
 * Nothing is sent. Run with: npm run test:reminders
 */
import assert from 'node:assert/strict';
import { reminderAlert, reminderChannels, reminderIsOver, sendReminder, type Reminder, type ReminderDeps } from './reminders';

process.env.SITE_URL = 'https://webbites.example';

const due = new Date('2026-12-25T09:00:00Z');
const reminder = (extra: Partial<Reminder> = {}): Reminder => ({
  id: 'w1', userId: 'u1', title: 'A <b>long</b> read', url: 'https://www.example.com/a', hidden: false, remindAt: due, remindVia: 'email', ...extra,
});

// The picked channel first, the other as the way out; no mail server, no email.
assert.deepEqual(reminderChannels('email', { mailReady: true }), ['email', 'push']);
assert.deepEqual(reminderChannels('notification', { mailReady: true }), ['push', 'email']);
assert.deepEqual(reminderChannels('email', { mailReady: false }), ['push']);

/** Records what was sent; `works` says which channels go through. */
const outbox = (works: { push?: boolean; email?: boolean; mailReady?: boolean }) => {
  const sent: any[] = [];
  const deps: ReminderDeps = {
    mailReady: () => works.mailReady ?? true,
    push: async (userId, alert) => { sent.push(['push', userId, alert]); return works.push ?? false; },
    email: async (userId, mail) => { sent.push(['email', userId, mail]); return works.email ?? false; },
  };
  return { deps, sent };
};

(async () => {
  let box = outbox({ push: true, email: true });
  assert.equal(await sendReminder(reminder(), box.deps), 'email');
  assert.equal(box.sent.length, 1, 'one reminder, one message');
  const mail = box.sent[0][2];
  assert.equal(mail.subject, 'Reminder: A <b>long</b> read');
  assert.ok(mail.html.includes('A &lt;b&gt;long&lt;/b&gt; read') && !mail.html.includes('<b>long'), 'the title is escaped');
  assert.ok(mail.html.includes('https://webbites.example/app?bookmarkId=w1') && mail.text.includes('example.com'));

  box = outbox({ push: true, email: true });
  assert.equal(await sendReminder(reminder({ remindVia: 'notification' }), box.deps), 'push');
  assert.equal(box.sent.length, 1);
  assert.deepEqual(box.sent[0][2].custom, { bookmark: 'w1' });

  // No app installed: the email is the way out. Nothing works: failed.
  box = outbox({ push: false, email: true });
  assert.equal(await sendReminder(reminder({ remindVia: 'notification' }), box.deps), 'email');
  box = outbox({ push: false, mailReady: false });
  assert.equal(await sendReminder(reminder(), box.deps), 'failed');
  assert.deepEqual(box.sent.map((m) => m[0]), ['push']);
  box = outbox({});
  box.deps.email = async () => { throw new Error('smtp down'); };
  assert.equal(await sendReminder(reminder(), box.deps), 'failed', 'a throwing channel is one that did not work');

  // An app rings for it by itself.
  box = outbox({ push: true, email: true });
  assert.equal(await sendReminder(reminder({ remindVia: 'device' }), box.deps), 'device');
  assert.equal(box.sent.length, 0);

  // A hidden bookmark says nothing about itself.
  const secret = reminder({ hidden: true, remindVia: 'notification' });
  assert.ok(!JSON.stringify(reminderAlert(secret)).match(/long|example\.com/));
  box = outbox({ email: true });
  await sendReminder(secret, box.deps);
  assert.ok(!JSON.stringify(box.sent).match(/long|example\.com/));

  // No title: the site, once.
  assert.equal(reminderAlert(reminder({ title: ' ' })).body, 'example.com');

  // Failed ones are tried again for a day.
  assert.equal(reminderIsOver('email', due, due), true);
  assert.equal(reminderIsOver('failed', due, new Date(due.getTime() + 60 * 60_000)), false);
  assert.equal(reminderIsOver('failed', due, new Date(due.getTime() + 25 * 60 * 60_000)), true);

  console.log('reminders tests passed');
  process.exit(0);
})().catch((error) => { console.error(error); process.exit(1); });
