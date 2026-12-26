export type PluginListing = {
  id: string
  description?: string
  categories: string[]
  name?: string
  version?: string
  minimumOrca?: string
  execution?: string
  fileTypes: string[]
  editorFileTypes: string[]
  types: string[]
}

export async function readListings(raw: unknown): Promise<PluginListing[]> {
  // @ts-ignore The bundle built from the pinned Orca source has no type declarations.
  const catalog = await import('../out/plugin-catalog.mjs')
  return catalog.readListings(raw)
}

export type SuggestionOptions = { pluginFileTypeSuggestions?: boolean; pluginDismissedFileTypes?: string[] }

export async function suggestionRules(): Promise<{
  fileTypeOfPath(path: string): string | null
  normalizePluginFileTypeSuggestionSettings(input: Record<string, unknown>): SuggestionOptions
  blockedKeys(raw: unknown): string[]
}> {
  // @ts-ignore The bundle built from the pinned Orca source has no type declarations.
  return import('../out/plugin-catalog.mjs')
}
