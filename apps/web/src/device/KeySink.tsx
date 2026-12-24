import type { DeviceInput } from '@pitter/protocol'
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { keyInput } from './device-input.js'

const ASCII = /^[\x20-\x7e]+$/

export type KeySinkHandle = {
  focus(): void
  blur(): void
  /** 받는 쪽의 초점이나 커서가 옮겨 갔다. 앞에 적은 글을 고치지 않게 잊는다. */
  clear(): void
}

/**
 * 원격 화면(기기·브라우저)으로 보낼 글자와 키를 받는 숨은 칸. 조합 중인 글자는 완성된 뒤에 보낸다.
 * 이 칸에 초점을 주면 폰 자판이 뜬다.
 */
export function KeySink({
  ref,
  live,
  label,
  textMax = 300,
  pasteWhole = false,
  codes = false,
  onInput,
  onTyping,
}: {
  ref?: Ref<KeySinkHandle>
  live: boolean
  label: string
  /** 받는 쪽이 한 번에 받는 글의 길이. 더 길면 나눠 보낸다. */
  textMax?: number
  /** 붙여 넣은 글임을 함께 알린다. 받는 쪽이 줄바꿈을 엔터로 치지 않는다. */
  pasteWhole?: boolean
  /** 자판에서 누른 자리를 함께 알린다. 받는 쪽이 진짜 자판을 누른 것처럼 넣는다. */
  codes?: boolean
  onInput(m: Extract<DeviceInput, { type: 'text' | 'key' }>): void
  onTyping?(on: boolean): void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  // 조합 중인 키는 보내지 않고, 조합이 끝나면 완성된 글자를 한 번에 보낸다.
  const composing = useRef(false)
  /**
   * 칸에 남아 있고 이미 보낸 글. iOS의 한글 자판은 조합 이벤트 없이 앞 글자를 지우고 고쳐 쓴다(ㅎ → 하 → 한).
   * 그래서 그런 글자는 칸에 남겨 두고, 칸이 바뀐 만큼 지우기와 글자를 보낸다.
   */
  const said = useRef('')
  const clear = () => {
    said.current = ''
    if (box.current) box.current.value = ''
  }
  useImperativeHandle(ref, () => ({
    focus: () => box.current?.focus(),
    blur: () => box.current?.blur(),
    clear,
  }))
  const sendText = (text: string) => splitText(text, textMax).forEach((part) => onInput({ type: 'text', text: part }))
  /** 칸에 남길 필요가 없는 글자와 키. 앞의 글은 잊는다. */
  const direct = (m: Parameters<typeof onInput>[0]) => {
    clear()
    onInput(m)
  }
  const sync = () => {
    const next = box.current?.value ?? ''
    const [gone, added] = change(said.current, next)
    for (let i = 0; i < gone; i++) onInput({ type: 'key', key: 'backspace' })
    if (added) sendText(added)
    said.current = next
    // 낱말이 끝나면 앞 글자를 고칠 일이 없다.
    if (/\s$/.test(next)) clear()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!live || composing.current || e.nativeEvent.isComposing || e.key === 'Process') return
    const input = keyInput(e)
    if (!input || (input.type === 'text' ? !ASCII.test(input.text) : input.key === 'backspace' && said.current)) return
    e.preventDefault()
    if (!codes || !e.code) return direct(input)
    direct({ ...input, code: e.code, ...(e.shiftKey && input.type === 'text' ? { shift: true } : {}) })
  }
  // 조합을 끝낸 글자가 input으로 또 와도 두 번 보내지 않는다. 같은 이벤트 처리 안(다음 task 전)에서만 유효하다.
  const echo = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false
    clear()
    if (!live || !e.data) return
    sendText(e.data)
    clearTimeout(echo.current?.timer)
    echo.current = { text: e.data, timer: setTimeout(() => (echo.current = undefined), 0) }
  }
  // Android 자판은 keydown이 'Unidentified'라 글자·지우기를 beforeinput·input으로만 준다.
  // React의 onBeforeInput은 합성 이벤트라 진짜 beforeinput 대신 이벤트 수신기를 직접 단다.
  const onBeforeInputRef = useRef<(e: InputEvent) => void>(() => undefined)
  const handleBeforeInput = (e: InputEvent) => {
    if (!live) return
    const lineBreak = e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'
    if (composing.current || e.isComposing) {
      if (!lineBreak) return
      // 조합 중 Enter: compositionend가 먼저 오지 않는 자판이 있어, 조합 글자를 보내고 조합을 끝낸 뒤 enter를 보낸다.
      composing.current = false
      sync()
      direct({ type: 'key', key: 'enter' })
    } else if (lineBreak) direct({ type: 'key', key: 'enter' })
    else if (e.inputType === 'deleteContentBackward' && !said.current) direct({ type: 'key', key: 'backspace' })
    else if (e.inputType === 'insertText' && e.cancelable && e.data && ASCII.test(e.data))
      direct({ type: 'text', text: e.data })
    // 나머지는 칸이 바뀐 뒤 sync가 보낸다.
    else return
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
  // 초점이 있는 칸이 사라질 때는 blur가 오지 않는다. 자판이 열린 것으로 남지 않게 알린다.
  const onTypingRef = useRef(onTyping)
  useEffect(() => {
    onTypingRef.current = onTyping
  })
  useEffect(() => () => onTypingRef.current?.(false), [])
  const onTyped = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const ev = e.nativeEvent as InputEvent
    if (composing.current || ev.isComposing) return
    const dup = !!ev.data && ev.data === echo.current?.text
    echo.current = undefined
    if (dup || !live) clear()
    else sync()
  }
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    e.preventDefault()
    if (!live) return
    clear()
    const text = e.clipboardData.getData('text')
    for (const part of splitText(text, textMax))
      onInput({ type: 'text', text: part, ...(pasteWhole ? { paste: true } : {}) })
  }

  return (
    <textarea
      ref={box}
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
        clear()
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

/** old를 next로 바꾸려면 끝에서 지울 글자 수와 이어 적을 글. */
function change(old: string, next: string): [number, string] {
  const [a, b] = [[...old], [...next]]
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return [a.length - same, b.slice(same).join('')]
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
