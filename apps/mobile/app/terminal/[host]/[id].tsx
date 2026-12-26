import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { useRef, useState, type ComponentRef } from 'react'
import { Alert, Platform, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { connectionIdOf, isSshHost } from '../../../../web/src/api/terminal-id'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { addressOf } from '../../../src/state/connections'
import { saveTerminalFont } from '../../../src/state/device-prefs'
import type { PaneView } from '../../../src/state/pane'
import { findTerminal } from '../../../src/state/views'
import { CoveredModal } from '../../../src/ui/app-lock'
import { whyFailed } from '../../../src/ui/composer'
import { openServer, ProductionMark } from '../../../src/ui/connection-parts'
import { KeyRow, MoreKeys } from '../../../src/ui/key-row'
import { Button, Screen } from '../../../src/ui/parts'
import { TerminalView, useTerminal, type TerminalControl } from '../../../src/ui/terminal'
import { Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { useServerOf } from '../../../src/ui/use-connections'
import { useKeyboardOpen } from '../../../src/ui/use-keyboard'

export default function Terminal() {
  const { host, id } = useLocalSearchParams<{ host: string; id: string }>()
  return <Page key={`${host}/${id}`} host={host} id={id} />
}

/** The status to show at the bottom of the screen. */
function linesOf({ phase, end, problem, daemon, gap }: PaneView, connected: boolean, ssh: boolean) {
  return [
    phase === 'loading' && t(connected ? 'term.loading' : ssh ? 'ssh.offline' : 'term.offline'),
    phase === 'ended' && t(end ? `ssh.${end}` : ssh ? 'ssh.ended' : 'term.ended'),
    problem !== undefined && t('term.problem', { detail: daemon ? t(`daemon.fail.${daemon}`) : problem }),
    gap && t('term.gap'),
  ]
}

function Page({ host, id }: { host: string; id: string }) {
  const { lists, phase: link } = useConnection()
  const connected = link.kind === 'connected'
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const colors = useColors()
  const term = useTerminal({ hostId: host, terminalId: id })
  const [tools, setTools] = useState(false)
  const [note, setNote] = useState('')
  const [typing, setTyping] = useState(keyboard)
  // The tools and the keyboard share the same place. With both open, only a few terminal lines would remain.
  if (typing !== keyboard) {
    setTyping(keyboard)
    if (keyboard) setTools(false)
  }
  const found = findTerminal(lists, host, id)
  const ssh = isSshHost(host)
  const server = useServerOf(host)
  const { phase, problem } = term.view
  const say = [...linesOf(term.view, connected, ssh), note].filter(Boolean)
  return (
    <Screen
      back
      linked
      fill
      wide
      title={server?.name ?? (found?.terminal.title || t('term.name'))}
      subtitle={server ? addressOf(server) : [found?.host, found?.branch].filter(Boolean).join(' · ')}
      action={server?.production && <ProductionMark />}
      footer={
        <View
          style={{
            backgroundColor: colors.raised,
            borderTopWidth: 1,
            borderTopColor: colors.lineSubtle,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            paddingBottom: keyboard ? 0 : insets.bottom,
          }}
        >
          {say.length > 0 && (
            <Text
              kind="support"
              color={problem === undefined ? 'muted' : 'need'}
              accessibilityLiveRegion="polite"
              style={{ paddingHorizontal: SIZES['space.4'], paddingVertical: SIZES['space.2'] }}
            >
              {say.join(' ')}
            </Text>
          )}
          {ssh && phase === 'ended' && (
            <View style={{ paddingHorizontal: SIZES['space.4'], paddingBottom: SIZES['space.2'] }}>
              <Button
                kind="primary"
                label={t('ssh.again')}
                disabled={!connected}
                onPress={() => openServer(connectionIdOf(host), { again: true })}
              />
            </View>
          )}
          {tools && <Tools host={host} id={id} term={term} onNote={setNote} onClose={() => setTools(false)} />}
          <KeyRow
            latch={term.latch}
            open={tools}
            onTurn={term.turn}
            onSend={term.send}
            onTools={() => {
              setNote('')
              if (!tools) term.send({ type: 'blur' })
              setTools(!tools)
            }}
          />
        </View>
      }
    >
      {/* In landscape, the camera area would cover the text. */}
      <View style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}>
        <TerminalView page={term.page} />
      </View>
    </Screen>
  )
}

function Tools({
  host,
  id,
  term,
  onNote,
  onClose,
}: {
  host: string
  id: string
  term: TerminalControl
  onNote(text: string): void
  onClose(): void
}) {
  const { live, reload } = useConnection()
  const [text, setText] = useState<string>()
  const [ending, setEnding] = useState(false)
  const paste = async () => {
    const copied = await Clipboard.getStringAsync()
    if (!copied) return onNote(t('term.emptyClip'))
    onNote('')
    onClose()
    term.send({ type: 'paste', text: copied })
  }
  const end = async () => {
    setEnding(true)
    try {
      await live.closeTerminal(host, id)
      if (!isSshHost(host)) reload(host)
      router.back()
    } catch (e) {
      if (!isSshHost(host)) reload(host)
      onNote(whyFailed(e, t('term.endUnknown'), (detail) => t('term.endFailed', { detail })))
      setEnding(false)
    }
  }
  const usable = term.view.phase === 'live'
  return (
    <ScrollView
      keyboardShouldPersistTaps="always"
      style={{ maxHeight: 340 }}
      contentContainerStyle={{ padding: SIZES['space.3'], gap: SIZES['space.3'] }}
    >
      <View>
        <MoreKeys onSend={term.send} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SIZES['space.2'] }}>
        <Text kind="support" color="muted" style={{ marginRight: SIZES['space.1'] }}>
          {t('term.size')}
        </Text>
        {([12, 13, 14] as const).map((n) => (
          <Button
            key={n}
            label={String(n)}
            kind={n === term.fontSize ? 'primary' : 'secondary'}
            selected={n === term.fontSize}
            onPress={() => {
              term.setFontSize(n)
              saveTerminalFont(n)
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
        <Button label={t('term.paste')} disabled={!usable} onPress={() => void paste()} />
        <Button label={t('term.copy')} onPress={() => void term.text().then(setText)} />
        <Button
          label={t('term.end')}
          kind="danger"
          busy={ending}
          onPress={() =>
            Alert.alert(t('term.endTitle'), t(isSshHost(host) ? 'ssh.endHelp' : 'term.endHelp'), [
              { text: t('settings.cancel'), style: 'cancel' },
              { text: t('term.end'), style: 'destructive', onPress: () => void end() },
            ])
          }
        />
      </View>
      {text !== undefined && <CopySheet text={text} onClose={() => setText(undefined)} />}
    </ScrollView>
  )
}

/** Terminal text is hard to select with a finger. Lay it out as plain text so the needed part can be selected. */
function CopySheet({ text, onClose }: { text: string; onClose(): void }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [copied, setCopied] = useState(false)
  const list = useRef<ComponentRef<typeof ScrollView>>(null)
  return (
    <CoveredModal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: colors.canvas,
          padding: SIZES['space.4'],
          // An iOS sheet starts below the status bar; on Android it covers the whole screen.
          paddingTop: (Platform.OS === 'android' ? insets.top : 0) + SIZES['space.4'],
          paddingBottom: insets.bottom + SIZES['space.4'],
          gap: SIZES['space.3'],
        }}
      >
        <Text kind="row-title" color="strong" accessibilityRole="header">
          {t('term.copy')}
        </Text>
        <Text kind="support" color="muted">
          {t('term.copyHelp')}
        </Text>
        {/* Start from the latest text. */}
        <ScrollView
          ref={list}
          style={{ flex: 1 }}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        >
          <Text kind="location" selectable>
            {text}
          </Text>
        </ScrollView>
        <Button
          kind="primary"
          label={t(copied ? 'term.copied' : 'term.copyAll')}
          onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true))}
        />
        <Button label={t('common.close')} onPress={onClose} />
      </View>
    </CoveredModal>
  )
}
