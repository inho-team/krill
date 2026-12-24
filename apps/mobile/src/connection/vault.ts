import type { Credentials } from './api'

/** 폰의 안전한 저장소(Keychain, Keystore). */
export type SecretStore = {
  get(): Promise<string | null>
  set(value: string): Promise<void>
  remove(): Promise<void>
}
/** 앱을 지우면 함께 사라지는 표시. */
export type InstallMark = { exists(): boolean; create(): void }

/** 등록 정보 하나를 보관한다. 토큰은 여기 말고 다른 곳에 쓰지 않는다. */
export class Vault {
  constructor(
    private readonly secrets: SecretStore,
    private readonly mark: InstallMark,
  ) {}

  async load(): Promise<Credentials | undefined> {
    if (!this.mark.exists()) {
      // iOS는 앱을 지워도 Keychain 값을 남길 수 있다. 새로 설치한 앱은 옛 등록을 쓰지 않는다.
      await this.secrets.remove()
      this.mark.create()
      return undefined
    }
    const text = await this.secrets.get()
    if (!text) return undefined
    try {
      const c = JSON.parse(text) as Partial<Credentials>
      if (typeof c.origin === 'string' && typeof c.token === 'string' && typeof c.deviceName === 'string')
        return { origin: c.origin, token: c.token, deviceName: c.deviceName }
    } catch {
      // 읽지 못하는 값은 아래에서 지운다.
    }
    await this.secrets.remove()
    return undefined
  }

  save(c: Credentials): Promise<void> {
    return this.secrets.set(JSON.stringify(c))
  }

  clear(): Promise<void> {
    return this.secrets.remove()
  }
}
