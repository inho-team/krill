import { pluginCatalogSchema } from '../../../docs/references/orca/src/shared/plugins/catalog/plugin-catalog'
import {
  pluginMarketplaceSchema,
  isMarketplaceListingSupported,
} from '../../../docs/references/orca/src/shared/plugins/catalog/plugin-marketplace'

// A preview does not replace the source or the approval. The device checks the ID itself when installing.
export function readListings(raw: unknown) {
  const catalog =
    raw && typeof raw === 'object' && 'catalogVersion' in raw
      ? pluginCatalogSchema.parse(raw)
      : pluginMarketplaceSchema.parse(raw)
  return catalog.plugins
    .filter((p) => isMarketplaceListingSupported(p.categories))
    .map((p) => {
      const release = 'releases' in p ? p.releases[0] : undefined
      return {
        id: p.id,
        description: p.description,
        categories: p.categories,
        name: release?.name,
        version: release?.version,
        minimumOrca: release?.minimumOrca,
        execution: release?.execution,
        fileTypes: release?.fileTypes ?? [],
        editorFileTypes: release?.editorFileTypes ?? [],
        types: release?.types ?? [],
      }
    })
}

import {
  pluginKillListSchema,
  isPluginKillListTooFarInFuture,
} from '../../../docs/references/orca/src/shared/plugins/catalog/plugin-kill-list'
export {
  fileTypeOfPath,
  normalizePluginFileTypeSuggestionSettings,
} from '../../../docs/references/orca/src/shared/plugins/contributions/plugin-file-type'

export function blockedKeys(raw: unknown) {
  const list = pluginKillListSchema.parse(raw)
  if (isPluginKillListTooFarInFuture(list)) throw Error('Invalid revocation date')
  return list.plugins.map((p) => p.pluginKey)
}
