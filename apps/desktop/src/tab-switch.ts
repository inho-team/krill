import type { Input, WebContents } from 'electron'
import { COMMAND_CHANNEL } from './commands.js'

// Electron의 기본 탭 전환보다 먼저 처리하고, Ctrl을 놓을 때까지 선택만 바꾼다.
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
