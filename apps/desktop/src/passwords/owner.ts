// 비밀번호를 보이거나 복사하기 전에 본인인지 확인한다. orca의 browser-password-reauth.ts에서 옮겼다.
// Electron의 지문 확인은 키를 풀지 않는다. 화면을 가리는 것이지 암호화가 아니다.
import type { PasswordCheck } from '@pitter/protocol'
import { systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/** 크롬과 Firefox처럼 한 번 확인하면 5분 동안 다시 묻지 않는다. */
const KEEP_MS = 5 * 60_000
export type Owner = {
  check(): Promise<PasswordCheck>
  /** always: 방금 확인했어도 다시 묻는다. */
  confirm(reason: string, always?: boolean): Promise<boolean>
}

export function touchId(): Owner {
  let last = 0
  let enrolled: Promise<boolean> | undefined
  // 덮개를 닫았거나 여러 번 틀려 잠긴 맥을, 지문이 없는 맥으로 보고 통과시키지 않게 한다.
  const hasFinger = () =>
    (enrolled ??= promisify(execFile)('/usr/bin/bioutil', ['-c'], { timeout: 5000 }).then(
      (r) => Number(/(\d+) biometric template/.exec(r.stdout)?.[1]) > 0,
      () => false,
    ))
  const check = async (): Promise<PasswordCheck> => {
    if (process.platform !== 'darwin') return 'none'
    if (systemPreferences.canPromptTouchID()) return 'touch-id'
    return (await hasFinger()) ? 'touch-id-unavailable' : 'none'
  }
  return {
    check,
    confirm: async (reason, always = false) => {
      if (!always && Date.now() - last < KEEP_MS) return true
      const by = await check()
      if (by !== 'touch-id') return by === 'none'
      try {
        await systemPreferences.promptTouchID(reason)
      } catch {
        return false
      }
      last = Date.now()
      return true
    },
  }
}
