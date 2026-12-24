import type { Gallery } from './image-gallery.js'
import type { AgentImage, AgentVisual } from '@pitter/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { UI_FONT } from '../theme/fonts.js'
import { useEscape } from '../theme/useEscape.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, ExpandIcon, RefreshIcon } from '../theme/icons.js'
import { VisualFrame, type VisualPage } from './VisualFrame.js'

/** 그림을 읽는 방법. 기기와 세션은 부르는 쪽이 안다. */
export type VisualSource = {
  viewImage?(gallery: Gallery): void
  read?(file: string, lang: 'ko' | 'en', signal: AbortSignal): Promise<AgentVisual>
  /** 메시지에 붙인 그림. */
  image?(itemId: string, index: number, signal: AbortSignal): Promise<AgentImage>
  /** 대화를 스크롤하는 요소. 여기서 멀어진 그림은 내린다. */
  scroller?: RefObject<HTMLElement | null>
}

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; visual: VisualPage; turn: number }
  | { kind: 'reason'; reason: 'missing' | 'unreadable' | 'unsupported' | 'failed' }

const FIRST_HEIGHT = 160

/** 그림이 화면 근처(위아래 800px)에 있는지. 긴 채팅에서 틀이 계속 쌓이지 않게 한다. */
export function useNear(
  ref: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null> | undefined,
): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver !== 'function')
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver !== 'function') return
    const observer = new IntersectionObserver(
      (entries) => {
        const e = entries.at(-1)!
        // 탭이 숨겨지면 크기가 0이 된다. 멀어진 것이 아니다.
        if (e.boundingClientRect.width > 0) setNear(e.isIntersecting)
      },
      { root: scroller?.current ?? null, rootMargin: '800px 0px' },
    )
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref, scroller])
  return near
}

/** 답 안의 그림 하나: 제목 줄, 격리된 틀, 보여 줄 수 없을 때의 이유. */
export function Visual({
  source,
  file,
  title = file,
  over = false,
  mobile,
}: {
  source: VisualSource | undefined
  file: string
  title?: string | undefined
  over?: boolean | undefined
  mobile: boolean
}) {
  const { t, lang } = useI18n()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const [height, setHeight] = useState(FIRST_HEIGHT)
  const [big, setBig] = useState(false)
  const reading = useRef<AbortController>(undefined)
  const turn = useRef(0)
  const figure = useRef<HTMLElement>(null)
  const near = useNear(figure, source?.scroller)
  // 처음 화면 근처에 왔을 때 읽는다. 그 뒤에는 멀어졌다 와도 다시 읽지 않는다.
  const [seen, setSeen] = useState(false)
  if (near && !seen) setSeen(true)

  const load = useCallback(() => {
    reading.current?.abort()
    if (!source?.read || over) return
    const stop = new AbortController()
    reading.current = stop
    turn.current += 1
    const mine = turn.current
    source.read(file, lang, stop.signal).then(
      (v) => {
        if (stop.signal.aborted) return
        setState(v.ok ? { kind: 'ready', visual: v, turn: mine } : { kind: 'reason', reason: v.reason })
      },
      () => {
        if (!stop.signal.aborted) setState({ kind: 'reason', reason: 'failed' })
      },
    )
  }, [source, file, lang, over])
  useEffect(() => {
    if (seen) load()
    return () => reading.current?.abort()
  }, [seen, load])

  const size = mobile ? 40 : 28
  return (
    <figure ref={figure} data-item="visual" style={{ margin: 0, minWidth: 0 }}>
      <figcaption style={{ display: 'flex', alignItems: 'center', gap: 4, minHeight: size }}>
        <span
          style={{
            flex: 1,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--text3)',
          }}
        >
          {title}
        </span>
        {!over && (
          <ToolButton label={t('agent.visual.refresh')} size={size} onClick={load}>
            <RefreshIcon size={14} />
          </ToolButton>
        )}
        {state.kind === 'ready' && (
          <ToolButton label={t('agent.visual.expand')} size={size} onClick={() => setBig(true)}>
            <ExpandIcon size={14} />
          </ToolButton>
        )}
      </figcaption>
      {over || state.kind === 'reason' ? (
        <div style={{ fontSize: 12.5, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span>{t(`agent.visual.${over ? 'over' : (state as State & { kind: 'reason' }).reason}`)}</span>
          {!over && state.kind === 'reason' && state.reason === 'failed' && (
            <button onClick={load} style={{ color: 'var(--blue)', minHeight: size }}>
              {t('agent.visual.retry')}
            </button>
          )}
        </div>
      ) : (
        <div data-visual-space style={{ borderRadius: 8, overflow: 'hidden', minHeight: height }}>
          {state.kind === 'ready' && near && (
            <VisualFrame key={state.turn} visual={state.visual} title={title} height={height} onHeight={setHeight} />
          )}
        </div>
      )}
      {big && state.kind === 'ready' && (
        <BigView title={title} mobile={mobile} onClose={() => setBig(false)}>
          <VisualFrame visual={state.visual} title={title} height="fill" />
        </BigView>
      )}
    </figure>
  )
}

function ToolButton(p: { label: string; size: number; onClick(): void; children: ReactNode }) {
  return (
    <button
      aria-label={p.label}
      title={p.label}
      onClick={p.onClick}
      style={{
        width: p.size,
        height: p.size,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 6,
        color: 'var(--muted)',
      }}
    >
      {p.children}
    </button>
  )
}

/** 화면을 덮는 크게 보기. 그림 안을 누른 뒤에는 키 입력이 그림으로 가므로 닫기 단추를 늘 보인다. */
export function BigView({
  title,
  mobile,
  onClose,
  children,
}: {
  title: string
  mobile: boolean
  onClose(): void
  children: ReactNode
}) {
  const { t } = useI18n()
  const close = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    close.current?.focus()
  }, [])
  useEscape(onClose)
  return createPortal(
    <div
      className="kr"
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        padding: mobile ? 0 : 24,
        background: 'rgba(0,0,0,.5)',
        color: 'var(--text)',
        fontFamily: UI_FONT,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: mobile ? 0 : 14,
          border: mobile ? 0 : '1px solid var(--line3)',
          background: 'var(--bg)',
          paddingTop: mobile ? 'env(safe-area-inset-top)' : 0,
          paddingBottom: mobile ? 'env(safe-area-inset-bottom)' : 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 6px 16px' }}>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontWeight: 600,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {title}
          </span>
          <button
            ref={close}
            aria-label={t('add.close')}
            onClick={onClose}
            style={{
              width: 44,
              height: 44,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--muted)',
            }}
          >
            <CloseIcon size={14} stroke={2.4} />
          </button>
        </div>
        <div style={{ flex: 1, minHeight: 0 }}>{children}</div>
      </div>
    </div>,
    document.body,
  )
}
