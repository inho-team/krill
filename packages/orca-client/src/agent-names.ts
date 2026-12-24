// @ts-ignore 고정된 Orca 소스를 묶은 산출물에는 타입 선언이 없다.
import * as bundle from '../out/agent-names.mjs'
export const agentNames: Readonly<Record<string, string>> = bundle.TUI_AGENT_DISPLAY_NAMES
export const parseKeybinding: (v: string) => {
  mod: boolean
  control: boolean
  meta: boolean
  alt: boolean
  shift: boolean
  key: string
  doubleTapModifier?: string
} | null = bundle.parseKeybinding
