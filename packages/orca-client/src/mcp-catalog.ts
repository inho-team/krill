// @ts-ignore 고정된 Orca 소스를 묶은 산출물에는 타입 선언이 없다.
import * as bundle from '../out/mcp-catalog.mjs'

export type McpCategory = 'coding' | 'chat' | 'monitoring' | 'docs' | 'more'
export type CatalogEntry = {
  id: string
  name: string
  line: string
  category: McpCategory
  url: string
  signIn: 'browser' | 'none'
  variable?: { default: string; key: string; label: string } & (
    { choices: readonly { name: string; place: string; value: string }[] } | { placeholder: string; hint: string }
  )
  headers?: readonly { key: string; value: string }[]
}
export const mcpCatalog: readonly CatalogEntry[] = bundle.MCP_SERVER_CATALOG
export const mcpCategories: readonly McpCategory[] = bundle.MCP_SERVER_CATALOG_CATEGORIES
export function mcpCatalogUrl(entry: CatalogEntry, value = ''): string | null {
  const v = entry.variable
  if (!v) return value ? null : entry.url
  if ('choices' in v) {
    if (value && !v.choices.some((c) => c.value === value)) return null
  } else {
    const host: string | null = bundle.botMcpAppHost(value)
    if (host === null) return null
    value = host
  }
  return bundle.botMcpAppUrl(entry, value)
}
// 목록에는 서버의 실제 주소, 실행 명령, 인증 정보 대신 일치한 항목의 ID만 보낸다.
export function mcpCatalogId(server: { name: string; transport: string; detail?: string }) {
  const url = server.transport === 'http' ? server.detail : undefined
  return mcpCatalog.find(
    (e) =>
      e.id === server.name ||
      (!!url &&
        (e.variable ? bundle.botMcpAppUrlPlace(e, url) !== null : e.url.replace(/\/$/, '') === url.replace(/\/$/, ''))),
  )?.id
}
