// @ts-ignore The bundle built from the pinned Orca source has no type declarations.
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
