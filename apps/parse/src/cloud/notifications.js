'use strict';
/**
 * Emails sent from Parse triggers: the waitlist invite and the feedback notifications.
 * They go through ./mailer (SMTP or Mailgun, or nothing when email is not configured),
 * so a self-hosted install without email just logs and carries on.
 */
const mailer = require('../mailer');

/**
 * Escape a value before it goes into HTML. The values involved (a waitlist name, a feedback
 * title or status, a username) are written by people who need no account, and the mail goes
 * out under this site's own address.
 */
function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** One card layout for all three emails. Every argument is escaped here, `paragraphs` included. */
function layout({ title, name, paragraphs, buttonLabel, buttonUrl }) {
  const app = escapeHtml(mailer.appName());
  const text = paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#222222;font-family:Arial,sans-serif;text-align:center">
<div style="max-width:620px;margin:28px auto;background:#333333;color:#ffffff;padding:28px;border-radius:12px;text-align:left;font-size:15px;line-height:1.5">
<p style="margin:0 0 20px;font-weight:800;font-size:18px">${app}</p>
<p style="margin:0 0 14px">Hello, ${escapeHtml(name)}</p>
${text}
<p style="margin:22px 0"><a href="${escapeHtml(buttonUrl)}" style="background:#ffffff;color:#222222;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px;display:inline-block">${escapeHtml(buttonLabel)}</a></p>
</div></body></html>`;
}

function feedbackUrl(feedbackId) {
  return `${mailer.siteUrl()}/feedback?feedbackId=${encodeURIComponent(feedbackId)}`;
}

async function send(message, what) {
  const result = await mailer.sendMail(message);
  if (!result.success) console.log(`[notifications] ${what} not sent: ${result.reason}`);
  return result.success;
}

// A waitlist row flipped to `canCreateAccount` gets one invite, unless that address already has an account.
Parse.Cloud.afterSave('waitlist', async (request) => {
  try {
    const row = await new Parse.Query('waitlist').get(request.object.id, { useMasterKey: true });
    if (row.get('canCreateAccount') !== true || row.get('accountCreated') === true) return;

    const email = row.get('email');
    const existingUser = await new Parse.Query(Parse.User).equalTo('email', email).first({ useMasterKey: true });
    if (existingUser) return;

    const app = mailer.appName();
    const url = mailer.siteUrl();
    await send({
      to: email,
      subject: `You've been invited to join ${app}!`,
      text: `You've been invited to join ${app}! Create your account at ${url}`,
      html: layout({
        title: `Welcome to ${app}`,
        name: row.get('name'),
        paragraphs: [
          `You signed up to the waiting list for <b>${escapeHtml(app)}</b>, and your spot is ready.`,
          'Create your account with this email address to get started.',
        ],
        buttonLabel: `Open ${app}`,
        buttonUrl: url,
      }),
    }, 'waitlist invite');
  } catch (error) {
    console.log('error sending waitlist invite: ', error);
  }
});

/** Called when an account is created: the waitlist row for that address is done. */
async function markWaitlistAccountCreated(user) {
  try {
    const email = user.get('email');
    if (!email) return;
    const row = await new Parse.Query('waitlist').equalTo('email', email).first({ useMasterKey: true });
    if (row) {
      row.set('accountCreated', true);
      await row.save(null, { useMasterKey: true });
    }
  } catch (error) {
    console.log('error marking waitlist account created: ', error);
  }
}

// Feedback: stamp `dateDone`, tell subscribers, tell the author about a status change, and tell
// the people on the thread about a new comment.
Parse.Cloud.afterSave('feedback', async (request) => {
  try {
    const feedback = request.object;
    const original = request.original;
    if (!original) return; // a new row, nothing changed yet

    const app = mailer.appName();

    if (feedback.get('status') !== original.get('status')) {
      const status = feedback.get('status');

      if (status === 'done') {
        feedback.set('dateDone', new Date());
        await feedback.save(null, { useMasterKey: true });

        try {
          await new Parse.Query('emailSubscriptions').equalTo('subscribedTo', 'changes').each(async (subscriber) => {
            await send({
              to: subscriber.get('email'),
              subject: `${app} - Feedback`,
              text: 'Your feedback has received an update. Thank you!',
            }, 'feedback subscription update');
          }, { useMasterKey: true });
        } catch (error) {
          console.error('Error sending subscription emails: ', error);
        }
      }

      const author = feedback.get('createdBy');
      if (author && status !== 'backlog' && status !== 'closed') {
        try {
          const user = await new Parse.Query(Parse.User).get(author.id, { useMasterKey: true });
          await send({
            to: user.get('email'),
            subject: `${app} - Feedback Status Updated`,
            text: 'Your feedback has been updated.',
            html: layout({
              title: 'Your feedback has been updated.',
              name: user.get('username'),
              paragraphs: [`Your feedback <b>${escapeHtml(feedback.get('title'))}</b> status has been updated to ${escapeHtml(status)}.`],
              buttonLabel: 'View feedback',
              buttonUrl: feedbackUrl(feedback.id),
            }),
          }, 'feedback status update');
        } catch (error) {
          console.error('Error sending status update email: ', error);
        }
      }
    }

    // Comments: whoever is on the thread hears about a new one, except its author.
    const oldComments = original.get('comments') || [];
    const comments = feedback.get('comments') || [];
    if (comments.length > oldComments.length) {
      try {
        const authorId = comments[comments.length - 1]?.user?.userId;
        const userIds = [...new Set(comments.map((c) => c?.user?.userId).filter((id) => id && id !== authorId))];
        if (userIds.length) {
          await new Parse.Query(Parse.User).containedIn('objectId', userIds).each(async (user) => {
            await send({
              to: user.get('email'),
              subject: `${app} - New Feedback Comment`,
              text: 'A new comment was added to your feedback.',
              html: layout({
                title: 'New comment on your feedback',
                name: user.get('username'),
                paragraphs: [`<b>${escapeHtml(feedback.get('title'))}</b> has received a new comment.`],
                buttonLabel: 'View feedback',
                buttonUrl: feedbackUrl(feedback.id),
              }),
            }, 'feedback comment');
          }, { useMasterKey: true });
        }
      } catch (error) {
        console.error('Error processing comment notifications: ', error);
      }
    }
  } catch (error) {
    console.error('Critical error in feedback afterSave: ', error);
  }
});

module.exports = { markWaitlistAccountCreated, escapeHtml };
