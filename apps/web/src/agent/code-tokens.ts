import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { highlightTree, tagHighlighter, tags } from '@lezer/highlight'

const colors = tagHighlighter([
  { tag: [tags.keyword, tags.modifier, tags.bool, tags.null], class: 'keyword' },
  { tag: tags.controlKeyword, class: 'control' },
  { tag: [tags.string, tags.regexp], class: 'string' },
  { tag: tags.number, class: 'number' },
  { tag: tags.comment, class: 'comment' },
  { tag: [tags.typeName, tags.className], class: 'type' },
  { tag: [tags.variableName, tags.propertyName, tags.attributeName], class: 'name' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], class: 'call' },
])

export async function codeTokens(language: string, text: string) {
  const description = LanguageDescription.matchLanguageName(languages, language, false)
  if (!description) return []
  const support = await description.load()
  const tokens: { from: number; to: number; kind: string }[] = []
  highlightTree(support.language.parser.parse(text), colors, (from, to, kind) => {
    tokens.push({ from, to, kind })
  })
  return tokens
}
