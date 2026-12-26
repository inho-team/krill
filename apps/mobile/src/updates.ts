import * as Updates from 'expo-updates'
import { useEffect } from 'react'
import { AppState } from 'react-native'

/** expo-updates checks by itself when the app starts. When returning to an app left open, check again if this much time has passed. */
const RECHECK_MS = 10 * 60_000

let checkedAt = Date.now()

/** Downloads a new version if there is one. It is applied at the next start or by applyUpdate. */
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
      // Without internet, check again on the next return. When the user checks directly, settings shows the error.
      fetchUpdate().catch((e: unknown) => console.warn('Update check failed', e))
    })
    return () => sub.remove()
  }, [])
}
