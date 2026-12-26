import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { en, type MessageKey } from './en.js'
import { ko } from './ko.js'
import { showServerTextIn } from './server-text.js'

export { reviewReply, serverText, videoText } from './server-text.js'

export type Lang = 'en' | 'ko'
export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

const tables: Record<Lang, Record<MessageKey, string>> = { en, ko }

export function pickDefaultLanguage(osLanguage: string | undefined): Lang {
  return osLanguage?.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}

export function translator(lang: Lang): Translate {
  const table = tables[lang]
  return (key, vars) => table[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name] ?? `{${name}}`))
}

const I18nContext = createContext<{ lang: Lang; t: Translate }>({ lang: 'en', t: translator('en') })

export function I18nProvider({ lang, children }: { lang: Lang; children: ReactNode }) {
  const value = useMemo(() => {
    // Before the children draw, so that their first text is already in this language.
    showServerTextIn(lang)
    return { lang, t: translator(lang) }
  }, [lang])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = () => useContext(I18nContext)
