import { SshFields } from '@pitter/protocol'

export function parseSshAddress(value: string) {
  const raw = value.trim()
  if (!raw) return
  if (/^ssh:\/\//i.test(raw)) {
    try {
      const url = new URL(raw)
      if (url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')) return
      return {
        host: url.hostname.replace(/^\[|\]$/g, ''),
        username: decodeURIComponent(url.username),
        port: url.port ? Number(url.port) : 22,
      }
    } catch {
      return
    }
  }
  const match = /^(?:([^\s:@]+)@)?(?:\[([^\]]+)\]|([^\s:@]+))(?::(\d+))?$/.exec(raw)
  if (!match) {
    if (!raw.includes('@') && raw.includes(':') && URL.canParse('ssh://[' + raw + ']'))
      return { host: raw, username: '', port: 22 }
    return
  }
  return { host: match[2] ?? match[3]!, username: match[1] ?? '', port: match[4] ? Number(match[4]) : 22 }
}
export function sshPayload(fields: SshFields) {
  const parsed = parseSshAddress(fields.host)
  if (!parsed || parsed.port < 1 || parsed.port > 65535) return
  const host = parsed.host
  const username = fields.username.trim() || parsed.username
  const port = fields.port === 22 ? parsed.port : fields.port
  const configHost = fields.configHost?.trim() || host
  const endpoint = port === 22 ? host : (host.includes(':') ? '[' + host + ']' : host) + ':' + port
  const label =
    fields.label.trim() ||
    (configHost !== host
      ? username
        ? username + '@' + host
        : configHost
      : (username ? username + '@' : '') + endpoint)
  const result = SshFields.safeParse({ ...fields, host, username, port, configHost, label })
  return result.success ? result.data : undefined
}
