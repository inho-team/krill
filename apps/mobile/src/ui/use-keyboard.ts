import { useEffect, useState } from 'react'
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
