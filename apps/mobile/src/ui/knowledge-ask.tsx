import {
  KNOWLEDGE_QUESTION_MAX,
  type KnowledgeAnswer,
  type KnowledgeSource,
  type KnowledgeTopicView,
} from '@pitter/protocol'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { BackHandler, FlatList, ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { RequestFailed } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t, type TextKey } from '../i18n'
import { useDraft } from '../state/device-drafts'
import { knowledgeTold, saveKnowledgeTold } from '../state/device-prefs'
import { threadOf, whyNot } from '../state/knowledge'
import { Answer } from './knowledge-answer'
import { AiOffNote, Problem } from './knowledge-parts'
import { Button, EDGE } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'
import { useAct, useFound, useKnowledgeApi } from './use-knowledge'
import { useKeyboardOpen } from './use-keyboard'

/** The first text for a topic with no questions yet. */
const START: Partial<Record<TextKey, TextKey>> = {
  'knowledge.ask.noSources': 'knowledge.start.noSources',
  'knowledge.ask.aiOff': 'knowledge.start.aiOff',
}

type Question = { text: string; retry: boolean }

/** Asking and answering. Questions stay on the computer, so the answer is there after leaving the app and coming back. */
export function AskTab({
  available,
  topic,
  sources,
  answers: { data, problem, reload },
  thread: picked,
  onThread,
}: {
  available: boolean
  topic: KnowledgeTopicView
  sources: KnowledgeSource[] | undefined
  answers: { data: KnowledgeAnswer[] | undefined; problem: string | undefined; reload(): void }
  /** The chosen conversation. 'new' asks a new one; if absent, it is the last conversation. */
  thread: string | undefined
  onThread(id: string): void
}) {
  const api = useKnowledgeApi()
  const insets = useSafeAreaInsets()
  const connected = useConnection().phase.kind === 'connected'
  const [draft, setDraft] = useDraft(`knowledge/${topic.id}`)
  /** What was just asked. Shown even before the list is read again. */
  const [fresh, setFresh] = useState<KnowledgeAnswer>()
  /** A question waiting for an answer to the notice about what is sent. */
  const [telling, setTelling] = useState<Question>()
  const [unknown, setUnknown] = useState(false)
  const act = useAct('knowledge.ask.busy')

  const list = data ?? []
  const all = fresh && !list.some((a) => a.id === fresh.id) ? [...list, fresh] : list
  const { id: thread, shown } = threadOf(all, picked)
  const lookup = useFound(
    topic.id,
    sources,
    shown.flatMap((a) => a.sent),
  )
  const last = shown.at(-1)
  const running = shown.some((a) => a.status === 'running')
  const why = whyNot(available, topic, sources)
  const can = connected && !why && !act.busy && !running

  const send = ({ text, retry }: Question) => {
    setUnknown(false)
    act.run(async () => {
      if (!api) return
      try {
        const answer = await api.ask({
          topicId: topic.id,
          question: text,
          ...(shown.length ? { threadId: thread } : {}),
        })
        setFresh(answer)
        onThread(answer.threadId)
        if (!retry) setDraft('')
      } catch (e) {
        // If we do not know whether it arrived, keep the text and read again whether the question is there.
        if (!(e instanceof RequestFailed) || e.reason !== 'unreachable') throw e
        setUnknown(true)
        reload()
      }
    })
  }
  const ask = (q: Question) => {
    if (!can || !q.text.trim()) return
    if (knowledgeTold()) send(q)
    else setTelling(q)
  }

  if (telling)
    return (
      <Tell
        onCancel={() => setTelling(undefined)}
        onGo={() => {
          saveKnowledgeTold()
          setTelling(undefined)
          send(telling)
        }}
      />
    )
  const pad = {
    paddingLeft: EDGE + insets.left,
    paddingRight: EDGE + insets.right,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  } as const
  return (
    <>
      {shown.length > 0 ? (
        <FlatList
          inverted
          data={[...shown].reverse()}
          keyExtractor={(a) => a.id}
          renderItem={({ item }) => (
            <Answer
              answer={item}
              lookup={lookup}
              onRetry={item === last && can ? () => ask({ text: item.question, retry: true }) : undefined}
            />
          )}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          contentContainerStyle={{ ...pad, gap: SIZES['space.8'], paddingVertical: EDGE }}
          // The list is inverted, so the end is at the top.
          ListFooterComponent={
            <View style={{ gap: SIZES['space.3'] }}>
              {problem && <Problem>{problem}</Problem>}
              {!topic.ai && <AiOffNote />}
              <Button label={t('knowledge.newThread')} onPress={() => onThread('new')} />
            </View>
          }
        />
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ ...pad, gap: SIZES['space.3'], paddingVertical: SIZES['space.6'] }}
        >
          <Problem>{problem}</Problem>
          {data ? (
            <>
              <Text kind="row-title" color="strong">
                {t((why && START[why]) ?? 'knowledge.start')}
              </Text>
              {topic.ai ? <Text color="muted">{t('knowledge.start.hint')}</Text> : <AiOffNote />}
            </>
          ) : (
            !problem && <Text color="muted">{t('common.loading')}</Text>
          )}
        </ScrollView>
      )}
      <Composer
        value={draft}
        onChange={setDraft}
        note={!connected ? 'knowledge.ask.offline' : (why ?? 'knowledge.ask.hint')}
        can={can}
        busy={act.busy}
        follow={shown.length > 0}
        problem={unknown ? t('knowledge.ask.unknown') : act.problem}
        onSend={() => ask({ text: draft, retry: false })}
      />
    </>
  )
}

