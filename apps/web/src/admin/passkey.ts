import type { PasskeyAssertion, PasskeyCreated, PasskeyOptions } from '@pitter/protocol'

const encode = (b: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
const decode = (s: string) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
/** 이 기기에 든 패스키만 쓴다. 다른 기기의 QR을 찍게 하는 창은 띄우지 않는다. */
const known = (ids: string[]) =>
  ids.map((id) => ({ type: 'public-key' as const, id: decode(id), transports: ['internal' as const] }))
const TIMEOUT_MS = 60_000

/** 이 화면에서 기기 자체 인증(Face ID·지문·Windows Hello)을 쓸 수 있는지. */
export async function canUsePasskey(): Promise<boolean> {
  // 패스키는 이름 있는 주소에만 묶인다. 공개키를 꺼내 주지 않는 옛 브라우저는 쓰지 않는다.
  if (/^[\d.]+$/.test(location.hostname) || typeof PublicKeyCredential === 'undefined') return false
  if (typeof AuthenticatorAttestationResponse === 'undefined') return false
  if (!('getPublicKey' in AuthenticatorAttestationResponse.prototype)) return false
  const pkc = PublicKeyCredential as typeof PublicKeyCredential & {
    getClientCapabilities?(): Promise<Record<string, boolean>>
  }
  // iOS 시뮬레이터의 Safari는 패스키를 만들 수 있는데도 옛 함수가 아니라고 답한다. 둘 중 하나면 쓴다.
  const [old, caps] = await Promise.all([
    pkc.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false),
    pkc.getClientCapabilities?.().catch(() => undefined),
  ])
  return old || caps?.userVerifyingPlatformAuthenticator === true
}

/** 사용자가 창을 닫았거나 시간이 지났다. 오류로 알리지 않는다. */
export const isCancelled = (e: unknown) => e instanceof DOMException && e.name === 'NotAllowedError'

/** 같은 패스키가 이미 이 기기에 있다. */
export const isRegistered = (e: unknown) => e instanceof DOMException && e.name === 'InvalidStateError'

// 아래 둘은 단추를 누른 자리에서 바로 부른다. Safari는 그사이 다른 요청을 기다리면 받지 않을 수 있다.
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
  if (!key || (alg !== -7 && alg !== -257)) throw new Error(`지원하지 않는 패스키 종류: ${alg}`)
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
