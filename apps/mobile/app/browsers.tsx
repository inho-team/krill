import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { sortSpaces } from '../src/state/spaces'
import { MyTabs } from '../src/ui/my-tabs'
import { Note, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { SpaceCard } from '../src/ui/space'
import { useMyTabs } from '../src/ui/use-my-tabs'

/** Collects my tabs on the computer and the browser spaces agents opened. */
export default function Browsers() {
  const { browser } = useConnection().lists
  const tabs = useMyTabs()
  const { reload } = tabs
  // After unlocking on the tab screen and coming back, the other tabs show too.
  useFocusEffect(useCallback(() => reload(), [reload]))
  const spaces = sortSpaces(browser?.spaces ?? [])
  return (
    <Screen back linked title={t('browser.title')}>
      {!browser ? (
        <Waiting />
      ) : !browser.available ? (
        <Note>{t('browser.unavailable')}</Note>
      ) : (
        <>
          <MyTabs tabs={tabs} />
          <SectionTitle>{t('mine.agents')}</SectionTitle>
          {spaces.length > 0 ? (
            <SpaceCard spaces={spaces} />
          ) : (
            <Note title={t('browser.empty')}>{t('browser.emptyHelp')}</Note>
          )}
        </>
      )}
    </Screen>
  )
}
