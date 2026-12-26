import type { ReactNode } from 'react'
import { KeyboardAvoidingView, View } from 'react-native'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'

/** 페이지가 물은 것에 답하는 시트. 아래에서 올라오고, 자판이 뜨면 그 위로 비킨다. */
export function AskSheet({
  title,
  onClose,
  children,
  actions,
}: {
  title: string
  /** Android의 뒤로 단추. */
  onClose(): void
  children: ReactNode
  /** 끝에 놓는 단추들. */
  actions: ReactNode
}) {
  const colors = useColors()
  const insets = useWindowInsets()
  const keyboard = useKeyboardOpen()
  return (
    <CoveredModal transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' }}
      >
        <View
          accessibilityViewIsModal
          style={{
            alignSelf: 'center',
            width: '100%',
            maxWidth: 560,
            maxHeight: '80%',
            gap: SIZES['space.3'],
            padding: SIZES['space.4'],
            paddingBottom: SIZES['space.4'] + (keyboard ? 0 : insets.bottom),
            borderTopLeftRadius: SIZES['radius.card'],
            borderTopRightRadius: SIZES['radius.card'],
            backgroundColor: colors.raised,
          }}
        >
          <Text kind="row-title" color="strong" accessibilityRole="header">
            {title}
          </Text>
          {children}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: SIZES['space.2'] }}>{actions}</View>
        </View>
      </KeyboardAvoidingView>
    </CoveredModal>
  )
}
