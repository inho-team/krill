import { useEffect, useRef } from 'react'

// 움직임은 orca(MIT)의 주소 줄을 따른다(출처: packages/orca-client/NOTICE.md).
/** 이보다 빨리 열리는 페이지에는 아무것도 보이지 않는다. */
const SHOW_MS = 200
const CREEP_MS = 30_000
/** Electron은 얼마나 읽었는지 알려 주지 않는다. 90%까지 천천히 가다가 실제로 끝나면 채운다. */
const CREEP: Keyframe[] = (
  [
    [0, 0],
    [300, 0.15],
    [2000, 0.45],
    [6000, 0.7],
    [15_000, 0.85],
    [CREEP_MS, 0.9],
  ] as const
).map(([at, x]) => ({
  offset: at / CREEP_MS,
  transform: `scaleX(${x})`,
  opacity: at === 0 ? 0 : 1,
  easing: 'ease-out',
}))
/** 움직임을 줄인 설정에서는 가만히 있는 흐린 줄로 보인다. */
const STILL: Keyframe[] = [
  { transform: 'scaleX(1)', opacity: 0 },
  { transform: 'scaleX(1)', opacity: 0.5 },
]

/** 페이지를 읽는 동안 주소 줄 아래쪽에 흐르는 가는 줄. */
export function LoadProgress({ loading, failed }: { loading: boolean; failed: boolean }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = bar.current
    if (!el?.animate) return
    const now = el.getAnimations().find((a) => a.id === 'load')
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (loading) {
      // 읽던 중에 다른 주소로 옮겨도 이어서 흐른다.
      if (now) return
      el.getAnimations().forEach((a) => a.cancel())
      el.animate(still ? STILL : CREEP, {
        id: 'load',
        duration: still ? 150 : CREEP_MS,
        delay: SHOW_MS,
        fill: 'forwards',
      })
      return
    }
    if (!now) return
    const { transform, opacity } = getComputedStyle(el)
    now.cancel()
    if (Number(opacity) === 0) return
    // 실패하면 다 연 것처럼 채우지 않고 멈춘 자리에서 사라진다.
    const end = failed || still ? transform : 'scaleX(1)'
    el.animate(
      [
        { transform, opacity },
        { transform: end, opacity, offset: 0.4 },
        { transform: end, opacity: 0 },
      ],
      { duration: 450, easing: 'ease-out' },
    )
  }, [loading, failed])
  return (
    <div aria-hidden className="browser-progress">
      <div ref={bar} data-loading={loading} />
    </div>
  )
}
