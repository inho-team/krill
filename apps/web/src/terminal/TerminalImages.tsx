import { Copy, Image as ImageIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ImageViewer } from '../agent/ImageViewer.js'
import type { PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

/** 이 터미널에 붙인 그림. 주소는 이 창에 있는 원본을 가리킨다. */
export type SentImage = { path: string; name: string; src: string; pasted: boolean; at: number; bytes: number }
const MAX = 4

/** 최근에 붙인 그림을 넷까지 기억한다. 빠지거나 칸이 닫히면 원본을 놓는다. */
export function useSentImages() {
  const [images, setImages] = useState<SentImage[]>([])
  const held = useRef(new Set<string>())
  const add = useCallback((file: File, path: string, pasted: boolean) => {
    const src = URL.createObjectURL(file)
    held.current.add(src)
    const image: SentImage = { path, name: file.name, src, pasted, at: Date.now(), bytes: file.size }
    setImages((prev) => [image, ...prev.filter((i) => i.path !== path)].slice(0, MAX))
  }, [])
  useEffect(() => {
    for (const src of held.current)
      if (images.length && !images.some((i) => i.src === src)) {
        held.current.delete(src)
        URL.revokeObjectURL(src)
      }
  }, [images])
  useEffect(() => {
    const all = held.current
    return () => {
      for (const src of all) URL.revokeObjectURL(src)
      all.clear()
    }
  }, [])
  return [images, add] as const
}

const size = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`

/** 칸 머리 오른쪽의 최근 그림. 올리면 작은 그림과 경로가 보이고, 누르면 크게 본다. */
export function TerminalImages({
  store,
  images,
  onSave,
}: {
  store: PitterStore
  images: SentImage[]
  /** 표시를 그린 그림을 다시 터미널에 붙인다. */
  onSave(file: File, notes: string): void
}) {
  const { t, lang } = useI18n()
  const [open, setOpen] = useState<number>()
  if (!images.length) return null
  const nameOf = (i: SentImage) => (i.pasted ? t('term.pastedImage') : i.name)
  return (
    <div className="pane-images">
      {images.map((image, i) => (
        <span key={image.src} className="pane-image">
          <button type="button" aria-label={t('term.viewImage', { name: nameOf(image) })} onClick={() => setOpen(i)}>
            <ImageIcon size={12} aria-hidden />
            <span>{nameOf(image)}</span>
          </button>
          <span className="pane-image-card">
            <img src={image.src} alt="" />
            <strong>{nameOf(image)}</strong>
            <small>
              {size(image.bytes)} ·{' '}
              {new Date(image.at).toLocaleTimeString(lang, { hour: 'numeric', minute: '2-digit' })}
            </small>
            <button
              type="button"
              onClick={() =>
                void navigator.clipboard.writeText(image.path).catch(() => store.notify(t('notes.copyFailed')))
              }
            >
              <Copy size={12} aria-hidden />
              {t('term.copyPath')}
            </button>
          </span>
        </span>
      ))}
      {open !== undefined && images[open] && (
        <ImageViewer
          gallery={{ images: images.map((i) => ({ name: nameOf(i), src: i.src })), index: open }}
          offset={0}
          onClose={() => setOpen(undefined)}
          onSave={(blob, notes, name) => {
            onSave(new File([blob], `${name.replace(/\.[^.]*$/, '')}-notes.png`, { type: 'image/png' }), notes)
            return undefined
          }}
        />
      )}
    </div>
  )
}
