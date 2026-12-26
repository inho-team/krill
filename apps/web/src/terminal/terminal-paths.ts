const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?|svg)$/i
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const ONE_CONTROL = new RegExp(CONTROL, 'g')

const isWindows = (path: string) => /^[A-Za-z]:[\\/]|^\\\\/.test(path)

/** Quotes a path for the receiving shell. Raw control characters would be read as Enter or ^C, so they are escaped. */
function quoted(path: string): string | undefined {
  if (isWindows(path)) {
    if (CONTROL.test(path)) return
    return /^[\w./@:\\-]+$/.test(path) ? path : `"${path}"`
  }
  if (CONTROL.test(path))
    return `$'${path
      .replace(/[\\']/g, '\\$&')
      .replace(ONE_CONTROL, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)}'`
  return /^[\w./@:=+,-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`
}

/**
 * Turns the paths of dropped or pasted files into text for the terminal. Agent CLIs recognize bracketed-pasted image paths
 * as image attachments. Same rules as orca's terminal-drop-path-writer.
 */
export function pathInput(paths: string[], bracketed: boolean): string {
  return paths
    .map((path) => {
      if (bracketed && IMAGE.test(path) && !CONTROL.test(path)) {
        // Some CLIs read single quotes as part of the path, so backslashes are used instead.
        const text = isWindows(path) ? quoted(path) : path.replace(/[^\w./@:\-\u0080-\uffff]/g, '\\$&')
        return `\x1b[200~${text}\x1b[201~ `
      }
      const text = quoted(path)
      return text === undefined ? '' : `${text} `
    })
    .join('')
}

/** The current folder reported by the shell through OSC 7 (`file://device/path`). The leading `/` is removed from Windows paths. */
export function cwdFromUri(uri: string): string | undefined {
  const url = uri.startsWith('file://') ? URL.parse(uri) : null
  if (!url) return undefined
  try {
    const path = decodeURIComponent(url.pathname)
    return /^\/[A-Za-z]:/.test(path) ? path.slice(1).replaceAll('/', '\\') : path
  } catch {
    return undefined
  }
}
