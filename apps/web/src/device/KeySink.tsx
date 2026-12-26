import type { DeviceInput } from '@pitter/protocol'
import { useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { keyInput } from './device-input.js'

const ASCII = /^[\x20-\x7e]+$/

export type KeySinkHandle = {
  focus(): void
  blur(): void
  /** The receiver's focus or cursor moved. Forgets the earlier text so it is not edited. */
  clear(): void
}

/**
 * A hidden field that receives text and keys for a remote screen (device or browser). Characters being composed are sent once complete.
 * Focusing this field opens the phone's keyboard.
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
  /** The text length the receiver accepts at once. Longer text is split. */
  textMax?: number
  /** Also tells that the text was pasted, so the receiver does not type line breaks as Enter. */
  pasteWhole?: boolean
  /** Also tells the key position on the keyboard, so the receiver enters it as if a real key had been pressed. */
  codes?: boolean
  onInput(m: Extract<DeviceInput, { type: 'text' | 'key' }>): void
  onTyping?(on: boolean): void
}) {
  const box = useRef<HTMLTextAreaElement>(null)
  // Keys during composition are not sent; the finished text is sent at once when composition ends.
  const composing = useRef(false)
  /**
   * Text left in the field that was already sent. The iOS Korean keyboard deletes and rewrites the previous character without composition events (ㅎ → 하 → 한),
   * so such characters stay in the field, and deletions and characters are sent for what changed in it.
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
  /** Characters and keys that need not stay in the field. Forgets the text before them. */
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
    // Once the word ends, the previous character will not be edited.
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
  // Keeps text from a finished composition from being sent twice when it also arrives as input. Valid only within the same event handling (before the next task).
  const echo = useRef<{ text: string; timer: ReturnType<typeof setTimeout> } | undefined>(undefined)
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false
    clear()
    if (!live || !e.data) return
    sendText(e.data)
    clearTimeout(echo.current?.timer)
    echo.current = { text: e.data, timer: setTimeout(() => (echo.current = undefined), 0) }
  }
  // Android keyboards give 'Unidentified' for keydown, so characters and deletions come only through beforeinput and input.
  // React's onBeforeInput is a synthetic event, so a listener is attached directly to receive the real beforeinput.
  const onBeforeInputRef = useRef<(e: InputEvent) => void>(() => undefined)
  const handleBeforeInput = (e: InputEvent) => {
    if (!live) return
    const lineBreak = e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph'
    if (composing.current || e.isComposing) {
      if (!lineBreak) return
      // Enter during composition: some keyboards do not send compositionend first, so the composed text is sent, composition is ended, and then enter is sent.
      composing.current = false
      sync()
      direct({ type: 'key', key: 'enter' })
    } else if (lineBreak) direct({ type: 'key', key: 'enter' })
    else if (e.inputType === 'deleteContentBackward' && !said.current) direct({ type: 'key', key: 'backspace' })
    else if (e.inputType === 'insertText' && e.cancelable && e.data && ASCII.test(e.data))
      direct({ type: 'text', text: e.data })
    // sync sends the rest after the field changes.
    else return
    e.preventDefault()
  }
  // Attaches the latest handler in an effect so refs do not change during render.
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
  // No blur arrives when a focused field disappears. Reports it so the keyboard is not left marked as open.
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
        // If the keyboard closes before composition ends, compositionend may never arrive.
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

/** The number of characters to delete from the end and the text to append, to turn old into next. */
function change(old: string, next: string): [number, string] {
  const [a, b] = [[...old], [...next]]
  let same = 0
  while (same < a.length && a[same] === b[same]) same++
  return [a.length - same, b.slice(same).join('')]
}

/** Splits text within the max length. Does not split emoji (surrogate pairs). */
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
