import type { BrowserPick } from '@pitter/protocol'

const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

/** 에이전트가 연 페이지에서 온 값이라 정해 둔 종류만 쓰고 나머지는 글자로만 넣는다. */
const TYPES = new Set(['date', 'time', 'month', 'week', 'datetime-local', 'color'])

/** 날짜·시각·색을 고르는 글 칸 하나만 든 페이지. 바뀐 값을 앱에 알린다. */
export function pickerPage(
  p: Extract<BrowserPick, { kind: 'input' }>,
  look: { background: string; text: string; line: string },
): string {
  const type = TYPES.has(p.input) ? p.input : 'text'
  const limit = (name: 'min' | 'max') => (p[name] ? ` ${name}="${attr(p[name])}"` : '')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>html,body{margin:0;background:transparent}input{display:block;box-sizing:border-box;width:100%;max-width:100%;margin:0;height:48px;padding:0 12px;border-radius:10px;border:1px solid ${look.line};background:${look.background};color:${look.text};font:16px -apple-system,sans-serif;color-scheme:light dark}input:not([type=color]){-webkit-appearance:none;appearance:none;text-align:left}input::-webkit-date-and-time-value{text-align:left;line-height:46px}</style></head>
<body><input id="v" type="${type}" value="${attr(p.value)}"${limit('min')}${limit('max')}>
<script>var v=document.getElementById('v');var tell=function(){window.ReactNativeWebView.postMessage(JSON.stringify({value:v.value}))};v.addEventListener('input',tell);v.addEventListener('change',tell)</script></body></html>`
}

/** 페이지가 알린 값. 모양이 다르면 버린다. 서버는 100자까지 받는다. */
export function pickerAnswer(data: string): string | undefined {
  try {
    const { value } = JSON.parse(data) as { value?: unknown }
    return typeof value === 'string' && value.length <= 100 ? value : undefined
  } catch {
    return undefined
  }
}
