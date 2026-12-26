import type { RemoteEntry } from '@pitter/protocol'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { FlatList, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../../src/connection/provider'
import { t } from '../../src/i18n'
import { childOf, folderName, isFile, isFolder, shownEntries } from '../../src/state/server-files'
import { uploads } from '../../src/state/uploads'
import { windowClosed } from '../../src/ui/ask-sheet'
import { Field } from '../../src/ui/field'
import { Icon } from '../../src/ui/icons'
import { Problem } from '../../src/ui/knowledge-parts'
import { Button, EDGE, IconButton, Row, Screen, Waiting } from '../../src/ui/parts'
import { aboutEntry, FileSheets, ShareFailed, type Sheet } from '../../src/ui/server-file-sheets'
import { Text, useColors } from '../../src/ui/theme'
import { SIZES } from '../../src/ui/tokens'
import { PhoneUploads } from '../../src/ui/uploads'
import { useServerSubtitle } from '../../src/ui/use-connections'
import { fileFailure, openFolder, useFolder, useRunFiles, type RunFiles } from '../../src/ui/use-server-files'
import { useWork } from '../../src/ui/use-work'

/** One folder on a saved server. */
export default function ServerFiles() {
  const { id, path = '/' } = useLocalSearchParams<{ id: string; path?: string }>()
  return <Page key={`${id}/${path}`} id={id} path={path} />
}

function Page({ id, path }: { id: string; path: string }) {
  const insets = useSafeAreaInsets()
  const connected = useConnection().phase.kind === 'connected'
  const [sheet, setSheet] = useState<Sheet>()
  const [all, setAll] = useState(false)
  const act = useWork((e) => (e instanceof ShareFailed ? e.message : fileFailure(e)))
  const run = useRunFiles(id, async () => {
    if (!sheet) return
    setSheet(undefined)
    await windowClosed()
  })
  const folder = useFolder(run, id, path)
  const { listing } = folder
  const subtitle = useServerSubtitle(id)
  useUploaded(id, path, folder.reload)
  const shown = useMemo(() => (listing ? shownEntries(listing, all) : undefined), [listing, all])
  const at = listing?.path ?? path
  const go = (name: string) => openFolder(id, childOf(at, name))
  const ready = connected && !!run && !!listing
  return (
    <Screen back linked fill title={folderName(path)} subtitle={subtitle}>
      <FlatList
        data={shown?.entries ?? []}
        keyExtractor={(e) => e.name}
        keyboardShouldPersistTaps="handled"
        refreshing={false}
        onRefresh={folder.retry}
        contentContainerStyle={{ paddingBottom: insets.bottom + SIZES['space.8'] }}
        ListHeaderComponent={
          <Head id={id} at={at} ready={ready} run={run} show={setSheet} parent={listing?.parent}>
            {/* While a dialog is up, problems show inside it. */}
            {!sheet && <Problem>{act.problem}</Problem>}
          </Head>
        }
        ListFooterComponent={
          <Foot
            waiting={!listing && !folder.problem}
            problem={folder.problem}
            onRetry={folder.retry}
            empty={shown?.entries.length === 0}
            hidden={shown?.hidden ?? 0}
            all={all}
            onAll={() => setAll(!all)}
          />
        }
        renderItem={({ item }) => (
          <Entry e={item} onFolder={() => go(item.name)} onMore={() => setSheet({ kind: 'entry', entry: item })} />
        )}
      />
      {sheet && run && (
        <FileSheets
          sheet={sheet}
          id={id}
          at={at}
          run={run}
          act={act}
          show={setSheet}
          done={async () => {
            setSheet(undefined)
            await folder.reload()
          }}
        />
      )}
    </Screen>
  )
}

/** Read the list again once all uploads to this folder finish. */
function useUploaded(id: string, path: string, reload: () => Promise<void>) {
  const done = useSyncExternalStore(uploads.subscribe, () => uploads.finished(id, path))
  useEffect(() => {
    if (done > 0) void reload()
  }, [done, reload])
}

function Head(p: {
  id: string
  at: string
  parent: string | undefined
  ready: boolean
  run: RunFiles | undefined
  show(s: Sheet): void
  children: ReactNode
}) {
  const colors = useColors()
  const { id, at, parent } = p
  const [typed, setTyped] = useState<string>()
  const to = (typed ?? at).trim()
  const go = () => {
    if (!to.startsWith('/') || to === at) return
    setTyped(undefined)
    openFolder(id, to)
  }
  return (
    <>
      <View style={{ padding: EDGE, gap: SIZES['space.3'] }}>
        <Field
          label={t('rf.path')}
          value={typed ?? at}
          onChangeText={setTyped}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          returnKeyType="go"
          onSubmitEditing={go}
        />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SIZES['space.2'] }}>
          <Button
            kind="primary"
            label={t('rf.upload')}
            disabled={!p.ready}
            onPress={() => p.show({ kind: 'upload' })}
          />
          <Button label={t('rf.newFolder')} disabled={!p.ready} onPress={() => p.show({ kind: 'folder' })} />
          <Button
            label={t('rf.transfers')}
            onPress={() => router.push({ pathname: '/transfers/[id]', params: { id } })}
          />
        </View>
        {p.children}
        <PhoneUploads
          id={id}
          again={(u) => {
            // A closed connection or a lock is resolved here, and the upload then continues.
            void p
              .run?.((f) => f.list(id, at))
              .then(
                () => uploads.again(u.key),
                (e: unknown) => void fileFailure(e),
              )
          }}
        />
      </View>
      {parent !== undefined && (
        <Row first label={t('rf.up')} onPress={() => openFolder(id, parent)}>
          <Icon name="folder" color={colors.muted} />
          <Text style={{ flex: 1 }}>{t('rf.up')}</Text>
        </Row>
      )}
    </>
  )
}

function Entry({ e, onFolder, onMore }: { e: RemoteEntry; onFolder(): void; onMore(): void }) {
  const colors = useColors()
  const folder = isFolder(e)
  const about = aboutEntry(e)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>
        <Row
          label={[e.name, folder && t('files.folder'), about].filter(Boolean).join(', ')}
          onPress={folder ? onFolder : onMore}
        >
          <Icon name={folder ? 'folder' : 'file'} color={folder ? colors.accentText : colors.muted} />
          <View style={{ flex: 1 }}>
            <Text color={folder || isFile(e) ? 'strong' : 'muted'}>{e.name}</Text>
            <Text kind="location" color="muted">
              {about}
            </Text>
          </View>
        </Row>
      </View>
      {folder && <IconButton name="more" label={t('rf.item', { name: e.name })} onPress={onMore} />}
    </View>
  )
}

function Foot(p: {
  waiting: boolean
  problem: string | undefined
  empty: boolean
  hidden: number
  all: boolean
  onRetry(): void
  onAll(): void
}) {
  return (
    <View style={{ padding: EDGE, gap: SIZES['space.3'] }}>
      {p.waiting && <Waiting />}
      {p.problem !== undefined && (
        <>
          <Problem>{p.problem}</Problem>
          <Button label={t('rf.again')} onPress={p.onRetry} />
        </>
      )}
      {p.empty && <Text color="muted">{t(p.hidden > 0 ? 'rf.onlyHidden' : 'rf.empty')}</Text>}
      {p.hidden > 0 && (
        <Button label={p.all ? t('rf.hideHidden') : t('rf.showHidden', { n: p.hidden })} onPress={p.onAll} />
      )}
    </View>
  )
}
