import { getLocales } from 'expo-localization'
import { showServerTextIn } from './server-text'
import { translator } from './text'

/** 앱 언어는 시스템 언어를 따른다. 한국어가 아니면 영어다. */
export const lang: 'ko' | 'en' = getLocales()[0]?.languageCode === 'ko' ? 'ko' : 'en'
export const t = translator(lang)
showServerTextIn(lang)
export { reviewReply, serverText } from './server-text'
export { ago, asking, josa, type TextKey } from './text'
