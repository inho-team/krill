import { captureGallery, type Gallery } from './image-gallery.js'
import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { useCallback, useState } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import './attachments.css'
import { CloseIcon, FileIcon } from '../theme/icons.js'

/** Adds new files. Past the limit, only the excess files are dropped and the reason is returned. */
export function addFiles(
  have: File[],
  more: File[],
  t: Translate,
  maxBytes = ATTACH_MAX_BYTES,
): { files: File[]; error?: string } {
  const files = [...have]
  let total = have.reduce((n, f) => n + f.size, 0)
  let error: string | undefined
  for (const f of more) {
    if (f.size > maxBytes) error = t('attach.tooBig', { name: f.name, size: maxBytes / 1024 / 1024 })
    else if (files.length >= ATTACH_MAX_FILES) error = t('attach.tooMany', { count: ATTACH_MAX_FILES })
    else if (total + f.size > ATTACH_MAX_TOTAL_BYTES) error = t('attach.tooMuch')
    else {
      files.push(f)
      total += f.size
    }
  }
  return { files, ...(error ? { error } : {}) }
}

/** Picks only the files out of what was dropped or pasted. Folders cannot be read, so they are left out. */
export function filesOf(data: DataTransfer): File[] {
  const items = Array.from(data.items ?? []).filter((i) => i.kind === 'file')
  if (!items.length) return Array.from(data.files ?? [])
  return items.flatMap((i) => (i.webkitGetAsEntry?.()?.isDirectory ? [] : (i.getAsFile() ?? [])))
}

export function Attachments({
  files,
  numbers,
  busy,
  onRemove,
  mobile = false,
  onView,
}: {
  files: File[]
  numbers?: number[] | undefined
  busy: boolean
  onRemove(i: number): void
  mobile?: boolean
  onView(gallery: Gallery): void
}) {
  const { t } = useI18n()
  if (!files.length) return null
  return (
    <ul className="draft-files" aria-label={t('attach.list')} data-mobile={mobile || undefined}>
      {files.map((file, i) => (
        <li key={i + '-' + file.name} title={file.name}>
          <Preview file={file} onView={onView} number={numbers?.[i]} />
          {!!numbers?.[i] && (
            <span className="draft-number" aria-hidden>
              #{numbers[i]}
            </span>
          )}
          <button
            type="button"
            className="draft-remove"
            disabled={busy}
            aria-label={t('attach.remove', { name: file.name })}
            onClick={() => onRemove(i)}
          >
            <CloseIcon size={12} />
          </button>
        </li>
      ))}
    </ul>
  )
}

function Preview({ file, onView, number }: { number: number | undefined; file: File; onView(gallery: Gallery): void }) {
  const { t } = useI18n()
  const [broken, setBroken] = useState<File>()
  const show = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return
      const url = URL.createObjectURL(file)
      img.src = url
      return () => URL.revokeObjectURL(url)
    },
    [file],
  )
  if (broken === file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type))
    return (
      <span className="draft-file">
        <FileIcon size={16} />
        <span>{file.name}</span>
      </span>
    )
  return (
    <button
      type="button"
      aria-label={(number ? t('attach.number', { n: number }) + ': ' : '') + t('agent.openImage', { name: file.name })}
      className="draft-thumbnail"
      data-gallery-name={file.name}
      onClick={(e) => {
        e.currentTarget.focus()
        onView(captureGallery(e.currentTarget.closest('.draft-files'), e.currentTarget))
      }}
    >
      <img
        ref={show}
        alt=""
        onError={() => {
          setBroken(file)
        }}
      />
      <span className="sr-only">{file.name}</span>
    </button>
  )
}
