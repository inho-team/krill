import type { DeviceInput } from '@krill/protocol'
import { useEffect, useRef, type RefObject } from 'react'
import { keyInput } from './device-input.js'

/**
 * 원격 화면(기기·브라우저)으로 보낼 글자와 키를 받는 숨은 칸. 조합 중인 글자는 완성된 뒤에 보낸다.
 * 이 칸에 초점을 주면 폰 자판이 뜬다.
 */
export function KeySink({
  ref,
  live,
  label,
  textMax = 300,
  onInput,
  onTyping,
}: {
  ref?: RefObject<HTMLTextAreaElement | null>
  live: boolean
  label: string
  /** 받는 쪽이 한 번에 받는 글의 길이. 더 길면 나눠 보낸다. */
  textMax?: number
  onInput(m: Extract<DeviceInput, { type: 'text' | 'key' }>): void
  onTyping?(on: boolean): void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  // 키 입력은 숨은 textarea가 받는다(조합 이벤트는 편집 가능한 요소에서만 난다).
  // 조합 중(한글 등) 키는 보내지 않고, 조합이 끝나면 완성된 글자를 한 번에 보낸다.
  const composing = useRef(false)
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!live || composing.current || e.nativeEvent.isComposing || e.key === 'Process') return
    const input = keyInput(e)
    if (!input) return
    e.preventDefault()
    onInput(input)
  }
  // 방금 보낸 글자. 막히지 않은 beforeinput 뒤나 compositionend 뒤에 같은 글자의 input이 또 와도 두 번 보내지 않는다.
  const echo = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const sendText = (text: string) => {
    onInput({ type: 'text', text })
  }
  // 방금 보낸 글자의 input 메아리를 한 번만 건너뛰기 위한 표시. 같은 이벤트 처리 안(다음 task 전)에서만 유효하다.
  const expectEcho = (text: string) => {
    if (echo.current) clearTimeout(echo.current.timer)
    echo.current = {
      text,
      timer: setTimeout(() => {
        echo.current = undefined
      }, 0),
    }
  }
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false
    e.currentTarget.value = ''
    if (live && e.data) {
      sendText(e.data)
      expectEcho(e.data)
    }
  }
  // 폰 자판은 keydown이 'Unidentified'라 글자·지우기를 beforeinput·input으로만 준다.
  // React의 onBeforeInput은 합성 이벤트라 진짜 beforeinput 대신 이벤트 수신기를 직접 단다.
  const onBeforeInputRef = useRef<(e: InputEvent) => void>(() => undefined)
  const handleBeforeInput = (e: InputEvent) => {
    const lineBreak = e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'
    // 조합 중 Enter: compositionend가 먼저 오지 않는 자판이 있어, 조합 글자를 보내고 조합을 끝낸 뒤 enter를 보낸다.
    if (live && lineBreak && (composing.current || e.isComposing)) {
      const el = box.current
      const pending = el?.value ?? ''
      if (el) el.value = ''
      composing.current = false
      if (pending) sendText(pending)
      onInput({ type: 'key', key: 'enter' })
      e.preventDefault()
      return
    }
    if (!live || composing.current || e.isComposing) return
    const text = e.data ?? undefined
    if (e.inputType === 'insertText' && text) {
      sendText(text)
      expectEcho(text)
    } else if (e.inputType === 'deleteContentBackward') onInput({ type: 'key', key: 'backspace' })
    else if (lineBreak) onInput({ type: 'key', key: 'enter' })
    else return
    // 칸에는 글자를 남기지 않는다(기기로만 보낸다).
    e.preventDefault()
  }
  // 렌더 중에 ref를 바꾸지 않도록 효과에서 최신 처리기를 건다.
  useEffect(() => {
    onBeforeInputRef.current = handleBeforeInput
  })
  useEffect(() => {
    const el = box.current
    if (!el) return
    const h = (e: Event) => onBeforeInputRef.current(e as InputEvent)
    el.addEventListener('beforeinput', h)
    return () => el.removeEventListener('beforeinput', h)
  }, [])
  // beforeinput을 못 받거나 막히지 않은 자판용: input에서 글자를 보내되 같은 글자는 한 번만.
  const onTyped = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const ev = e.nativeEvent as InputEvent
    const el = e.currentTarget
    const text = ev.data ?? undefined
    const dup = text !== undefined && text === echo.current?.text
    if (dup && echo.current) {
      clearTimeout(echo.current.timer)
      echo.current = undefined
    }
    if (live && !composing.current && !ev.isComposing && !dup && text) {
      if (ev.inputType === 'insertText') sendText(text)
    }
    if (!composing.current && !ev.isComposing) el.value = ''
  }

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault()
    if (live) splitText(e.clipboardData.getData('text'), textMax).forEach(sendText)
  }

  return (
    <textarea
      ref={(el) => {
        box.current = el
        if (ref) ref.current = el
      }}
      aria-label={label}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      inputMode="text"
      onKeyDown={onKeyDown}
      onCompositionStart={() => (composing.current = true)}
      onCompositionEnd={onCompositionEnd}
      onInput={onTyped}
      onPaste={onPaste}
      onFocus={() => onTyping?.(true)}
      onBlur={() => {
        onTyping?.(false)
        // 조합이 끝나기 전에 자판이 닫히면 compositionend가 오지 않을 수 있다.
        composing.current = false
      }}
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width: 1,
        height: 1,
        fontSize: 16,
        padding: 0,
        border: 0,
        opacity: 0,
        resize: 'none',
        pointerEvents: 'none',
      }}
    />
  )
}

/** 글을 max 길이 안에서 나눈다. 그림 글자(서로게이트 쌍)는 가르지 않는다. */
export function splitText(text: string, max: number): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + max)
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
    out.push(text.slice(i, end))
    i = end
  }
  return out
}
