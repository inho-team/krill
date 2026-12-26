/** Name to upload to a device. Removes folders, control characters and double quotes that break reference notation, and shortens long names while keeping the extension. */
export function safeName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const name = (raw.split(/[\\/]/).at(-1) ?? '').replace(/[\u0000-\u001f\u007f"]/g, '').trim()
  if (!name || name === '.' || name === '..') return 'file'
  const ext = /\.[^.]{1,16}$/.exec(name)?.[0] ?? ''
  let stem = name.slice(0, name.length - ext.length)
  while (Buffer.byteLength(stem + ext) > 200) stem = [...stem].slice(0, -1).join('')
  return stem + ext
}