/** Tells what goes to Claude before the first question. It must be confirmed to ask. */
function Tell({ onGo, onCancel }: { onGo(): void; onCancel(): void }) {
  // Android's back closes only the notice, not the topic.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => (onCancel(), true))
      return () => sub.remove()
    }, [onCancel]),
  )
  const insets = useSafeAreaInsets()
  return (
    <ScrollView
      contentContainerStyle={{
        padding: EDGE,
        paddingBottom: insets.bottom + SIZES['space.8'],
        gap: SIZES['space.3'],
        width: '100%',
        maxWidth: 760,
        alignSelf: 'center',
      }}
    >
      <Text kind="row-title" color="strong" accessibilityRole="header">
        {t('knowledge.tell.title')}
      </Text>
      <Text>{t('knowledge.tell.what')}</Text>
      {(['knowledge.tell.pieces', 'knowledge.tell.titles', 'knowledge.tell.before'] as const).map((k) => (
        <Text key={k} color="strong">{`• ${t(k)}`}</Text>
      ))}
      <Text kind="support" color="muted">
        {t('knowledge.tell.off')}
      </Text>
      <Button kind="primary" label={t('knowledge.tell.go')} onPress={onGo} />
      <Button label={t('settings.cancel')} onPress={onCancel} />
    </ScrollView>
  )
}

function Composer(p: {
  value: string
  onChange(text: string): void
  note: TextKey
  can: boolean
  busy: boolean
  follow: boolean
  problem: string
  onSend(): void
}) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const long = p.value.trim().length > KNOWLEDGE_QUESTION_MAX
  return (
    <View
      style={{
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        backgroundColor: colors.raised,
        paddingTop: SIZES['space.2'],
        paddingBottom: Math.max(keyboard ? 0 : insets.bottom, SIZES['space.2']),
        paddingLeft: EDGE + insets.left,
        paddingRight: EDGE + insets.right,
      }}
    >
      <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center', gap: SIZES['space.2'] }}>
        <Problem>{p.problem}</Problem>
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: SIZES['space.2'] }}>
          <TextInput
            accessibilityLabel={t('knowledge.ask.field')}
            placeholder={t(p.follow ? 'knowledge.ask.follow' : 'knowledge.ask.placeholder')}
            placeholderTextColor={colors.muted}
            multiline
            value={p.value}
            editable={!p.busy}
            onChangeText={p.onChange}
            style={{
              flex: 1,
              minHeight: SIZES['size.touch'],
              maxHeight: 160,
              paddingHorizontal: SIZES['space.3'],
              paddingTop: SIZES['space.3'],
              paddingBottom: SIZES['space.3'],
              borderWidth: 1,
              borderColor: colors.lineControl,
              borderRadius: SIZES['radius.control'],
              backgroundColor: colors.card,
              color: colors.strong,
              fontSize: 16,
            }}
          />
          <Button
            kind="primary"
            label={t('knowledge.ask.go')}
            busy={p.busy}
            disabled={!p.can || long || !p.value.trim()}
            onPress={p.onSend}
          />
        </View>
        {/* For follow-up questions, leave out the notice already read to make room for the answer. The reason a question cannot be asked is always shown. */}
        {(long || !p.follow || p.note !== 'knowledge.ask.hint') && (
          <Text kind="support" color={long ? 'need' : 'muted'}>
            {long ? t('knowledge.ask.long', { n: KNOWLEDGE_QUESTION_MAX }) : t(p.note)}
          </Text>
        )}
      </View>
    </View>
  )
}
