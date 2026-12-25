import type { AgentVisual } from '@pitter/protocol'
import {
  buildVisualDocument,
  createHeightGovernor,
  newVisualChannel,
  readVisualMessage,
  visualThemeMessage,
} from '@pitter/orca-client/visual-frame'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { onThemeChange, readVisualTheme } from './visual-theme.js'

export type VisualPage = AgentVisual & { ok: true }

/**
 * 그림 하나를 띄우는 격리된 틀. 그림은 믿지 않는 코드라 allow-scripts만 준다.
 * allow-same-origin을 더하면 Pitter의 쿠키와 화면에 닿으므로 절대 넣지 않는다.
 */
export function VisualFrame({
  visual,
  title,
  height,
  onHeight,
}: {
  visual: VisualPage
  title: string
  /** 숫자면 내용에 맞춘 높이, 'fill'이면 자리를 채운다. */
  height: number | 'fill'
  onHeight?: (px: number) => void
}) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [channel] = useState(newVisualChannel)
  const [doc, setDoc] = useState<string>()
  const report = useRef(onHeight)
  useLayoutEffect(() => {
    report.current = onHeight
  })

  // 테마는 자리를 잡은 뒤에야 읽을 수 있다. 그 뒤로 바뀌면 문서를 다시 만들지 않고 알린다.
  const { html, isolated, links } = visual
  useLayoutEffect(() => {
    setDoc(buildVisualDocument({ html, channel, theme: readVisualTheme(ref.current!), isolated }))
  }, [html, channel, isolated])
  const sendTheme = () =>
    ref.current?.contentWindow?.postMessage(visualThemeMessage(readVisualTheme(ref.current), channel), '*')
  useEffect(() => onThemeChange(sendTheme))

  useEffect(() => {
    const governor = createHeightGovernor()
    let timer: ReturnType<typeof setTimeout> | undefined
    const resize = (px: number) => {
      clearTimeout(timer)
      const d = governor.decide(px, Date.now())
      if (d.kind === 'apply') report.current?.(d.height)
      else if (d.kind === 'defer') timer = setTimeout(() => resize(px), d.retryInMs)
    }
    const onMessage = (e: MessageEvent) => {
      const frame = ref.current
      if (!frame || e.source !== frame.contentWindow) return
      const m = readVisualMessage(e.data, channel)
      if (m?.kind === 'size') resize(m.height)
      // 그림의 스크립트도 이 메시지를 꾸며 보낼 수 있다. 사람이 방금 이 그림을 눌렀을 때만 연다.
      else if (
        m?.kind === 'open-link' &&
        document.activeElement === frame &&
        navigator.userActivation?.isActive === true &&
        (!isolated || links.includes(m.url))
      )
        window.open(m.url, '_blank', 'noopener,noreferrer')
    }
    window.addEventListener('message', onMessage)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('message', onMessage)
    }
  }, [channel, isolated, links])

  return (
    <iframe
      ref={ref}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      onLoad={sendTheme}
      style={{ display: 'block', width: '100%', border: 0, height: height === 'fill' ? '100%' : height }}
    />
  )
}
