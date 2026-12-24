import { getLocales } from 'expo-localization'
import { translator } from './text'

/** 앱 언어는 시스템 언어를 따른다. 한국어가 아니면 영어다. */
export const t = translator(getLocales()[0]?.languageCode === 'ko' ? 'ko' : 'en')
export { ago, type TextKey } from './text'
