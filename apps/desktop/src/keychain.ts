// 설치한 앱이 비밀을 잠그는 키체인. 이름은 old-key.ts가 정한다.
import { safeStorage } from 'electron'
import type { Cipher } from './login-store.js'
import { moveKeys, type Reseal } from './move-keys.js'
import { macOldKeys, oldNames, withOldKeys } from './old-key.js'

export function createKeychain(o: { mac: boolean; isolated: boolean }) {
  const stored: Cipher = {
    seal: (text) => safeStorage.encryptStringAsync(text),
    open: async (data) => (await safeStorage.decryptStringAsync(data)).result,
  }
  if (!o.mac) return { cipher: stored }
  // 격리한 빌드는 설치본의 이전 키도 열지 않는다.
  const old = macOldKeys(oldNames(process.execPath, o.isolated), process.execPath)
  return {
    cipher: withOldKeys(stored, old),
    /** 이전 판이 열 수 있는 키를 없앤다. 확인 창이 뜨면 답할 때까지 끝나지 않는다. */
    move: async (dir: string, cipher: Cipher, secrets: (reseal: Reseal) => Promise<void>) => {
      try {
        const done = await moveKeys({ dir, cipher, old, secrets })
        if (done !== 'none') console.log(`[pitter] 키체인 항목 옮기기: ${done}`)
      } catch {
        console.error('[pitter] 키체인 항목을 옮기지 못했다. 다음에 켤 때 다시 한다')
      }
    },
  }
}
