import type { WhoAmI } from '@pitter/protocol'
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

/** 손가락으로 쓰는 화면인지(태블릿·폰). */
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

/** 터미널 아래 단축키 줄을 둘지. 폰 화면에는 늘, 넓은 배치에는 등록한 기기가 터치 화면일 때만 둔다. */
export function shouldShowKeys(who: Pick<WhoAmI, 'kind'>, mobile: boolean, coarse: boolean): boolean {
  return mobile || (who.kind === 'device' && coarse)
}
