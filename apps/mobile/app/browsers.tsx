import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { sortSpaces } from '../src/state/spaces'
import { MyTabs } from '../src/ui/my-tabs'
import { Note, Screen, SectionTitle, Waiting } from '../src/ui/parts'
import { SpaceCard } from '../src/ui/space'
import { useMyTabs } from '../src/ui/use-my-tabs'

/** 컴퓨터의 내 탭과, 에이전트가 연 브라우저 공간을 모은다. */
export default function Browsers() {
  const { browser } = useConnection().lists
  const tabs = useMyTabs()
  const { reload } = tabs
  // 탭 화면에서 잠금을 풀고 돌아오면 나머지 탭도 보인다.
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
