import type { ReactNode } from 'react'
import { KeyboardAvoidingView, View } from 'react-native'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'

/**
 * Waits until any open dialog or system picker has fully gone down. If the dialog changes before that, iOS fails to show the new one,
 * and this screen's dialogs do not appear after that either.
 */
export const windowClosed = () => new Promise<void>((done) => setTimeout(done, 600))

/** A sheet for answering what the page asked. It rises from the bottom and moves above the keyboard when it appears. */
export function AskSheet({
  title,
  onClose,
  children,
  actions,
}: {
  title: string
  /** Android's back button. */
  onClose(): void
  children: ReactNode
  /** The buttons placed at the end. */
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
