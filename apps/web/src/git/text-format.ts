/** 파일의 줄바꿈. 모든 줄이 CRLF일 때만 CRLF로 보고, 섞여 있으면 \r을 글자로 남겨 그대로 저장한다. */
export const lineBreakOf = (text: string): '\r\n' | '\n' =>
  text.includes('\r\n') && !/(?<!\r)\n/.test(text) ? '\r\n' : '\n'

/** 들여쓰기 한 칸. 처음 들여 쓴 줄을 따른다. */
export function indentOf(text: string): string {
  const first = /^(\t| {2,8})\S/m.exec(text)?.[1]
  return first ?? '  '
}
