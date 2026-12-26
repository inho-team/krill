import { useEffect, useState, type RefObject } from 'react'
import { Keyboard, Platform } from 'react-native'

/** Whether the keyboard is open. When it is, no margin for the home indicator is needed. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // Android does not send will events.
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
 * When the keyboard goes down, also remove focus from the field. On Android, closing the keyboard with the back button leaves the field focused,
 * so the screen thinks the keyboard is up and `focus()` cannot bring it back either.
 */
export function useBlurOnHide(input: RefObject<{ blur(): void } | null>) {
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const sub = Keyboard.addListener('keyboardDidHide', () => input.current?.blur())
    return () => sub.remove()
  }, [input])
}
