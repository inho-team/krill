import { desktopKorean } from './desktop.js'
import { koreanLookup, type Row } from './lookup.js'
import { orcaKorean } from './orca.js'
import { protocolKorean } from './protocol.js'
import { serverKorean } from './server.js'
import { videoEngineKorean } from './video-engine.js'

/** Every message the server words in English, with its Korean. Korean screens look messages up here. */
export const KOREAN_TEXT: Row[] = [...serverKorean, ...orcaKorean, ...desktopKorean, ...protocolKorean]

const lookup = koreanLookup(KOREAN_TEXT)

/** What the video engine says. Kept apart, because short ones such as `error: {0}` also fit other programs. */
export const KOREAN_VIDEO_TEXT = videoEngineKorean
// The engine puts the place in front: `scenes[3].body: …`, `parts[2] …`.
const prefixes = [/^([^:\n]{1,80}: )(.+)$/, /^([\w.]{1,40}\[\d+\] )(.+)$/]
const engine = koreanLookup(KOREAN_VIDEO_TEXT, { prefixes })
const surelyEngine = koreanLookup(KOREAN_VIDEO_TEXT, { prefixes, strict: true })

/** The engine reports one problem per line. */
function byLine(text: string, find: (line: string) => string | undefined, sure: boolean): string | undefined {
  const lines = text.split('\n')
  const ko = lines.map((l) => {
    const said = find(l.trim())
    return said && l.slice(0, l.length - l.trimStart().length) + said
  })
  const known = sure ? ko[0] || ko.at(-1) : ko.some(Boolean)
  return known ? ko.map((l, i) => l ?? lines[i]).join('\n') : undefined
}

/**
 * The Korean for a message the server worded in English. Names, paths and numbers in it stay as they are, and text
 * that is not a known message, such as output from another program, is returned unchanged.
 */
export const koreanText = (text: string): string => lookup(text) ?? byLine(text, surelyEngine, true) ?? text

/** The same for a place that only shows what the video engine or its server part said. */
export const koreanVideoText = (text: string): string => lookup(text) ?? byLine(text, engine, false) ?? text

/** The label a review step puts on the first line of its reply. The reply itself is an agent's text and is left alone. */
export function koreanReviewLabel(text: string): string {
  return text
    .replace(/^\[Fix round (\d+) → ([^\n]*)\]\n/, (_, n: string, who: string) => `[수정 ${n}차 → ${who}]\n`)
    .replace(/^\[Re-review passed\]\n/, '[재검수 통과]\n')
}
