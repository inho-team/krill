import type { WhoAmI } from '@pitter/protocol'
import { useSyncExternalStore } from 'react'

/** The reference width for phone screens (390 in the mockup, up to 640 to be generous). */
export const MOBILE_QUERY = '(max-width: 640px)'

/** Uses the mobile screen in a narrow window. */
export function useMobileLayout(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(MOBILE_QUERY)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => window.matchMedia(MOBILE_QUERY).matches,
  )
}

/**
 * Whether to fit the terminal to the phone's size. Only for a registered device on the mobile screen.
 * A narrowed window on the local Mac uses only the mobile screen and keeps the size.
 */
export function shouldPhoneFit(who: Pick<WhoAmI, 'kind'> | undefined, mobile: boolean): boolean {
  return who?.kind === 'device' && mobile
}

/** Whether the screen is used with fingers (tablet, phone). */
export function useCoarsePointer(): boolean {
  const query = '(pointer: coarse)'
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
  )
}

/** Whether to show the shortcut row under the terminal. Always on phone screens; in the wide layout, only for a registered device with a touch screen. */
export function shouldShowKeys(who: Pick<WhoAmI, 'kind'>, mobile: boolean, coarse: boolean): boolean {
  return mobile || (who.kind === 'device' && coarse)
}
