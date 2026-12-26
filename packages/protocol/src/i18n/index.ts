import { desktopKorean } from './desktop.js'
import { koreanLookup, type Row } from './lookup.js'
import { orcaKorean } from './orca.js'
import { protocolKorean } from './protocol.js'
import { serverKorean } from './server.js'

/** Every message the server words in English, with its Korean. Korean screens look messages up here. */
export const KOREAN_TEXT: Row[] = [...serverKorean, ...orcaKorean, ...desktopKorean, ...protocolKorean]

const lookup = koreanLookup(KOREAN_TEXT)

/**
 * The Korean for a message the server worded in English. Names, paths and numbers in it stay as they are, and text
 * that is not a known message, such as output from another program, is returned unchanged.
 */
export const koreanText = (text: string): string => lookup(text) ?? text

/** The label a review step puts on the first line of its reply. The reply itself is an agent's text and is left alone. */
export function koreanReviewLabel(text: string): string {
  return text
    .replace(/^\[Fix round (\d+) → ([^\n]*)\]\n/, (_, n: string, who: string) => `[수정 ${n}차 → ${who}]\n`)
    .replace(/^\[Re-review passed\]\n/, '[재검수 통과]\n')
}
