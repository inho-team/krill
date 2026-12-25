import { useEffect, useState, type RefObject } from 'react'
import { Keyboard, Platform } from 'react-native'

/** 자판이 열려 있는지. 열리면 홈 표시줄의 여백이 필요 없다. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // Android는 will 이벤트를 보내지 않는다.
    const at = Platform.OS === 'ios' ? 'Will' : 'Did'
    const subs = [
      Keyboard.addListener(`keyboard${at}Show`, () => setOpen(true)),
      Keyboard.addListener(`keyboard${at}Hide`, () => setOpen(false)),
    ]
    return () => subs.forEach((s) => s.remove())
  }, [])
  return open
}

/**
 * 자판이 내려가면 칸의 초점도 뺀다. Android는 뒤로 단추로 자판을 내려도 칸이 초점을 잃지 않아,
 * 화면은 자판이 떠 있는 줄 알고 `focus()`로 다시 띄우지도 못한다.
 */
export function useBlurOnHide(input: RefObject<{ blur(): void } | null>) {
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const sub = Keyboard.addListener('keyboardDidHide', () => input.current?.blur())
    return () => sub.remove()
  }, [input])
}
