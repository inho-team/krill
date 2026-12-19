import type { WhoAmI } from '@krill/protocol'
import { useSyncExternalStore } from 'react'

/** 폰 화면 기준 너비(목업 390, 여유 있게 640까지). */
export const MOBILE_QUERY = '(max-width: 640px)'

/** 좁은 창이면 모바일 화면을 쓴다. */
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
 * 터미널을 폰 크기로 맞출지. 등록한 기기가 모바일 화면일 때만 맞춘다.
 * 맥북 창을 좁게 줄인 것은 모바일 화면만 쓰고 크기는 그대로 둔다.
 */
export function shouldPhoneFit(who: Pick<WhoAmI, 'kind'> | undefined, mobile: boolean): boolean {
  return who?.kind === 'device' && mobile
}
