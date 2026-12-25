import * as Clipboard from 'expo-clipboard'
import { useEvent } from 'expo'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useVideoPlayer, VideoView } from 'expo-video'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Image, Platform, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import type { Files } from '../../../src/connection/api'
import { useConnection } from '../../../src/connection/provider'
import { t } from '../../../src/i18n'
import { drafts, editDraft, editKey } from '../../../src/state/device-drafts'
import { codeFont, codeWrap, saveCodeFont, saveCodeWrap } from '../../../src/state/device-prefs'
import { dirOf, extOf, formatSize, kindOf, nameOf, pickLine, quoteFor, type Lines } from '../../../src/state/files'
import { findWorktree } from '../../../src/state/views'
import { CodeView, lineHeightOf, type CodeList } from '../../../src/ui/code-view'
import { Markdown } from '../../../src/ui/markdown'
import { Button, EDGE, Note, openEdit, Screen, Waiting } from '../../../src/ui/parts'
import { useShare } from '../../../src/ui/share-file'
import { Text, useColors } from '../../../src/ui/theme'
import { SIZES } from '../../../src/ui/tokens'
import { useFiles, useTextFile } from '../../../src/ui/use-files'

type Params = { host: string; id: string; path: string; line?: string }

export default function FileScreen() {
  const p = useLocalSearchParams<Params>()
  return <Page key={`${p.host}/${p.id}/${p.path}`} {...p} />
}

/** 새로 맡기기 화면이 쓰는 글 칸. 거기에 붙여 두면 누구에게 보낼지 고르고 보낸다. */
const NEW_DRAFT = 'new'

function Page({ host, id, path, line }: Params) {
  const { lists } = useConnection()
  const source = useFiles(host, id)
  const place = findWorktree(lists, host, id)
  const hostName = lists.hosts?.find((h) => h.id === host)?.name
  const kind = kindOf(path)
  const toChat = (picked?: { picked: Lines; text: string[] }) => {
    drafts.set(NEW_DRAFT, [drafts.get(NEW_DRAFT), quoteFor(path, picked)].filter(Boolean).join('\n\n'))
    router.push({ pathname: '/new', params: { host, worktree: id } })
  }
  const shared = { source, path, toChat }
  // 고치고 돌아오면 저장된 내용을 다시 읽는다.
  const [turn, setTurn] = useState(0)
  const [unsaved, setUnsaved] = useState(false)
  const away = useRef(false)
  useFocusEffect(
    useCallback(() => {
      setUnsaved(editDraft(editKey(host, id, path)).exists())
      if (!away.current) return
      away.current = false
      setTurn((n) => n + 1)
    }, [host, id, path]),
  )
  const edit = {
    unsaved,
    open: () => {
      away.current = true
      openEdit(host, id, path)
    },
  }
  const head = {
    title: nameOf(path),
    subtitle: [hostName, place?.worktree.branch, dirOf(path)].filter(Boolean).join(' · '),
  }
  if (kind === 'text') return <TextFile key={turn} {...shared} edit={edit} head={head} line={Number(line) || 0} />
  return (
    <Media {...shared} head={head}>
      {(onFail, onShown) =>
        !source ? null : kind === 'image' ? (
          <Picture {...{ source, path, onFail, onShown }} />
        ) : kind === 'pdf' ? (
          <Pdf {...{ source, path, onFail, onShown }} />
        ) : (
          <Clip {...{ source, path, onFail, onShown }} />
        )
      }
    </Media>
  )
}

type Head = { title: string; subtitle: string }
type Shared = { source: Files | undefined; path: string; toChat(picked?: { picked: Lines; text: string[] }): void }

/** 화면 아래의 도구 칸. 가장 중요한 동작을 엄지가 닿는 곳에 둔다. */
function Bar({ note, problem, children }: { note?: string; problem?: string; children: ReactNode }) {
  const colors = useColors()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        backgroundColor: colors.raised,
        borderTopWidth: 1,
        borderTopColor: colors.lineSubtle,
        paddingTop: SIZES['space.2'],
        paddingBottom: insets.bottom + SIZES['space.2'],
        paddingLeft: insets.left,
        paddingRight: insets.right,
        gap: SIZES['space.2'],
      }}
    >
      {(note || problem) && (
        <Text
          kind="support"
          color={problem ? 'need' : 'muted'}
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: EDGE }}
        >
          {problem || note}
        </Text>
      )}
      {children}
    </View>
  )
}

const Tools = ({ children }: { children: ReactNode }) => (
  <ScrollView
    horizontal
    showsHorizontalScrollIndicator={false}
    keyboardShouldPersistTaps="always"
    contentContainerStyle={{ paddingHorizontal: EDGE, gap: SIZES['space.2'] }}
  >
    {children}
  </ScrollView>
)

type Editing = { unsaved: boolean; open(): void }

