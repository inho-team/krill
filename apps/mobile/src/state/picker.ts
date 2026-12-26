import type { BrowserPick } from '@pitter/protocol'

const attr = (s: string) => s.replace(/[&"<>]/g, (c) => ({ '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;' })[c]!)

/** The value comes from a page an agent opened, so use only the fixed types and insert the rest as text only. */
const TYPES = new Set(['date', 'time', 'month', 'week', 'datetime-local', 'color'])

/** A page with a single input for picking a date, time or color. It reports changed values to the app. */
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

/** A value the page reported. Dropped if the shape differs. The server takes up to 100 characters. */
export function pickerAnswer(data: string): string | undefined {
  try {
    const { value } = JSON.parse(data) as { value?: unknown }
    return typeof value === 'string' && value.length <= 100 ? value : undefined
  } catch {
    return undefined
  }
}
