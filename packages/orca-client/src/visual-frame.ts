// 채팅 그림을 격리된 틀에 띄우는 데 필요한 것. 브라우저에서 돈다(@pitter/orca-client/visual-frame).
// 틀 안에서 도는 코드와 메시지 이름은 orca의 것이고, 화면은 여기 있는 이름만 안다.
// @ts-ignore 묶음은 빌드 산출물이라 타입 선언이 없다.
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

/** 그림 하나의 표시. 다른 그림이나 옛 문서가 보낸 메시지를 가려낸다. */
export const newVisualChannel = (): string => frame.newNativeChatVisualChannel()

/** iframe의 srcdoc에 넣을 문서. isolated면 외부 주소와 그림의 스크립트를 막는다. */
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

/** 틀이 보낸 메시지. 높이와 링크 말고는 받지 않는다. 보낸 창이 그 틀인지는 부르는 쪽이 확인한다. */
export function readVisualMessage(data: unknown, channel: string): VisualMessage | null {
  const m = frame.readNativeChatVisualFrameMessage(data, channel)
  return m?.kind === 'size' || m?.kind === 'open-link' ? m : null
}

export const visualThemeMessage = (theme: VisualTheme, channel: string): object =>
  frame.nativeChatVisualThemeMessage(theme, channel)

/** 높이를 80~4000px로 맞추고, 너무 잦거나 끝없이 커지는 변화를 거른다. */
export const createHeightGovernor = () => frame.createNativeChatVisualHeightGovernor()