function TextFile({ source, path, toChat, edit, head, line }: Shared & { edit: Editing; head: Head; line: number }) {
  const { doc, more } = useTextFile(source, path, line)
  const { share, busy, problem: shareProblem } = useShare(source, path)
  const [picked, setPicked] = useState<Lines | undefined>(line > 0 ? { from: line, to: line } : undefined)
  const [fontSize, setFontSize] = useState(codeFont)
  const [wrap, setWrap] = useState(codeWrap)
  const [options, setOptions] = useState(false)
  const [pretty, setPretty] = useState(false)
  const [copied, setCopied] = useState(false)
  const list = useRef<CodeList>(null)
  const jumped = useRef(line === 0)
  const count = doc.lines.length
  const insets = useSafeAreaInsets()

  // 찾기에서 온 줄이 읽히면 그곳으로 간다.
  useEffect(() => {
    if (jumped.current || count < line) return
    jumped.current = true
    const go = () => list.current?.scrollToIndex({ index: line - 1, viewPosition: 0.3, animated: false })
    const timer = setTimeout(go, 50)
    return () => clearTimeout(timer)
  }, [count, line])

  const markdown = ['md', 'markdown', 'mdx'].includes(extOf(path)) && doc.next === undefined
  const far = line > 0 && doc.state === 'ready' && !doc.more && count < line
  const pickedNote = !picked
    ? undefined
    : copied
      ? t('file.copied')
      : t(picked.from === picked.to ? 'file.pickedOne' : 'file.picked', picked)
  const note =
    doc.state !== 'ready'
      ? undefined
      : far
        ? t('file.lineFar', { n: line })
        : (pickedNote ??
          (doc.next !== undefined
            ? t('file.partial', { read: formatSize(doc.next), size: formatSize(doc.size) })
            : edit.unsaved
              ? t('edit.unsaved')
              : undefined))
  const pick = (n: number) => {
    setCopied(false)
    setPicked(pickLine(picked, n))
  }
  const copy = () => {
    if (!picked) return
    void Clipboard.setStringAsync(doc.lines.slice(picked.from - 1, picked.to).join('\n')).then(() => setCopied(true))
  }

  return (
    <Screen
      back
      linked
      fill
      wide
      {...head}
      footer={
        <Bar
          {...(note ? { note } : {})}
          {...(doc.problem || shareProblem ? { problem: doc.problem || shareProblem } : {})}
        >
          {options && (
            <View style={{ paddingHorizontal: EDGE, gap: SIZES['space.2'] }}>
              <Option name={t('term.size')}>
                {([12, 13, 14] as const).map((n) => (
                  <Button
                    key={n}
                    label={String(n)}
                    kind={n === fontSize ? 'primary' : 'secondary'}
                    selected={n === fontSize}
                    onPress={() => {
                      setFontSize(n)
                      saveCodeFont(n)
                    }}
                  />
                ))}
              </Option>
              <Option name={t('file.wrap')}>
                {[true, false].map((on) => (
                  <Button
                    key={String(on)}
                    label={t(on ? 'file.wrapOn' : 'file.wrapOff')}
                    kind={on === wrap ? 'primary' : 'secondary'}
                    selected={on === wrap}
                    onPress={() => {
                      setWrap(on)
                      saveCodeWrap(on)
                    }}
                  />
                ))}
              </Option>
            </View>
          )}
          <Tools>
            {picked && doc.state === 'ready' ? (
              <>
                <Button kind="primary" label={t('file.toChat')} onPress={() => toChat({ picked, text: doc.lines })} />
                <Button label={t('file.copy')} onPress={copy} />
                <Button label={t('file.unpick')} onPress={() => setPicked(undefined)} />
              </>
            ) : (
              <>
                <Button label={t('file.toChat')} onPress={() => toChat()} />
                {(doc.state === 'ready' || edit.unsaved) && (
                  <Button label={t(edit.unsaved ? 'edit.resume' : 'edit.open')} onPress={edit.open} />
                )}
                {markdown && (
                  <Button
                    label={t(pretty ? 'file.source' : 'file.pretty')}
                    onPress={() => {
                      setPretty(!pretty)
                      setOptions(false)
                    }}
                  />
                )}
                <Button label={t('file.share')} busy={busy} onPress={share} />
                {doc.state === 'ready' && !pretty && (
                  <Button
                    label={t(options ? 'file.viewClose' : 'file.view')}
                    selected={options}
                    onPress={() => setOptions(!options)}
                  />
                )}
              </>
            )}
          </Tools>
        </Bar>
      }
    >
      {doc.state === 'loading' ? (
        <View style={{ paddingHorizontal: EDGE }}>
          <Waiting />
        </View>
      ) : doc.state === 'failed' ? (
        <View style={{ paddingHorizontal: EDGE }}>
          <Note action={<Button label={t('files.retry')} onPress={more} />} />
        </View>
      ) : doc.state === 'binary' ? (
        <View style={{ paddingHorizontal: EDGE }}>
          <Note>{t('file.binary', { size: formatSize(doc.size) })}</Note>
        </View>
      ) : pretty ? (
        <ScrollView contentContainerStyle={{ padding: EDGE, paddingLeft: EDGE + insets.left }}>
          <Markdown text={doc.lines.join('\n')} />
        </ScrollView>
      ) : (
        <View style={{ flex: 1, paddingLeft: insets.left, paddingRight: insets.right }}>
          <CodeView
            listRef={list}
            shown={doc.shown}
            units={doc.units}
            fontSize={fontSize}
            wrap={wrap}
            picked={picked}
            onPick={pick}
            onEnd={more}
            footer={
              <View style={{ padding: EDGE, minHeight: lineHeightOf(fontSize) * 3 }}>
                {doc.more ? (
                  <Text kind="support" color="muted">
                    {t('file.loadingMore')}
                  </Text>
                ) : doc.next !== undefined ? (
                  <View style={{ alignSelf: 'flex-start' }}>
                    <Button label={t('file.readMore')} onPress={more} />
                  </View>
                ) : count === 0 ? (
                  <Text kind="support" color="muted">
                    {t('files.empty.file')}
                  </Text>
                ) : null}
              </View>
            }
          />
        </View>
      )}
    </Screen>
  )
}

