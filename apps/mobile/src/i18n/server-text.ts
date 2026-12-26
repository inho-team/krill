import { koreanReviewLabel, koreanText } from '@pitter/protocol'

let shown: 'ko' | 'en' = 'en'
/** Sets the app's language. Apart from index.ts so that code without a screen can use this file. */
export const showServerTextIn = (lang: 'ko' | 'en'): void => {
  shown = lang
}
/** Text the server worded in English, in the app's language. Unknown text stays as it is. */
export function serverText<T extends string | undefined>(text: T): T {
  return (shown === 'ko' && text ? koreanText(text) : text) as T
}
/** An agent's reply. Only the label the server puts before it is translated. */
export const reviewReply = (text: string) => (shown === 'ko' ? koreanReviewLabel(text) : text)
