/**
 * Who may create an account on this installation, from the "Sign-ups" settings group
 * (SIGNUP_MODE, SIGNUP_ALLOWLIST; registry.ts). Checked by every route that creates a user:
 * email sign-up (routes/v1/auth/signUpUser.post.ts) and Sign in with Apple (utils/apple-auth.ts).
 *
 *   open      anyone (the default, and what an unset value means)
 *   allowlist only addresses on SIGNUP_ALLOWLIST: whole addresses, or a domain as `@example.com`
 *   closed    nobody
 *
 * The first account of a fresh install is always allowed, so a closed instance can't lock out
 * its own owner before one exists.
 */
export type SignupMode = 'open' | 'allowlist' | 'closed';

/** Pure rule, for tests: may `email` sign up under this mode and list? */
export function signupAllowed(email: string, mode: string | undefined, allowlist: string | undefined): boolean {
    const m = (mode || 'open').trim().toLowerCase();
    if (m === 'open') return true;
    if (m !== 'allowlist') return false;
    const address = email.trim().toLowerCase();
    const domain = address.slice(address.lastIndexOf('@'));
    return (allowlist ?? '')
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .some((entry) => entry === address || (entry.startsWith('@') && entry === domain));
}

/** Throws 403 SIGNUPS_CLOSED unless `email` may create an account here. */
export async function assertSignupAllowed(email: string | undefined): Promise<void> {
    if (signupAllowed(email ?? '', process.env.SIGNUP_MODE, process.env.SIGNUP_ALLOWLIST)) return;
    // Loaded here so the rule above can be tested without the server's dependencies installed.
    const { default: Parse } = await import('parse/node.js');
    const { HTTPError } = await import('nitro/h3');
    // No account yet: this is the owner setting the instance up.
    if (!(await new Parse.Query(Parse.User).first({ useMasterKey: true }))) return;
    throw new HTTPError({
        statusCode: 403,
        statusMessage: process.env.SIGNUP_MODE === 'allowlist'
            ? 'This address is not allowed to create an account here. Ask the administrator to add it.'
            : 'New accounts are closed on this server. Ask the administrator for access.',
        data: { errorCode: 'SIGNUPS_CLOSED' },
    });
}
