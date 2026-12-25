import { useId, useLayoutEffect, useState, useRef } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown } from '../theme/icons.js'

export function QueuePreview({ text, mobile, files }: { text: string; mobile: boolean; files: string[] | undefined }) {
  const { t } = useI18n()
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || mobile || typeof ResizeObserver === 'undefined') return
    const measure = () => setClipped(el.scrollWidth > el.clientWidth || text.includes('\n'))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [text, mobile])
  const show = expanded && !mobile
  return (
    <div className="queue-preview">
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <span
          ref={ref}
          hidden={show}
          style={{
            display: show ? 'none' : mobile ? '-webkit-box' : 'block',
            WebkitBoxOrient: 'vertical',
            WebkitLineClamp: 2,
            whiteSpace: mobile ? 'normal' : 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {text}
        </span>
        {show && (
          <span id={id} style={{ whiteSpace: 'pre-wrap' }}>
            {text}
          </span>
        )}
        {files?.length ? <div className="queue-files">{files.join(', ')}</div> : null}
      </div>
      {!mobile && (clipped || show) && (
        <button
          type="button"
          aria-label={t(show ? 'queue.collapse' : 'queue.full')}
          aria-expanded={show}
          aria-controls={show ? id : undefined}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={14} style={{ transform: show ? 'rotate(180deg)' : '' }} />
        </button>
      )}
    </div>
  )
}
