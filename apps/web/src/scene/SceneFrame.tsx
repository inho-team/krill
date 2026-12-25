import { readFrameMessage, sceneDocument, type SceneFrameMessage, type SceneHostMessage } from '@pitter/scene'
import { useEffect, useLayoutEffect, useRef } from 'react'

/** 틀에 말을 보낸다. */
export type SceneSend = (m: SceneHostMessage) => void

const doc = sceneDocument()

/**
 * 장면 하나를 돌리는 격리된 틀. 장면은 믿지 않는 코드라 allow-scripts만 준다.
 * allow-same-origin을 더하면 Pitter의 쿠키와 화면에 닿으므로 절대 넣지 않는다.
 */
export function SceneFrame({
  title,
  front,
  onMessage,
}: {
  title: string
  /** 사용자에게 보이는 틀. 준비 중인 틀은 그 뒤에서 그린다(가리면 브라우저가 그리기를 멈춘다). */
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
      // 틀의 출처는 'null'이라 받는 쪽을 주소로 정할 수 없다. 넘기는 것은 장면의 파일뿐이다.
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
