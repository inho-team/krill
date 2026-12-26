import type { Input, WebContents } from 'electron'
import { COMMAND_CHANNEL } from './commands.js'

// Handled before Electron's default tab switching. Changes only the selection until Ctrl is released.
export function tabSwitchCommand(
  input: Pick<Input, 'type' | 'key' | 'control' | 'alt' | 'meta' | 'shift' | 'isComposing'>,
) {
  if (input.type === 'keyUp' && input.key === 'Control') return 'tab-commit'
  if (
    input.type === 'keyDown' &&
    input.key === 'Tab' &&
    input.control &&
    !input.alt &&
    !input.meta &&
    !input.isComposing
  )
    return input.shift ? 'tab-back' : 'tab-forward'
  return undefined
}
export function bindTabSwitch(source: WebContents, renderer: () => WebContents | undefined) {
  source.on('before-input-event', (event, input) => {
    const command = tabSwitchCommand(input)
    if (!command) return
    const target = renderer()
    if (!target || target.isDestroyed()) return
    if (command !== 'tab-commit') {
      event.preventDefault()
      if (source !== target) target.focus()
    }
    target.send(COMMAND_CHANNEL, command)
  })
}
