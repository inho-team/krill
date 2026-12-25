import { canPreview, type BrowserAct, type DocProblem } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { draggedFile } from '../git/file-drag.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText } from './AddressBar.js'

/** 미리보는 문서가 읽지 못한 파일. 폴더 밖의 파일은 허락하면 다시 읽는다. */
export function DocStrip({ problem: { why, path }, act }: { problem: DocProblem; act(a: BrowserAct): void }) {
  const { t } = useI18n()
  return (
    <div role="status" className="browser-strip">
      <span className="browser-clip" title={path} style={{ flex: 1 }}>
        {t(`browser.doc.${why}`, { path })}
      </span>
      {why === 'denied' && (
        <button type="button" className="text" onClick={() => act({ do: 'docAllow', path })}>
          {t('browser.doc.allow')}
        </button>
      )}
    </div>
  )
}

/** 파일 목록에서 끄는 동안 페이지 자리에 받는 칸을 띄운다. 페이지는 창 위에 따로 그려져 스스로 받지 못한다. */
export function DocDrop({ store, active }: { store: PitterStore; active: boolean }) {
  const { t } = useI18n()
  const [on, setOn] = useState(false)
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = (e: DragEvent) => {
      const file = draggedFile(e.dataTransfer)
      // 끌기를 시작한 자리에서 화면을 바꾸면 크로미엄이 끌기를 그만둔다.
      if (file && canPreview(file.path)) timer = setTimeout(() => setOn(true))
    }
    const end = () => {
      clearTimeout(timer)
      setOn(false)
      setOver(false)
    }
    window.addEventListener('dragstart', start)
    window.addEventListener('dragend', end)
    return () => {
      end()
      window.removeEventListener('dragstart', start)
      window.removeEventListener('dragend', end)
    }
  }, [active])
  if (!on || !active) return null
  return (
    <div
      data-over-page
      data-drop-doc
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        const file = draggedFile(e.dataTransfer)
        setOn(false)
        setOver(false)
        if (file) void store.openDoc(file, file.path).catch((x) => store.notify(new Error(browserErrorText(x, t))))
      }}
      style={{
        position: 'absolute',
        inset: 0,
        zIndex: 5,
        display: 'grid',
        placeItems: 'center',
        borderRadius: 8,
        border: `2px dashed ${over ? 'var(--accent)' : 'var(--line2)'}`,
        background: 'color-mix(in srgb, var(--surface) 80%, transparent)',
        fontSize: 13,
        color: 'var(--text)',
      }}
    >
      {t('browser.doc.drop')}
    </div>
  )
}
