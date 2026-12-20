import { useEffect, useState } from 'react'

/**
 * 화면 자판이 가린 높이(px). iOS의 자판은 화면을 줄이지 않고 덮으므로 앱 뿌리가 이만큼 줄인다.
 * 뿌리(App, MobileApp)에서만 쓴다. 안쪽 칸이 또 빼면 두 번 줄어든다.
 */
export function useKeyboardInset(): number {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    const v = window.visualViewport
    if (!v) return
    // 두 손가락으로 확대하면 height가 배율만큼 줄어든다. 자판과 헷갈리지 않게 되돌려 잰다.
    const measure = () =>
      setInset(Math.max(0, Math.round(window.innerHeight - v.height * v.scale - (v.scale > 1 ? 0 : v.offsetTop))))
    measure()
    v.addEventListener('resize', measure)
    v.addEventListener('scroll', measure)
    return () => {
      v.removeEventListener('resize', measure)
      v.removeEventListener('scroll', measure)
    }
  }, [])
  return inset
}

/** 자판을 뺀 앱 높이. */
export const appHeight = (inset: number): string => (inset ? `calc(100dvh - ${inset}px)` : '100dvh')
