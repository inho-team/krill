/** 기기에 올릴 이름. 폴더와 제어 문자, 참조 표기를 깨는 큰따옴표를 빼고, 긴 이름은 확장자를 남기고 줄인다. */
export function safeName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const name = (raw.split(/[\\/]/).at(-1) ?? '').replace(/[\u0000-\u001f\u007f"]/g, '').trim()
  if (!name || name === '.' || name === '..') return 'file'
  const ext = /\.[^.]{1,16}$/.exec(name)?.[0] ?? ''
  let stem = name.slice(0, name.length - ext.length)
  while (Buffer.byteLength(stem + ext) > 200) stem = [...stem].slice(0, -1).join('')
  return stem + ext
}
