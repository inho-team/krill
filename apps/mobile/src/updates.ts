import * as Updates from 'expo-updates'
import { useEffect } from 'react'
import { AppState } from 'react-native'

/** 앱을 켤 때는 expo-updates가 스스로 확인한다. 켜 둔 채 돌아왔을 때는 이만큼 지났으면 다시 확인한다. */
const RECHECK_MS = 10 * 60_000

let checkedAt = Date.now()

/** 새 버전이 있으면 받아 둔다. 받은 것은 다음에 켤 때나 applyUpdate에서 적용된다. */
export async function fetchUpdate(): Promise<'none' | 'ready'> {
  checkedAt = Date.now()
  const found = await Updates.checkForUpdateAsync()
  if (!found.isAvailable && !found.isRollBackToEmbedded) return 'none'
  await Updates.fetchUpdateAsync()
  return 'ready'
}

export const applyUpdate = (): Promise<void> => Updates.reloadAsync()

export function useForegroundUpdate(): void {
  useEffect(() => {
    if (!Updates.isEnabled) return
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || Date.now() - checkedAt < RECHECK_MS) return
      // 인터넷이 없으면 다음에 돌아왔을 때 다시 본다. 사용자가 직접 확인할 때는 설정이 오류를 보여 준다.
      fetchUpdate().catch((e: unknown) => console.warn('업데이트 확인 실패', e))
    })
    return () => sub.remove()
  }, [])
}
