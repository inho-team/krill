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

/** An image attached to a message. It is read once and shown small; tapping it fills the screen. If it cannot be read, only the name remains. */
export function SentImage(p: { session: SessionRef; itemId: string; index: number; name: string }) {
  const colors = useColors()
  const insets = useWindowInsets()
  const source = useChat()
  const { hostId, sessionId } = p.session
  // undefined means not yet; null means it cannot be viewed.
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
