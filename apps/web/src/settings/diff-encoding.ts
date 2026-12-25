import { diffEncodings } from '@pitter/protocol'
export function encodingName(id: string) {
  switch (id) {
    case 'cp950':
      return 'Big5 (CP950)'
    case 'big5hkscs':
      return 'Big5-HKSCS'
    case 'shiftjis':
      return 'Shift JIS'
    case 'macroman':
      return 'Mac Roman'
  }
  return id
    .toUpperCase()
    .replace(/^UTF/, 'UTF-')
    .replace(/^ISO8859/, 'ISO-8859-')
    .replace(/^WINDOWS/, 'Windows-')
    .replace(/^EUC/, 'EUC-')
    .replace(/^KOI8/, 'KOI8-')
}
export const encodingKeywords = ['charset', '문자 집합', ...diffEncodings, ...diffEncodings.map(encodingName)].join(' ')
