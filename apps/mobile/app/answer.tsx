import { router, useLocalSearchParams } from 'expo-router'
import { useLayoutEffect, useState } from 'react'
import { View } from 'react-native'
import { useAsks, useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { gate } from '../src/state/press'
import { askKey, nextAsk } from '../src/state/talk'
import { whoIs } from '../src/state/views'
import { assistantName } from '../src/ui/names'
import { AskCard } from '../src/ui/ask'
import { Button, Note, openSession, Screen } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'

/** Shows the things to answer one at a time. Once one is resolved, it moves to the next. */
export default function Answer() {
  const { first } = useLocalSearchParams<{ first?: string }>()
  const { lists } = useConnection()
  const asks = useAsks() ?? []
  const [later, setLater] = useState<string[]>([])
  const [pinned, setPinned] = useState(first)
  const ask = nextAsk(asks, later, pinned)
  const key = ask && askKey(ask)
  // Keep the question being viewed even if a new one appears before it.
  if (key !== undefined && key !== pinned) setPinned(key)
  // Ignore presses right after opening and right after moving to the next question.
  useLayoutEffect(() => gate.changed(), [key, ask?.item.revision])

  if (!ask || !key)
    return (
      <Screen sheet title={t('ask.title')}>
        <Note title={t('ask.none')} action={<Button label={t('common.close')} onPress={() => router.back()} />}>
          {t('ask.noneHelp')}
        </Note>
      </Screen>
    )
  const who = whoIs(lists, ask)
  return (
    <Screen
      sheet
      linked
      title={who.assistant ? assistantName(lists) : who.name}
      subtitle={[who.host, who.branch].filter(Boolean).join(' · ')}
    >
      <View style={{ gap: SIZES['space.4'] }}>
        {asks.length > 1 && (
          <Text kind="support" color="need" accessibilityLiveRegion="polite">
            {t('ask.count', { n: asks.length })}
          </Text>
        )}
        <AskCard key={key} session={ask} item={ask.item} />
        <View style={{ gap: SIZES['space.2'], marginTop: SIZES['space.4'] }}>
          {asks.length > 1 && (
            <Button
              label={t('ask.later')}
              onPress={() => {
                if (!gate.tap()) return
                setPinned(undefined)
                setLater([...later.filter((k) => k !== key), key])
              }}
            />
          )}
          <Button
            label={t('ask.talk')}
            onPress={() => {
              router.back()
              openSession(ask)
            }}
          />
        </View>
      </View>
    </Screen>
  )
}
