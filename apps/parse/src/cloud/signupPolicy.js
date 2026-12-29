'use strict';
/**
 * Who may create an account, for sign-ups made straight at Parse (its REST API is public). The same rule
 * as apps/api/server/utils/signupPolicy.ts, which the API's own sign-up routes check first; keep the two in step.
 *
 * SIGNUP_MODE and SIGNUP_ALLOWLIST come from the environment, or from the row the admin page saves
 * (`AppSettings`), read at each sign-up so a change applies at once.
 */
function signupAllowed(email, mode, allowlist) {
  const m = (mode || 'open').trim().toLowerCase();
  if (m === 'open') return true;
  if (m !== 'allowlist') return false;
  const address = String(email || '').trim().toLowerCase();
  if (!address.includes('@')) return false;
  const domain = address.slice(address.lastIndexOf('@'));
  return (allowlist || '')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => entry === address || (entry.startsWith('@') && entry === domain));
}

/** `{ SIGNUP_MODE, SIGNUP_ALLOWLIST }`: a variable set in the environment wins over the saved setting. */
async function signupSettings(env = process.env) {
  const keys = ['SIGNUP_MODE', 'SIGNUP_ALLOWLIST'];
  const values = Object.fromEntries(keys.map((key) => [key, (env[key] || '').trim()]));
  const wanted = keys.filter((key) => !values[key]);
  if (wanted.length) {
    const rows = await new Parse.Query('AppSettings').containedIn('key', wanted).find({ useMasterKey: true });
    for (const row of rows) values[row.get('key')] = String(row.get('value') || '');
  }
  return values;
}

/** Throws unless this new user may sign up. The first account of an installation always may. */
async function assertSignupAllowed(user) {
  const { SIGNUP_MODE: mode, SIGNUP_ALLOWLIST: allowlist } = await signupSettings();
  if (signupAllowed(user.get('email'), mode, allowlist)) return;
  if (!(await new Parse.Query(Parse.User).first({ useMasterKey: true }))) return;
  throw new Parse.Error(
    Parse.Error.OPERATION_FORBIDDEN,
    'New accounts are closed on this server. Ask the administrator for access.',
  );
}

module.exports = { signupAllowed, signupSettings, assertSignupAllowed };
