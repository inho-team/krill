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
 * The isolated frame that shows one image. The image is untrusted code, so only allow-scripts is granted.
 * Never add allow-same-origin: it would give access to Pitter's cookies and screen.
 */
export function VisualFrame({
  visual,
  title,
  height,
  onHeight,
}: {
  visual: VisualPage
  title: string
  /** A number is the height that fits the content; 'fill' fills the space. */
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

  // The theme can only be read after it is placed. Later changes are messaged instead of rebuilding the document.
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
      // The image's script can forge this message too. Opens only when a person has just pressed this image.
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
