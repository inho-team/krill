import type { PasskeyAssertion, PasskeyCreated, PasskeyOptions } from '@pitter/protocol'

const encode = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
const decode = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
/** Uses only passkeys stored on this device. Never shows the dialog that asks for another device to scan a QR code. */
const known = (ids: string[]) =>
  ids.map((id) => ({ type: 'public-key' as const, id: decode(id), transports: ['internal' as const] }))
const TIMEOUT_MS = 60_000

/** Whether this screen can use the device's own authentication (Face ID, fingerprint, Windows Hello). */
export async function canUsePasskey(): Promise<boolean> {
  // Passkeys bind only to named addresses. Old browsers that do not expose the public key are not used.
  if (/^[\d.]+$/.test(location.hostname) || typeof PublicKeyCredential === 'undefined') return false
  if (typeof AuthenticatorAttestationResponse === 'undefined') return false
  if (!('getPublicKey' in AuthenticatorAttestationResponse.prototype)) return false
  const pkc = PublicKeyCredential as typeof PublicKeyCredential & {
    getClientCapabilities?(): Promise<Record<string, boolean>>
  }
  // Safari in the iOS simulator can create passkeys, yet the old function says it cannot. Either answer is enough.
  const [old, caps] = await Promise.all([
    pkc.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false),
    pkc.getClientCapabilities?.().catch(() => undefined),
  ])
  return old || caps?.userVerifyingPlatformAuthenticator === true
}

/** The user closed the dialog or it timed out. Not reported as an error. */
export const isCancelled = (e: unknown) => e instanceof DOMException && e.name === 'NotAllowedError'

/** The same passkey already exists on this device. */
export const isRegistered = (e: unknown) => e instanceof DOMException && e.name === 'InvalidStateError'

// The two below are called directly from the button press. Safari may refuse if another request is awaited in between.
export async function createPasskey(o: PasskeyOptions, deviceName: string): Promise<PasskeyCreated> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { id: o.rpId, name: 'Pitter' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: deviceName, displayName: deviceName },
      challenge: decode(o.challenge),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' },
      attestation: 'none',
      excludeCredentials: known(o.ids),
      timeout: TIMEOUT_MS,
    },
  })) as PublicKeyCredential
  const r = cred.response as AuthenticatorAttestationResponse
  const key = r.getPublicKey()
  const alg = r.getPublicKeyAlgorithm()
  if (!key || (alg !== -7 && alg !== -257)) throw new Error(`Unsupported passkey type: ${alg}`)
  return {
    id: cred.id,
    clientData: encode(r.clientDataJSON),
    authData: encode(r.getAuthenticatorData()),
    publicKey: encode(key),
    alg,
  }
}

export async function getPasskey(o: PasskeyOptions): Promise<PasskeyAssertion> {
  const cred = (await navigator.credentials.get({
    publicKey: {
      rpId: o.rpId,
      challenge: decode(o.challenge),
      allowCredentials: known(o.ids),
      userVerification: 'required',
      timeout: TIMEOUT_MS,
    },
  })) as PublicKeyCredential
  const r = cred.response as AuthenticatorAssertionResponse
  return {
    id: cred.id,
    clientData: encode(r.clientDataJSON),
    authData: encode(r.authenticatorData),
    signature: encode(r.signature),
  }
}
