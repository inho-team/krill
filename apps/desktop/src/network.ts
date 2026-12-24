import { readFileSync, renameSync, writeFileSync } from 'node:fs'
type Network = { electronHttp1CompatibilityMode: boolean; httpProxyUrl: string; httpProxyBypassRules: string }
const defaults: Network = { electronHttp1CompatibilityMode: false, httpProxyUrl: '', httpProxyBypassRules: '' }
export function parseNetwork(value: unknown): Network | null {
  if (!value || typeof value !== 'object') return null
  const { electronHttp1CompatibilityMode, httpProxyUrl, httpProxyBypassRules } = value as Partial<Network>
  if (
    typeof electronHttp1CompatibilityMode !== 'boolean' ||
    typeof httpProxyUrl !== 'string' ||
    typeof httpProxyBypassRules !== 'string' ||
    httpProxyUrl.length > 512 ||
    httpProxyBypassRules.length > 2048
  )
    return null
  let proxy = ''
  if (httpProxyUrl.trim()) {
    try {
      const input = httpProxyUrl.trim()
      if (!/^(https?|socks5):\/\/[^\s/@?#\\]+\/?$/i.test(input)) return null
      const url = new URL(input)
      if (!/^([a-z0-9._-]+|\[[a-f0-9:]+\])$/i.test(url.hostname) || url.username || url.password || url.port === '0')
        return null
      proxy = url.protocol + '//' + url.host
    } catch {
      return null
    }
  }
  const rules = httpProxyBypassRules.split(/[;,\s]+/).filter(Boolean)
  if (rules.some((rule) => !/^([*a-z0-9._-]+|\[[a-f0-9:]+\])(:\d{1,5})?$/i.test(rule))) return null
  return { electronHttp1CompatibilityMode, httpProxyUrl: proxy, httpProxyBypassRules: rules.join(';') }
}
export function desktopNetwork(file: string, commandLine: { appendSwitch(name: string, value?: string): void }) {
  function read() {
    try {
      return parseNetwork(JSON.parse(readFileSync(file, 'utf8'))) ?? defaults
    } catch {
      return defaults
    }
  }
  const initial = read()
  if (initial.electronHttp1CompatibilityMode) commandLine.appendSwitch('disable-http2')
  if (initial.httpProxyUrl) {
    commandLine.appendSwitch('proxy-server', initial.httpProxyUrl)
    commandLine.appendSwitch(
      'proxy-bypass-list',
      ['localhost', '127.0.0.1', '[::1]', initial.httpProxyBypassRules].filter(Boolean).join(';'),
    )
  }
  const get = () => {
    const settings = read()
    return { settings, restart: JSON.stringify(settings) !== JSON.stringify(initial) }
  }
  return {
    get,
    save(value: unknown) {
      const settings = parseNetwork(value)
      if (!settings) return null
      writeFileSync(file + '.tmp', JSON.stringify(settings), { mode: 0o600 })
      renameSync(file + '.tmp', file)
      return get()
    },
  }
}
