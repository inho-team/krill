import { previewUrl, type PagePreview } from '@pitter/protocol'
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'
import './link-preview.css'

type Source = { client: PitterClient; host: string }
const SourceContext = createContext<Source | null>(null)
export function PreviewScope({ client, host, enabled, children }: Source & { enabled: boolean; children: ReactNode }) {
  const source = useMemo(() => (enabled ? { host, client } : null), [client, host, enabled])
  return <SourceContext.Provider value={source}>{children}</SourceContext.Provider>
}

// The same address may look different on another device. Limits how much is kept, images included.
type PreviewCache = Map<string, { page: PagePreview; until: number; size: number }>
const caches = new WeakMap<PitterClient, PreviewCache>()
async function read({ client, host }: Source, url: string, signal: AbortSignal) {
  const cache: PreviewCache = caches.get(client) ?? new Map()
  caches.set(client, cache)
  const key = JSON.stringify([host, url])
  const entry = cache.get(key)
  if (entry && entry.until > Date.now()) return entry.page
  cache.delete(key)
  const page = await client.linkPreview(host, url, signal)
  if (page && !signal.aborted) {
    const size = Object.values(page).reduce<number>((n, v) => n + (v?.length ?? 0), 0)
    cache.set(key, { page, until: Date.now() + 600000, size })
    let bytes = 0
    for (const value of cache.values()) bytes += value.size
    for (const [id, value] of cache) {
      if (cache.size <= 200 && bytes <= 20 * 1024 * 1024) break
      bytes -= value.size
      cache.delete(id)
    }
  }
  return page
}

type Target = { anchor: HTMLAnchorElement; url: string; source: Source }
export function useLinkPreview(href?: string) {
  const source = useContext(SourceContext)
  const id = useId()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [target, set] = useState<Target>()
  const url = source && href ? previewUrl(href) : null
  const cancel = () => clearTimeout(timer.current)
  function hide() {
    cancel()
    set(undefined)
  }
  function leave() {
    cancel()
    if (target) timer.current = setTimeout(hide, 120)
  }
  function schedule(anchor: HTMLAnchorElement) {
    cancel()
    if (!url || !source || (target?.url === url && target.source === source)) return
    timer.current = setTimeout(() => {
      if (anchor.isConnected && !document.hidden) set({ anchor, url, source })
    }, 350)
  }
  useEffect(() => {
    const pending = timer
    return () => clearTimeout(pending.current)
  }, [url, source])
  const open = target && target.source === source && target.url === url
  return {
    props: url
      ? {
          'aria-describedby': open ? id : undefined,
          onPointerEnter: (e: React.PointerEvent<HTMLAnchorElement>) => {
            if (e.pointerType !== 'touch' && e.buttons === 0) schedule(e.currentTarget)
          },
          onPointerLeave: leave,
          onPointerDown: hide,
          onContextMenu: hide,
          onFocus: (e: React.FocusEvent<HTMLAnchorElement>) => {
            if (e.currentTarget.matches(':focus-visible')) schedule(e.currentTarget)
          },
          onBlur: hide,
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Escape' || e.key === 'Enter') hide()
          },
        }
      : {},
    card: open
      ? createPortal(<PreviewCard target={target} id={id} cancel={cancel} leave={leave} hide={hide} />, document.body)
      : null,
  }
}

function PreviewCard({
  target,
  id,
  cancel,
  leave,
  hide,
}: {
  target: Target
  id: string
  cancel: () => void
  leave: () => void
  hide: () => void
}) {
  const { t } = useI18n()
  const { anchor, source, url } = target
  const ref = useRef<HTMLDivElement>(null)
  const [data, show] = useState<PagePreview | null>()
  useEffect(() => {
    const controller = new AbortController()
    const done = (page: PagePreview | null) => {
      if (!controller.signal.aborted) show(page)
    }
    // Sends no request for a card cancelled within the same render.
    queueMicrotask(() => {
      if (!controller.signal.aborted) void read(source, url, controller.signal).then(done, () => done(null))
    })
    return () => controller.abort()
  }, [source, url])
  useLayoutEffect(() => {
    const card = ref.current!
    const position = () => {
      const r = anchor.getBoundingClientRect()
      const x = Math.max(8, Math.min(innerWidth - card.offsetWidth - 8, r.left))
      const y =
        r.top > card.offsetHeight + 16
          ? r.top - card.offsetHeight - 8
          : Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, r.bottom + 8))
      card.style.left = x + 'px'
      card.style.top = y + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(card)
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }
    window.addEventListener('keydown', key, true)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', hide, true)
    window.addEventListener('blur', hide)
    return () => {
      observer.disconnect()
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', hide, true)
      window.removeEventListener('blur', hide)
    }
  }, [anchor, hide])
  const host = new URL(data?.url ?? url).hostname
  return (
    <div className="kr chat-preview" ref={ref} role="tooltip" id={id} onPointerEnter={cancel} onPointerLeave={leave}>
      {data?.imageDataUrl && <img alt="" src={data.imageDataUrl} />}
      <div>
        <div className="preview-site">
          {data?.faviconDataUrl && <img alt="" width={14} height={14} src={data.faviconDataUrl} />}
          <span>
            {data?.siteName && data.siteName !== host ? data.siteName + ' · ' : ''}
            {host}
          </span>
        </div>
        {data ? (
          <>
            {data.title && <strong>{data.title}</strong>}
            {data.description && <p>{data.description}</p>}
          </>
        ) : (
          <p>{t(data === null ? 'agent.previewUnavailable' : 'agent.previewLoading')}</p>
        )}
      </div>
    </div>
  )
}
