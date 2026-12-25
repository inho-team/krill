import type { DeviceInput } from '@pitter/protocol'
import { useImperativeHandle, useRef, useState, type ComponentRef, type Ref } from 'react'
import { TextInput } from 'react-native'
import { deviceTyped } from '../state/device'
import { useBlurOnHide } from './use-keyboard'

/** 글 칸에 쌓인 글이 이만큼 되면 낱말이 끝날 때 비운다. */
const KEEP = 80

export type TypeSinkHandle = {
  focus(): void
  blur(): void
  /** 쌓인 글을 비운다. 다른 칸을 눌렀으면 앞 글을 지우지 않게 한다. */
  clear(): void
}

/** 보이지 않는 글 칸. 자판을 띄우고 친 글을 다른 기기의 입력으로 바꾼다. */
export function TypeSink({
  live,
  onInput,
  onTyping,
  ref,
}: {
  live: boolean
  onInput(inputs: DeviceInput[]): void
  /** 이 칸이 자판을 쓰는지 바뀔 때. */
  onTyping?(on: boolean): void
  ref: Ref<TypeSinkHandle>
}) {
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const [buffer, setBuffer] = useState('')
  /** 기기에 보낸 데까지의 글. */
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
    // 글 칸은 같은 글을 두 번 알리기도 한다. 마지막으로 보낸 글과 견준다.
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
        // 글 칸이 비었으면 지우기가 글의 변화로 오지 않는다.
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
