import { useEffect, useRef } from 'react'

// The motion follows orca's (MIT) address bar (source: packages/orca-client/NOTICE.md).
/** Nothing is shown for pages that open faster than this. */
const SHOW_MS = 200
const CREEP_MS = 30_000
/** Electron does not report how much has loaded. Moves slowly to 90% and fills up when it really finishes. */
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
/** With reduced motion, shows as a still, faint line. */
const STILL: Keyframe[] = [
  { transform: 'scaleX(1)', opacity: 0 },
  { transform: 'scaleX(1)', opacity: 0.5 },
]

/** A thin line that runs along the bottom of the address bar while a page loads. */
export function LoadProgress({ loading, failed }: { loading: boolean; failed: boolean }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = bar.current
    if (!el?.animate) return
    const now = el.getAnimations().find((a) => a.id === 'load')
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    if (loading) {
      // Keeps running when moving to another address while loading.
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
    // On failure, fades out where it stopped instead of filling up as if finished.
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
