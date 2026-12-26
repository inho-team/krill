import type { DeviceInput } from '@pitter/protocol'
import { useImperativeHandle, useRef, useState, type ComponentRef, type Ref } from 'react'
import { TextInput } from 'react-native'
import { deviceTyped } from '../state/device'
import { useBlurOnHide } from './use-keyboard'

/** Once the text field holds this much text, empty it at the end of a word. */
const KEEP = 80

export type TypeSinkHandle = {
  focus(): void
  blur(): void
  /** Empties the accumulated text, so that after another field is pressed, the earlier text is not deleted. */
  clear(): void
}

/** An invisible text field. It brings up the keyboard and turns typed text into input for another device. */
export function TypeSink({
  live,
  onInput,
  onTyping,
  ref,
}: {
  live: boolean
  onInput(inputs: DeviceInput[]): void
  /** When this field starts or stops using the keyboard. */
  onTyping?(on: boolean): void
  ref: Ref<TypeSinkHandle>
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const [buffer, setBuffer] = useState('')
  /** The text sent to the device so far. */
  const sent = useRef('')
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus(),
    blur: () => input.current?.blur(),
    clear: () => {
      sent.current = ''
      setBuffer('')
    },
  }))
  useBlurOnHide(input)
  const onText = (next: string) => {
    // The text field may report the same text twice. Compare with the last text sent.
    onInput(deviceTyped(sent.current, next))
    sent.current = next.length > KEEP && /\s$/.test(next) ? '' : next
    setBuffer(sent.current)
  }
  return (
    <TextInput
      ref={input}
      value={buffer}
      onChangeText={onText}
      onFocus={() => onTyping?.(true)}
      onBlur={() => onTyping?.(false)}
      onKeyPress={(e) => {
        // When the text field is empty, backspace does not arrive as a text change.
        if (e.nativeEvent.key === 'Backspace' && sent.current === '') onInput([{ type: 'key', key: 'backspace' }])
      }}
      multiline
      editable={live}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
    />
  )
}
