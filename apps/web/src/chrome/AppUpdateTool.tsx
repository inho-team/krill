import { useEffect, useState } from 'react'
import type { AppUpdate } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon } from '../theme/icons.js'

/**
 * 아직 설치하지 않은 Pitter 새 버전. OS 알림을 꺼 두어도 여기서 안다. 누르면 데스크톱이 창에서 묻는다.
 * 데스크톱 앱(preload)이 줄 때만 쓴다. 브라우저와 폰, 원격 창에는 없다.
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
    // 화면을 열기 전에 찾은 것. 읽는 사이에 새 소식이 왔으면 그것이 맞다.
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
