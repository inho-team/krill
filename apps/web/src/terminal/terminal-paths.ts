const IMAGE = /\.(png|jpe?g|gif|webp|bmp|heic|heif|tiff?|svg)$/i
// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const ONE_CONTROL = new RegExp(CONTROL, 'g')

const isWindows = (path: string) => /^[A-Za-z]:[\\/]|^\\\\/.test(path)

/** 경로를 받는 셸에 맞게 감싼다. 제어 문자가 그대로 들어가면 Enter나 ^C로 읽히므로 풀어 쓴다. */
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
 * 끌어 놓거나 붙인 파일의 경로를 터미널에 넣을 글로 바꾼다. 에이전트 CLI는 묶어 붙인(bracketed) 그림 경로를
 * 그림 첨부로 알아본다. orca의 terminal-drop-path-writer와 같은 규칙이다.
 */
export function pathInput(paths: string[], bracketed: boolean): string {
  return paths
    .map((path) => {
      if (bracketed && IMAGE.test(path) && !CONTROL.test(path)) {
        // 작은따옴표로 감싸면 따옴표까지 경로로 읽는 CLI가 있어 역슬래시로 푼다.
        const text = isWindows(path) ? quoted(path) : path.replace(/[^\w./@:\-\u0080-\uffff]/g, '\\$&')
        return `\x1b[200~${text}\x1b[201~ `
      }
      const text = quoted(path)
      return text === undefined ? '' : `${text} `
    })
    .join('')
}

/** 셸이 OSC 7로 알린 현재 폴더(`file://기기/경로`). Windows 경로는 앞의 `/`를 뗀다. */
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
