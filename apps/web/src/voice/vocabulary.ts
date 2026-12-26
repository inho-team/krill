import { ProjectTerms } from '@pitter/protocol'
import { spellingPass } from '@pitter/orca-client/dictation'

export const languages = ['auto', 'ko', 'en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'ru', 'ja', 'zh', 'yue'] as const
export type Vocabulary = { terms: ProjectTerms; language: (typeof languages)[number]; removeFillers: boolean }
const storageKey = (id: string) => 'pitter.voice.vocabulary.v1.' + id
export function vocabulary(id: string): Vocabulary {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey(id)) ?? 'null') as Vocabulary | null
    if (
      data &&
      languages.includes(data.language) &&
      typeof data.removeFillers === 'boolean' &&
      ProjectTerms.safeParse(data.terms).success
    )
      return data
  } catch {
    /* The device's dictation keeps working even if storage access is denied. */
  }
  return { terms: [], language: 'auto', removeFillers: false }
}
export function saveVocabulary(id: string, previous: Vocabulary, next: Vocabulary) {
  if (JSON.stringify(vocabulary(id)) !== JSON.stringify(previous)) return false
  localStorage.setItem(storageKey(id), JSON.stringify(next))
  return true
}
export function createSpellingPass(data: Vocabulary, host: ProjectTerms | undefined) {
  // If the device's dictionary cannot be read, project spellings are not overwritten.
  return spellingPass(host ? data.terms : [], host ?? [], data.language, data.removeFillers)
}
