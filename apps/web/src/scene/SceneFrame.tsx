import { readFrameMessage, sceneDocument, type SceneFrameMessage, type SceneHostMessage } from '@pitter/scene'
import { useEffect, useLayoutEffect, useRef } from 'react'

/** Sends a message to the frame. */
export type SceneSend = (m: SceneHostMessage) => void

const doc = sceneDocument()

/**
 * The isolated frame that runs one scene. The scene is untrusted code, so only allow-scripts is granted.
 * Never add allow-same-origin: it would give access to Pitter's cookies and screen.
 */
export function SceneFrame({
  title,
  front,
  onMessage,
}: {
  title: string
  /** The frame shown to the user. A frame being prepared draws behind it (if hidden, the browser stops drawing). */
  front: boolean
  onMessage(m: SceneFrameMessage, send: SceneSend): void
}) {
  const ref = useRef<HTMLIFrameElement>(null)
  const latest = useRef(onMessage)
  useLayoutEffect(() => {
    latest.current = onMessage
  })
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      const w = ref.current?.contentWindow
      if (!w || e.source !== w) return
      const m = readFrameMessage(e.data)
      // The frame's origin is 'null', so the receiver cannot be named by address. Only the scene's files are passed.
      if (m) latest.current(m, (say) => w.postMessage({ pitterScene: say }, '*'))
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [])
  return (
    <iframe
      ref={ref}
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={doc}
      className="scene-frame"
      data-front={front}
      inert={!front}
    />
  )
}
