import { canPreview, type BrowserAct, type DocProblem } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterStore } from '../api/store.js'
import { draggedFile } from '../git/file-drag.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText } from './AddressBar.js'

/** Files the previewed document could not read. Files outside the folder are read again once allowed. */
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

/** Shows a drop area over the page while dragging from the file list. The page is drawn separately over the window and cannot receive drops itself. */
export function DocDrop({ store, active }: { store: PitterStore; active: boolean }) {
  const { t } = useI18n()
  const [on, setOn] = useState(false)
  const [over, setOver] = useState(false)
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = (e: DragEvent) => {
      const file = draggedFile(e.dataTransfer)
      // Chromium cancels the drag if the screen changes where the drag started.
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
