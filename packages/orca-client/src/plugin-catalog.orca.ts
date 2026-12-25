import { pluginCatalogSchema } from '../../../docs/references/orca/src/shared/plugins/catalog/plugin-catalog'
import {
  pluginMarketplaceSchema,
  isMarketplaceListingSupported,
} from '../../../docs/references/orca/src/shared/plugins/catalog/plugin-marketplace'

// 미리보기는 출처나 승인을 대신하지 않는다. 설치할 때는 기기가 ID를 직접 확인한다.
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
        types: release?.types ?? [],
      }
    })
}