function Option({ name, children }: { name: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SIZES['space.2'] }}>
      <Text kind="support" color="muted" style={{ minWidth: 72 }}>
        {name}
      </Text>
      {children}
    </View>
  )
}

/** 글이 아닌 파일. 그리지 못하면 다른 앱으로 넘기게 한다. */
function Media({
  source,
  path,
  toChat,
  head,
  children,
}: Shared & { head: Head; children(fail: () => void, shown: () => void): ReactNode }) {
  const { share, busy, problem } = useShare(source, path)
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading')
  const failed = state === 'failed'
  // 다시 그려도 같은 함수여야 영상이 상태를 되풀이해 알리지 않는다.
  const [on] = useState(() => ({ fail: () => setState('failed'), shown: () => setState('shown') }))
  return (
    <Screen
      back
      linked
      fill
      wide
      {...head}
      footer={
        <Bar {...(problem ? { problem } : state === 'loading' && source ? { note: t('common.loading') } : {})}>
          <Tools>
            <Button label={t('file.toChat')} onPress={() => toChat()} />
            <Button kind={failed ? 'primary' : 'secondary'} label={t('file.share')} busy={busy} onPress={share} />
          </Tools>
        </Bar>
      }
    >
      {failed ? (
        <View style={{ paddingHorizontal: EDGE }}>
          <Note>{t('file.mediaFailed')}</Note>
        </View>
      ) : (
        children(on.fail, on.shown)
      )}
    </Screen>
  )
}

type Shown = { source: Files; path: string; onFail(): void; onShown(): void }

/** iOS는 두 손가락으로 키운다. */
function Picture({ source, path, onFail, onShown }: Shown) {
  return (
    <ScrollView
      maximumZoomScale={6}
      minimumZoomScale={1}
      bouncesZoom
      centerContent
      contentContainerStyle={{ flex: 1 }}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
    >
      <Image
        accessibilityLabel={nameOf(path)}
        source={source.raw(path)}
        resizeMode="contain"
        onError={onFail}
        onLoad={onShown}
        style={{ flex: 1 }}
      />
    </ScrollView>
  )
}

function Pdf({ source, path, onFail, onShown }: Shown) {
  const colors = useColors()
  const raw = source.raw(path)
  // Android의 WebView는 PDF를 그리지 못한다. 여기서 불러올 것이 없으므로 기다린다고 알리지 않는다.
  const inside = Platform.OS === 'ios'
  useEffect(() => {
    if (!inside) onShown()
  }, [inside, onShown])
  if (!inside)
    return (
      <View style={{ paddingHorizontal: EDGE }}>
        <Note>{t('file.pdfAndroid')}</Note>
      </View>
    )
  return (
    <WebView
      source={raw}
      // 문서 안의 링크가 이 화면을 다른 곳으로 옮기지 못한다.
      originWhitelist={[new URL(raw.uri).origin]}
      onShouldStartLoadWithRequest={(r) => r.url === raw.uri}
      onLoadEnd={onShown}
      javaScriptEnabled={false}
      onError={onFail}
      onHttpError={onFail}
      style={{ flex: 1, backgroundColor: colors.canvas }}
    />
  )
}

function Clip({ source, path, onFail, onShown }: Shown) {
  const player = useVideoPlayer(source.raw(path))
  const { status } = useEvent(player, 'statusChange', { status: player.status })
  useEffect(() => {
    if (status === 'error') onFail()
    if (status === 'readyToPlay') onShown()
  }, [status, onFail, onShown])
  return <VideoView player={player} nativeControls contentFit="contain" style={{ flex: 1 }} />
}
