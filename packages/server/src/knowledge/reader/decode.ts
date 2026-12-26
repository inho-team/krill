import { Unreadable } from './types.js'

const BOMS: [number[], string][] = [
  [[0xef, 0xbb, 0xbf], 'utf-8'],
  [[0xff, 0xfe], 'utf-16le'],
  [[0xfe, 0xff], 'utf-16be'],
]

/** Turns it into characters. Decides in the order byte order mark, the given charset, UTF-8, EUC-KR. Line breaks become `\n`. */
export function decode(bytes: Uint8Array, charset?: string): string {
  const bom = BOMS.find(([head]) => head.every((b, i) => bytes[i] === b))?.[1]
  const text = (bom ? tryDecode(bytes, bom) : undefined) ?? tryDecode(bytes, charset) ?? guess(bytes)
  // Something that is not a text file was added.
  if (text.includes('\0')) throw new Unreadable('broken')
  return text.replace(/\r\n?/g, '\n')
}

/** HTML may also state its charset in a meta near the start. */
export function decodeHtml(bytes: Uint8Array, charset?: string): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096))
  return decode(bytes, charset ?? /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1])
}

function tryDecode(bytes: Uint8Array, charset: string | undefined): string | undefined {
  if (!charset) return undefined
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    // If the name is unknown, decide by the next method.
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
