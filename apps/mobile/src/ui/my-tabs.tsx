import type { BrowserMine, BrowserPage } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { pageLabel } from '../state/browser'
import { isOpen } from '../state/layout'
import { isBlank, placeOf, tabProblem, tabRows } from '../state/my-tabs'
import { useGo, useOpened } from './columns'
import { PinForm, Problem, UnlockCard } from './knowledge-parts'
import { Button, Card, Note, Row, SectionTitle, StatusLabel, Waiting } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'
import { useMyTabsApi, type useMyTabs } from './use-my-tabs'
import { useWork } from './use-work'

const tabHref = (id: string) => ({ pathname: '/tab/[id]' as const, params: { id } })

export const tabName = (p: BrowserPage) => (isBlank(p) && !p.doc ? t('mine.blank') : pageLabel(p))

/** My browser tabs on the computer. They open signed-in sites, so they show only with the admin lock open. */
export function MyTabs({ tabs }: { tabs: ReturnType<typeof useMyTabs> }) {
  const { data, problem, reload } = tabs
  const connected = useConnection().phase.kind === 'connected'
  const api = useMyTabsApi()
  const go = useGo()
  const act = useWork((e) => tabProblem(t, e))
  const [unlocking, setUnlocking] = useState(false)
  if (!data) return problem ? <Problem>{problem}</Problem> : <Waiting />
  if (!data.available) return null
  const start = (make: (token: string) => Promise<BrowserPage | null>) =>
    act.admin(async (token) => {
      const page = await make(token)
      if (page) go(tabHref(page.id))
    })
  return (
    <View style={{ gap: SIZES['space.3'] }}>
      <SectionTitle>{t('mine.title')}</SectionTitle>
      <Rows data={data} />
      {data.locked && unlocking && (
        <PinForm
          onOpen={() => {
            setUnlocking(false)
            reload()
          }}
          onCancel={() => setUnlocking(false)}
        />
      )}
      {data.locked && !unlocking && (
        <Note action={<Button label={t('mine.unlock')} disabled={!connected} onPress={() => setUnlocking(true)} />}>
          {t('mine.lockedHelp')}
        </Note>
      )}
      <UnlockCard act={act} />
      {!data.locked && !act.locked && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          <Button
            kind="primary"
            label={t('mine.new')}
            busy={act.busy}
            disabled={!connected || !api}
            onPress={() => start((token) => api!.open(token, 'about:blank'))}
          />
          <Button
            label={t('mine.reopen')}
            disabled={!connected || !api || act.busy}
            onPress={() => start((token) => api!.reopen(token))}
          />
        </View>
      )}
      <Problem>{act.problem || problem || ''}</Problem>
    </View>
  )
}

function Rows({ data }: { data: BrowserMine }) {
  const go = useGo()
  const opened = useOpened()
  const rows = tabRows(data)
  if (!rows.length) return data.locked ? null : <Text color="muted">{t('mine.empty')}</Text>
  return (
    <Card>
      {rows.map(({ page, here, elsewhere }, i) => {
        const state = here ? t('mine.here') : elsewhere ? t('mine.elsewhere') : ''
        const place = placeOf(page)
        const name = tabName(page)
        return (
          <Row
            key={page.id}
            first={i === 0}
            on={isOpen(opened, 'tab/[id]', { id: page.id })}
            label={[name, place, state].filter(Boolean).join(', ')}
            onPress={() => go(tabHref(page.id))}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text kind="row-title" color="strong" numberOfLines={1}>
                {name}
              </Text>
              {place !== '' && place !== name && (
                <Text kind="caption" color="muted" numberOfLines={1}>
                  {place}
                </Text>
              )}
            </View>
            {state !== '' && <StatusLabel status="work" text={state} />}
          </Row>
        )
      })}
    </Card>
  )
}

/** If there is only one screen to close, go to the list. */
export const leaveTab = () => (router.canGoBack() ? router.back() : router.replace('/browsers'))
