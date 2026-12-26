// What is needed to show a chat visual in an isolated frame. Runs in the browser (@pitter/orca-client/visual-frame).
// The code and message names inside the frame are orca's; the screen only knows the names exported here.
// @ts-ignore The bundle is a build output without type declarations.
import * as bundle from '../out/visual-frame.mjs'

export type VisualTheme = { colorScheme: 'light' | 'dark'; tokens: Readonly<Record<string, string>> }
export type VisualMessage = { kind: 'size'; height: number } | { kind: 'open-link'; url: string }
export type HeightDecision =
  { kind: 'apply'; height: number } | { kind: 'defer'; retryInMs: number } | { kind: 'ignore' }

const frame = bundle as {
  newNativeChatVisualChannel(): string
  buildNativeChatVisualDocument(a: {
    html: string
    channel: string
    theme: VisualTheme
    allowExternalOrigins: boolean
  }): string
  readNativeChatVisualFrameMessage(data: unknown, channel: string): VisualMessage | { kind: 'reader-scroll' } | null
  nativeChatVisualThemeMessage(theme: VisualTheme, channel: string): object
  createNativeChatVisualHeightGovernor(): { decide(reported: number, now: number): HeightDecision }
}

/** Marker of one visual. Filters out messages sent by other visuals or an old document. */
export const newVisualChannel = (): string => frame.newNativeChatVisualChannel()

/** Document for the iframe's srcdoc. isolated blocks external addresses and the visual's scripts. */
export const buildVisualDocument = (a: {
  html: string
  channel: string
  theme: VisualTheme
  isolated: boolean
}): string =>
  frame.buildNativeChatVisualDocument({
    html: a.html,
    channel: a.channel,
    theme: a.theme,
    allowExternalOrigins: !a.isolated,
  })

/** A message sent by the frame. Accepts nothing but height and links. The caller checks that the sending window is that frame. */
export function readVisualMessage(data: unknown, channel: string): VisualMessage | null {
  const m = frame.readNativeChatVisualFrameMessage(data, channel)
  return m?.kind === 'size' || m?.kind === 'open-link' ? m : null
}

export const visualThemeMessage = (theme: VisualTheme, channel: string): object =>
  frame.nativeChatVisualThemeMessage(theme, channel)

/** Clamps the height to 80–4000px and filters out changes that are too frequent or grow without end. */
export const createHeightGovernor = () => frame.createNativeChatVisualHeightGovernor()
