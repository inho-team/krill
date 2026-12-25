import { DEFAULT_SKIN, isSkin, type Skin } from '@pitter/protocol'
import { File, Paths } from 'expo-file-system'
import type { TerminalFont } from '../terminal/bridge'

const file = new File(Paths.document, 'prefs.json')
const SIZES: readonly unknown[] = [12, 13, 14]
export type CodeFont = TerminalFont

type Prefs = {
  terminalFont?: unknown
  codeFont?: unknown
  codeWrap?: unknown
  appLock?: unknown
  push?: unknown
  skin?: unknown
  knowledgeTold?: unknown
}
/** 이 폰에서 고른 값. 읽지 못하면 기본값을 쓴다. */
const read = (): Prefs => {
  try {
    const v: unknown = JSON.parse(file.textSync())
    return typeof v === 'object' && v !== null ? v : {}
  } catch {
    // 아직 고르지 않았거나 파일이 깨졌다.
    return {}
  }
}
const save = (p: Prefs) => file.writeSync(JSON.stringify({ ...read(), ...p }))
const font = (n: unknown): TerminalFont => (SIZES.includes(n) ? (n as TerminalFont) : 13)

export const terminalFont = () => font(read().terminalFont)
export const saveTerminalFont = (n: TerminalFont) => save({ terminalFont: n })
/** 코드 글자 크기는 터미널과 따로 고른다. */
export const codeFont = () => font(read().codeFont)
export const saveCodeFont = (n: CodeFont) => save({ codeFont: n })
/** 긴 줄을 옆으로 밀지 않고 줄을 바꿔 보인다. */
export const codeWrap = () => read().codeWrap === true
export const saveCodeWrap = (on: boolean) => save({ codeWrap: on })
/** 앱을 열 때 폰의 얼굴·지문·암호를 묻는다. */
export const appLockOn = () => read().appLock === true
export const saveAppLock = (on: boolean) => save({ appLock: on })
/** 이 폰에서 알림을 켰다. 켜 두면 연결할 때마다 등록을 새로 보낸다. */
export const pushOn = () => read().push === true
export const savePushOn = (on: boolean) => save({ push: on })
/** 이 폰의 스킨. 밝기처럼 컴퓨터의 설정과 따로 둔다. 고르지 않았거나 모르는 값이면 기본 스킨이다. */
export const savedSkin = (): Skin => {
  const v = read().skin
  return isSkin(v) ? v : DEFAULT_SKIN
}
export const saveSkin = (v: Skin) => save({ skin: v })
/** 지식에서 물을 때 Claude로 보내는 내용을 알렸다. 이 폰에서 한 번만 알린다. */
export const knowledgeTold = () => read().knowledgeTold === true
export const saveKnowledgeTold = () => save({ knowledgeTold: true })
