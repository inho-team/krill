import { ATTACH_MAX_BYTES, ATTACH_MAX_FILES, ATTACH_MAX_TOTAL_BYTES } from '@pitter/protocol'
import { useCallback, useRef, useState } from 'react'
import { useI18n, type Translate } from '../i18n/index.js'
import { BigView } from './Visual.js'
import './attachments.css'
import { CloseIcon, FileIcon } from '../theme/icons.js'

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

export function Attachments({
  files,
  busy,
  onRemove,
  mobile = false,
}: {
  files: File[]
  busy: boolean
  onRemove(i: number): void
  mobile?: boolean
}) {
  const { t } = useI18n()
  if (!files.length) return null
  return (
    <ul className="draft-files" aria-label={t('attach.list')} data-mobile={mobile || undefined}>
      {files.map((file, i) => (
        <li key={i + '-' + file.name} title={file.name}>
          <Preview file={file} mobile={mobile} />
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

function Preview({ file, mobile }: { file: File; mobile: boolean }) {
  const { t } = useI18n()
  const trigger = useRef<HTMLButtonElement>(null)
  const [broken, setBroken] = useState<File>()
  const [open, setOpen] = useState<{ file: File; url: string }>()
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
    <>
      <button
        type="button"
        ref={trigger}
        aria-label={t('agent.openImage', { name: file.name })}
        className="draft-thumbnail"
        onClick={(e) => {
          const url = e.currentTarget.querySelector('img')?.src
          if (url) setOpen({ file, url })
        }}
      >
        <img
          ref={show}
          alt=""
          onError={() => {
            setBroken(file)
            setOpen(undefined)
          }}
        />
        <span className="sr-only">{file.name}</span>
      </button>
      {open?.file === file && (
        <BigView
          title={file.name}
          mobile={mobile}
          onClose={() => {
            setOpen(undefined)
            trigger.current?.focus()
          }}
        >
          <img alt={file.name} src={open.url} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </BigView>
      )}
    </>
  )
}
