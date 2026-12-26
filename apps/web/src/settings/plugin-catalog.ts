import { readListings } from '@pitter/orca-client/plugin-catalog'
import type { PluginPage } from '@pitter/protocol'

export type CatalogSource = PluginPage['catalogs'][number]
const limit = 4 * 1024 * 1024

// Reads only public GitHub repositories directly from the browser. Never uses a repository address or a URL inside the JSON as a request target.
export function publicCatalogBase({ url, ref }: CatalogSource) {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+)\/([a-z0-9._-]+?)(?:\.git)?\/?$/i.exec(
      url,
    )
  if (!match || !ref || ref.length > 256) return
  const parts = [match[1]!, match[2]!, ...ref.split('/')]
  if (parts.some((s) => s === '.' || s === '..' || !s || /[\\?#%\p{Cc}]/u.test(s))) return
  return 'https://raw.githubusercontent.com/' + parts.map(encodeURIComponent).join('/') + '/'
}

async function boundedJson(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) throw Error()
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0,
    text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > limit) throw Error()
      text += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode()) as unknown
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function fetchListings(source: CatalogSource, signal: AbortSignal) {
  const base = publicCatalogBase(source)
  if (!base) throw Error()
  const get = (file: string) =>
    fetch(base + file, {
      signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    })
  let response = await get('orca-catalog.json')
  if (response.status === 404) response = await get('orca-marketplace.json')
  return readListings(await boundedJson(response))
}
export async function fileListings(file: File) {
  if (file.size > limit) throw Error()
  return readListings(JSON.parse(await file.text()))
}

export async function fetchRevocations(signal: AbortSignal) {
  return boundedJson(
    await fetch('https://orca.dev/plugins/kill-list.json', {
      signal,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    }),
  )
}
