/** The file's line endings. CRLF only when every line uses CRLF; if mixed, \r stays as a character and is saved as is. */
export function lineBreakOf(text: string, setting: 'auto' | 'crlf' | 'lf' = 'auto', windows = false): '\r\n' | '\n' {
  if (!/[\r\n]/.test(text)) return setting === 'crlf' || (setting === 'auto' && windows) ? '\r\n' : '\n'
  return text.includes('\r\n') && !/(?<!\r)\n/.test(text) ? '\r\n' : '\n'
}

export function withFinalNewline(text: string, fallback: '\r\n' | '\n') {
  if (!text || text === '\uFEFF' || /[\r\n]$/.test(text)) return text
  const i = text.lastIndexOf('\n')
  return text + (i < 0 ? fallback : text[i - 1] === '\r' ? '\r\n' : '\n')
}

/** One indent step. Follows the first indented line. */
export function indentOf(text: string): string {
  const first = /^(\t| {2,8})\S/m.exec(text)?.[1]
  return first ?? '  '
}
