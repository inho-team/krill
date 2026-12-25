import { useEffect, useState } from 'react'
import { Image, Pressable, View } from 'react-native'
import { t } from '../i18n'
import type { SessionRef } from '../state/views'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { useChat } from './attach'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const SIDE = 96

/** 말에 붙인 그림. 한 번 읽어 작게 보이고, 누르면 화면 가득 보인다. 읽지 못하면 이름만 남긴다. */
export function SentImage(p: { session: SessionRef; itemId: string; index: number; name: string }) {
  const colors = useColors()
  const insets = useWindowInsets()
  const source = useChat()
  const { hostId, sessionId } = p.session
  // undefined는 아직, null은 볼 수 없음이다.
  const [uri, setUri] = useState<string | null>()
  const [big, setBig] = useState(false)
  useEffect(() => {
    if (!source) return
    const stop = new AbortController()
    source.image({ hostId, sessionId }, p.itemId, p.index, stop.signal).then(
      (r) => !stop.signal.aborted && setUri(r.ok ? `data:${r.mimeType};base64,${r.data}` : null),
      () => !stop.signal.aborted && setUri(null),
    )
    return () => stop.abort()
  }, [source, hostId, sessionId, p.itemId, p.index])

  if (uri === null)
    return (
      <Text kind="location" color="muted">
        {`${p.name} · ${t('talk.imageGone')}`}
      </Text>
    )
  const box = { width: SIDE, height: SIDE, borderRadius: SIZES['radius.control'], backgroundColor: colors.card }
  if (uri === undefined) return <View style={box} accessibilityLabel={t('common.loading')} />
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={t('talk.image', { name: p.name })}
        onPress={() => setBig(true)}
      >
        <Image source={{ uri }} style={box} resizeMode="cover" />
      </Pressable>
      <CoveredModal visible={big} animationType="fade" onRequestClose={() => setBig(false)}>
        <View
          style={{
            flex: 1,
            backgroundColor: colors.canvas,
            paddingTop: insets.top,
            paddingBottom: Math.max(insets.bottom, SIZES['space.3']),
            paddingHorizontal: SIZES['space.4'],
            gap: SIZES['space.3'],
          }}
        >
          <Image
            source={{ uri }}
            style={{ flex: 1 }}
            resizeMode="contain"
            accessibilityLabel={t('talk.image', { name: p.name })}
          />
          <Button label={t('common.close')} onPress={() => setBig(false)} />
        </View>
      </CoveredModal>
    </>
  )
}
