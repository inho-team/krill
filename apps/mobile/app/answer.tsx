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

/** 답할 일을 한 건씩 차례로 보인다. 답이 풀리면 다음 것으로 넘어간다. */
export default function Answer() {
  const { first } = useLocalSearchParams<{ first?: string }>()
  const { lists } = useConnection()
  const asks = useAsks() ?? []
  const [later, setLater] = useState<string[]>([])
  const [pinned, setPinned] = useState(first)
  const ask = nextAsk(asks, later, pinned)
  const key = ask && askKey(ask)
  // 보던 질문은 앞에 새 질문이 생겨도 그대로 둔다.
  if (key !== undefined && key !== pinned) setPinned(key)
  // 처음 열렸을 때와 다음 질문으로 바뀐 직후의 누름은 받지 않는다.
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
