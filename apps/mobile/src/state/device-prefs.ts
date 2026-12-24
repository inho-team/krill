import { File, Paths } from 'expo-file-system'
import type { TerminalFont } from '../terminal/bridge'

const file = new File(Paths.document, 'prefs.json')
const SIZES: readonly unknown[] = [12, 13, 14]

/** 이 폰에서 고른 터미널 글자 크기. 읽지 못하면 기본값을 쓴다. */
export function terminalFont(): TerminalFont {
  try {
    const { terminalFont: n } = JSON.parse(file.textSync()) as { terminalFont?: unknown }
    if (SIZES.includes(n)) return n as TerminalFont
  } catch {
    // 아직 고르지 않았거나 파일이 깨졌다.
  }
  return 13
}

export function saveTerminalFont(n: TerminalFont): void {
  file.writeSync(JSON.stringify({ terminalFont: n }))
}
