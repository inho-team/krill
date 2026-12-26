import { captureGallery } from './image-gallery.js'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { BigView, useNear, type VisualSource } from './Visual.js'

/** An attachment without a preview. Only the name is shown. */
export const FileChip = ({ name }: { name: string }) => (
  <span
    data-attached
    style={{
      padding: '2px 8px',
      borderRadius: 7,
      border: '1px solid var(--line3)',
      fontSize: 12.5,
      color: 'var(--text3)',
    }}
  >
    {name}
  </span>
)

/** An image attached to a message. Read once when it nears the viewport; if that fails, only the name is shown. */
export function SentImage(p: {
  local?: File | undefined
  source: VisualSource
  itemId: string
  index: number
  name: string
  mobile: boolean
}) {
  const { t } = useI18n()
  const { source, itemId, index } = p
  // undefined means not yet, null means it cannot be shown.
  const [src, setSrc] = useState<string | null>()
  const [big, setBig] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const near = useNear(box, source.scroller)
  const [seen, setSeen] = useState(false)
  if (near && !seen) setSeen(true)
  useEffect(() => {
    if (!seen) return
    if (p.local) {
      const reader = new FileReader()
      reader.onload = () => setSrc(typeof reader.result === 'string' ? reader.result : null)
      reader.onerror = () => setSrc(null)
      reader.readAsDataURL(p.local)
      return () => reader.abort()
    }
    if (!source.image) return
    const stop = new AbortController()
    source.image(itemId, index, stop.signal).then(
      (r) => !stop.signal.aborted && setSrc(r.ok ? `data:${r.mimeType};base64,${r.data}` : null),
      () => !stop.signal.aborted && setSrc(null),
    )
    return () => stop.abort()
  }, [seen, source, itemId, index, p.local])

  if (src === null) return <FileChip name={p.name} />
  return (
    <span ref={box} data-sent-image style={{ display: 'flex', maxWidth: '100%' }}>
      {src === undefined ? (
        <span
          role="img"
          aria-label={p.name}
          title={p.name}
          style={{ width: 120, height: 120, borderRadius: 8, background: 'var(--hover)' }}
        />
      ) : (
        <button
          data-gallery-name={p.name}
          data-distant={!near || undefined}
          aria-label={t('agent.openImage', { name: p.name })}
          title={p.name}
          onClick={(e) => {
            e.currentTarget.focus()
            if (source.viewImage) source.viewImage(captureGallery(source.scroller?.current, e.currentTarget))
            else setBig(true)
          }}
          style={{ display: 'flex', maxWidth: '100%', borderRadius: 8, overflow: 'hidden' }}
        >
          <img
            src={src}
            alt=""
            onError={() => setSrc(null)}
            style={{
              display: 'block',
              maxWidth: '100%',
              maxHeight: 200,
              minWidth: 28,
              minHeight: 28,
              objectFit: 'contain',
            }}
          />
        </button>
      )}
      {big && src && (
        <BigView title={p.name} mobile={p.mobile} onClose={() => setBig(false)}>
          <img src={src} alt={p.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </BigView>
      )}
    </span>
  )
}
