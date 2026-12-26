import { useEffect, useState } from 'react'
import type { AppUpdate } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon } from '../theme/icons.js'

/**
 * A new Pitter version not installed yet. Visible here even with OS notifications off. Pressing it makes the desktop ask in a dialog.
 * Used only when the desktop app (preload) provides it. Absent in browsers, phones and remote windows.
 */
export function AppUpdateTool({ notify }: { notify(e: unknown): void }) {
  const { t } = useI18n()
  const [news, setNews] = useState<AppUpdate>()
  const api = window.pitter?.desktopOptions
  useEffect(() => {
    if (!api?.onUpdate) return
    let heard = false
    let live = true
    const off = api.onUpdate((next) => {
      heard = true
      setNews(next)
    })
    // Found before the screen opened. If newer news arrived while reading, that is the right one.
    api.get().then(
      (s) => {
        if (live && !heard) setNews(s?.update)
      },
      () => {},
    )
    return () => {
      live = false
      off()
    }
  }, [api])
  if (!api || !news) return null
  const label = t(news.ready ? 'appUpdate.ready' : 'appUpdate.found', { version: news.version })
  return (
    <div className="status-tool">
      <button aria-label={label} title={label} data-on onClick={() => void api.check().catch(notify)}>
        <ArrowUpIcon size={16} />
        <span>Pitter {news.version}</span>
      </button>
    </div>
  )
}
