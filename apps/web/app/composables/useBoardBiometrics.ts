/**
 * Face ID, Touch ID or Windows Hello for a locked board, through the browser's
 * platform authenticator (WebAuthn with `userVerification: 'required'`).
 *
 * This is a check on the device, not something the server can verify: the
 * first time, the browser makes a passkey that never leaves this device (only
 * its id is kept here), and later the browser asks the person to prove who
 * they are before it signs anything. Nobody reads the signature; what matters
 * is that the browser refused to produce one without Face ID, a fingerprint or
 * the device passcode. Browsers or devices without a platform authenticator
 * can't do it, and the unlock dialog falls back to the account password.
 */

const STORAGE_KEY = 'wb.boardBiometric'

const toBase64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

export type BiometricResult = 'ok' | 'cancelled' | 'unavailable'

export const useBoardBiometrics = () => {
  const available = async (): Promise<boolean> => {
    if (!import.meta.client || !window.PublicKeyCredential || !navigator.credentials) return false
    try {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    } catch {
      return false
    }
  }

  const storedId = (userId: string): string | null => {
    try { return localStorage.getItem(`${STORAGE_KEY}.${userId}`) } catch { return null }
  }
  const keepId = (userId: string, id: string | null) => {
    try {
      if (id) localStorage.setItem(`${STORAGE_KEY}.${userId}`, id)
      else localStorage.removeItem(`${STORAGE_KEY}.${userId}`)
    } catch { /* storage blocked: the next check just makes a new passkey */ }
  }

  /** Forget this device's passkey, e.g. after it stopped working. The next check makes a new one. */
  const reset = (userId: string) => keepId(userId, null)

  const verify = async (userId: string, userName: string): Promise<BiometricResult> => {
    if (!(await available())) return 'unavailable'
    const challenge = crypto.getRandomValues(new Uint8Array(32))
    try {
      const id = storedId(userId)
      if (id) {
        await navigator.credentials.get({
          publicKey: {
            challenge,
            allowCredentials: [{ type: 'public-key', id: fromBase64(id), transports: ['internal'] }],
            userVerification: 'required',
            timeout: 60_000
          }
        })
        return 'ok'
      }
      const credential = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'WebBites' },
          user: { id: new TextEncoder().encode(userId), name: userName || userId, displayName: userName || userId },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
          timeout: 60_000
        }
      }) as PublicKeyCredential | null
      if (!credential) return 'cancelled'
      keepId(userId, toBase64(credential.rawId))
      return 'ok'
    } catch {
      // Dismissed, timed out, or the passkey this device remembered is gone.
      // The dialog offers the account password for the last case.
      return 'cancelled'
    }
  }

  return { available, verify, reset }
}
