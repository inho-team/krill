import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { sortSpaces } from '../src/state/spaces'
import { Note, Screen, Waiting } from '../src/ui/parts'
import { SpaceCard } from '../src/ui/space'

/** 에이전트가 연 브라우저 공간을 모두 모은다. */
export default function Browsers() {
  const { browser } = useConnection().lists
  const spaces = sortSpaces(browser?.spaces ?? [])
  return (
    <Screen back linked title={t('browser.title')}>
      {!browser ? (
        <Waiting />
      ) : spaces.length > 0 ? (
        <SpaceCard spaces={spaces} />
      ) : browser.available ? (
        <Note title={t('browser.empty')}>{t('browser.emptyHelp')}</Note>
      ) : (
        <Note>{t('browser.unavailable')}</Note>
      )}
    </Screen>
  )
}
