'use strict';
// A new password signs every device out: Parse ends the account's sessions. The website and the command
// line also hold a key of ours, made at sign-in, which Parse knows nothing about. The API ends those.
// Keys a person made for their own scripts, and the assistants they connected, are left alone: those are
// listed in Settings, where they can be removed one by one.

const TIMEOUT_MS = 10_000;

// The same address the other triggers call (newMain.js).
const backendUrl = () => (process.env.BACKEND_URL || process.env.VITE_BACKEND_URL || '').replace(/\/*$/, '/');

/** In beforeSave(_User): remember that an existing account gets a new password. */
function notePasswordChange(request) {
    if (!request.original || !request.object.dirty('password')) return;
    request.context.passwordChanged = true;
}

/** In afterSave(_User): end the keys, now that the new password is stored. Never fails the save. */
async function endSignInKeys(request, fetcher = fetch) {
    if (!request.context?.passwordChanged) return false;
    try {
        const response = await fetcher(`${backendUrl()}v1/triggers/users/passwordChanged`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `${process.env.CUSTOM_API_KEY}` },
            body: JSON.stringify({ userId: request.object.id }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`the API answered ${response.status}`);
        return true;
    } catch (error) {
        console.error('[password change] sign-in keys not ended for', request.object.id, error?.message || error);
        return false;
    }
}

module.exports = { notePasswordChange, endSignInKeys };
