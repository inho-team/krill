import { Unreadable } from './types.js'

const BOMS: [number[], string][] = [
  [[0xef, 0xbb, 0xbf], 'utf-8'],
  [[0xff, 0xfe], 'utf-16le'],
  [[0xfe, 0xff], 'utf-16be'],
]

/** 글자로 바꾼다. 앞머리 표시, 알려 준 문자 집합, UTF-8, EUC-KR 순서로 정한다. 줄바꿈은 `\n`으로 맞춘다. */
export function decode(bytes: Uint8Array, charset?: string): string {
  const bom = BOMS.find(([head]) => head.every((b, i) => bytes[i] === b))?.[1]
  const text = (bom ? tryDecode(bytes, bom) : undefined) ?? tryDecode(bytes, charset) ?? guess(bytes)
  // 글 파일이 아닌 것을 넣었다.
  if (text.includes('\0')) throw new Unreadable('broken')
  return text.replace(/\r\n?/g, '\n')
}

/** HTML은 앞부분의 meta에도 문자 집합이 적혀 있다. */
export function decodeHtml(bytes: Uint8Array, charset?: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  return decode(bytes, charset ?? /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1])
}

function tryDecode(bytes: Uint8Array, charset: string | undefined): string | undefined {
  if (!charset) return undefined
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    // 모르는 이름이면 다음 방법으로 정한다.
    return undefined
  }
}

function guess(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('euc-kr').decode(bytes)
  }
}
