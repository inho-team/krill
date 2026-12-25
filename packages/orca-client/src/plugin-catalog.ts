export type PluginListing = {
  id: string
  description?: string
  categories: string[]
  name?: string
  version?: string
  minimumOrca?: string
  execution?: string
  types: string[]
}

export async function readListings(raw: unknown): Promise<PluginListing[]> {
  // @ts-ignore 고정된 Orca 소스를 묶은 산출물에는 타입 선언이 없다.
  const catalog = await import('../out/plugin-catalog.mjs')
  return catalog.readListings(raw)
}
