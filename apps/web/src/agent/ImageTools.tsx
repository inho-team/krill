import { ChevronLeft, ChevronRight } from 'lucide-react'
import { CopyIcon } from '../theme/icons.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  count: number
  index: number
  blocked: boolean
  step: (delta: number) => void
  zoom: number
  fit: number
  toggleZoom: () => void
}
export function ImageNavigation({ count, index, blocked, step, zoom, fit, toggleZoom }: Props) {
  const { t } = useI18n()
  return (
    <>
      {count > 1 && (
        <>
          <button
            type="button"
            aria-disabled={blocked || index === 0}
            aria-label={t('notes.previous')}
            title={t(blocked ? 'notes.blocked' : 'notes.previous')}
            onClick={() => step(-1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span className="media-count" role="status" aria-atomic="true">
            {index + 1} / {count}
          </span>
          <button
            type="button"
            aria-disabled={blocked || index === count - 1}
            aria-label={t('notes.next')}
            title={t(blocked ? 'notes.blocked' : 'notes.next')}
            onClick={() => step(1)}
          >
            <ChevronRight size={16} />
          </button>
        </>
      )}
      <button type="button" className="media-zoom" onClick={toggleZoom} aria-label={t('notes.zoom')}>
        {zoom === 1 ? t('notes.fit') : Math.round(fit * zoom * 100) + '%'}
      </button>
    </>
  )
}
export function ImageExport({
  name,
  src,
  disabled,
  annotated,
  copy,
}: {
  name: string
  src: string
  disabled: boolean
  annotated: boolean
  copy: () => void
}) {
  const { t } = useI18n()
  return (
    <>
      <button
        type="button"
        aria-label={t(annotated ? 'notes.copy' : 'notes.copyImage')}
        disabled={disabled}
        onClick={() => void copy()}
      >
        <CopyIcon size={14} />
      </button>
      <a href={src} download={name} aria-label={t('notes.download')}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M3 15v5h18v-5M12 3v12m-5-5 5 5 5-5" />
        </svg>
      </a>
    </>
  )
}
