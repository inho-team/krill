import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { useCallback } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { CloseIcon } from '../theme/icons.js'

/** 새 파일을 더한다. 한도를 넘으면 넘는 파일만 빼고 이유를 준다. */
export function addFiles(have: File[], more: File[], t: Translate): { files: File[]; error?: string } {
  const files = [...have]
  let total = have.reduce((n, f) => n + f.size, 0)
  let error: string | undefined
  for (const f of more) {
    if (f.size > ATTACH_MAX_BYTES) error = t('attach.tooBig', { name: f.name })
    else if (files.length >= ATTACH_MAX_FILES) error = t('attach.tooMany', { count: ATTACH_MAX_FILES })
    else if (total + f.size > ATTACH_MAX_TOTAL_BYTES) error = t('attach.tooMuch')
    else {
      files.push(f)
      total += f.size
    }
  }
  return { files, ...(error ? { error } : {}) }
}

/** 끌어 놓거나 붙여 넣은 것에서 파일만 고른다. 폴더는 읽을 수 없어 뺀다. */
export function filesOf(data: DataTransfer): File[] {
  const items = Array.from(data.items ?? []).filter((i) => i.kind === 'file')
  if (!items.length) return Array.from(data.files ?? [])
  return items.flatMap((i) => (i.webkitGetAsEntry?.()?.isDirectory ? [] : (i.getAsFile() ?? [])))
}

const size = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`

export function Attachments({ files, busy, onRemove }: { files: File[]; busy: boolean; onRemove(i: number): void }) {
  const { t } = useI18n()
  if (!files.length) return null
  return (
    <ul
      aria-label={t('attach.list')}
      style={{ listStyle: 'none', margin: 0, padding: '0 6px 0 0', display: 'flex', flexWrap: 'wrap', gap: 6 }}
    >
      {files.map((f, i) => (
        <li
          key={`${i}-${f.name}`}
          title={f.name}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            maxWidth: 240,
            height: 40,
            padding: '0 4px 0 6px',
            boxSizing: 'border-box',
            borderRadius: 9,
            border: '1px solid var(--line2)',
            background: 'var(--panel)',
          }}
        >
          <Thumb file={f} />
          <span style={{ minWidth: 0, fontSize: 12.5, lineHeight: 1.3 }}>
            <span
              style={{
                display: 'block',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: 'var(--text)',
              }}
            >
              {f.name}
            </span>
            <span style={{ color: 'var(--muted)', fontSize: 11.5 }}>{size(f.size)}</span>
          </span>
          <button
            aria-label={t('attach.remove', { name: f.name })}
            disabled={busy}
            onClick={() => onRemove(i)}
            style={{ width: 26, height: 26, flex: 'none', display: 'grid', placeItems: 'center', borderRadius: 7 }}
          >
            <CloseIcon size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}

function Thumb({ file }: { file: File }) {
  const show = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return
      const url = URL.createObjectURL(file)
      img.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file],
  )
  const box = { width: 28, height: 28, flex: 'none', borderRadius: 6 } as const
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type))
    return <img ref={show} alt="" style={{ ...box, objectFit: 'cover' }} />
  const ext = /\.([^.]{1,4})$/.exec(file.name)?.[1]?.toUpperCase() ?? ''
  return (
    <span
      aria-hidden="true"
      style={{
        ...box,
        display: 'grid',
        placeItems: 'center',
        background: 'var(--hover)',
        color: 'var(--muted)',
        fontSize: 9.5,
        fontWeight: 600,
      }}
    >
      {ext}
    </span>
  )
}
