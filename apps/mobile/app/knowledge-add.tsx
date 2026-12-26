import { KNOWLEDGE_PASTE_MAX, KnowledgeUrl, type KnowledgeSourceAdd } from '@pitter/protocol'
import * as DocumentPicker from 'expo-document-picker'
import { router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'
import { useConnection } from '../src/connection/provider'
import { t } from '../src/i18n'
import { Field } from '../src/ui/field'
import { Problem } from '../src/ui/knowledge-parts'
import { Button, Screen, SectionTitle } from '../src/ui/parts'
import { Text } from '../src/ui/theme'
import { SIZES } from '../src/ui/tokens'
import { useAct, useFileAdder, useKnowledgeApi } from '../src/ui/use-knowledge'

/** Adds a source: a file, a web address, or pasted text. */
export default function KnowledgeAdd() {
  const { topic } = useLocalSearchParams<{ topic: string }>()
  const api = useKnowledgeApi()
  const connected = useConnection().phase.kind === 'connected'
  const files = useFileAdder(topic)
  const [picking, setPicking] = useState(false)
  const [pickProblem, setPickProblem] = useState('')
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [same, setSame] = useState('')
  const [doing, setDoing] = useState<KnowledgeSourceAdd['kind']>()
  const { busy, problem, run } = useAct()

  const pick = async () => {
    setPicking(true)
    setPickProblem('')
    try {
      // Check the format by name. Phones report different types for Markdown and CSV, so the picker cannot filter them.
      const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
      if (r.canceled) return
      files.add(r.assets.map((a) => ({ uri: a.uri, name: a.name, ...(a.size === undefined ? {} : { size: a.size }) })))
      router.back()
    } catch {
      setPickProblem(t('attach.pickFailed'))
    } finally {
      setPicking(false)
    }
  }
  const add = (q: KnowledgeSourceAdd) => {
    setSame('')
    setDoing(q.kind)
    run(async () => {
      if (!api) return
      const { source, duplicate } = await api.add(topic, q)
      if (duplicate) setSame(source.title)
      else router.back()
    })
  }
  const urlOk = KnowledgeUrl.safeParse(url).success
  const long = text.length > KNOWLEDGE_PASTE_MAX
  /** Write the result below the button that was pressed. */
  const result = (kind: KnowledgeSourceAdd['kind']) =>
    doing === kind && (
      <>
        <Problem>{problem}</Problem>
        {same !== '' && <Problem>{t('knowledge.add.same', { title: same })}</Problem>}
      </>
    )
  return (
    <Screen sheet linked title={t('knowledge.add')}>
      <SectionTitle>{t('knowledge.add.file')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        <Text kind="support" color="muted">
          {t('knowledge.add.fileHint')}
        </Text>
        <Button
          label={t('knowledge.add.pick')}
          busy={picking}
          disabled={!connected || files.busy}
          onPress={() => void pick()}
        />
        <Problem>{pickProblem}</Problem>
      </View>
      <SectionTitle>{t('knowledge.add.web')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        <Field
          label={t('knowledge.add.url')}
          hint={t('knowledge.add.webHint')}
          placeholder="https://"
          keyboardType="url"
          autoCapitalize="none"
          value={url}
          onChangeText={setUrl}
        />
        <Button
          label={t('knowledge.add.webGo')}
          busy={busy && doing === 'web'}
          disabled={!connected || !urlOk || busy}
          onPress={() => add({ kind: 'web', url: url.trim() })}
        />
        {result('web')}
      </View>
      <SectionTitle>{t('knowledge.add.paste')}</SectionTitle>
      <View style={{ gap: SIZES['space.3'] }}>
        <Field
          label={t('knowledge.add.text')}
          hint={long ? '' : t('knowledge.add.pasteHint')}
          multiline
          value={text}
          onChangeText={setText}
        />
        {long && <Problem>{t('knowledge.add.pasteLong')}</Problem>}
        <Field label={t('knowledge.add.title')} maxLength={200} value={title} onChangeText={setTitle} />
        <Button
          label={t('knowledge.add.pasteGo')}
          busy={busy && doing === 'paste'}
          disabled={!connected || !text.trim() || long || busy}
          onPress={() => add({ kind: 'paste', text, ...(title.trim() ? { title: title.trim() } : {}) })}
        />
        {result('paste')}
      </View>
    </Screen>
  )
}
