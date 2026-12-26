import type { RemoteEntry, RemoveCount } from '@pitter/protocol'
import { router } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { lang, t } from '../i18n'
import { editDraft, serverEditKey } from '../state/device-drafts'
import { formatSize } from '../state/files'
import { childOf, countText, folderName, goodName, isFile, maybeText, modeText } from '../state/server-files'
import { planUpload, sameNames, uploads, type OnSame, type PhoneFile } from '../state/uploads'
import { AskSheet, windowClosed } from './ask-sheet'
import { pickFiles, pickPhotos } from './attach'
import { Check, Field } from './field'
import { Problem } from './knowledge-parts'
import { Button, Card } from './parts'
import { confirmBig, shareDownload } from './share-file'
import { Text } from './theme'
import { SIZES } from './tokens'
import { sendWith } from './uploads'
import type { RunFiles } from './use-server-files'
import type { Act } from './use-work'

export type Sheet =
  | { kind: 'entry' | 'rename' | 'mode'; entry: RemoteEntry }
  | { kind: 'remove'; entry: RemoteEntry; count: RemoveCount }
  | { kind: 'folder' }
  | { kind: 'upload' }
  | { kind: 'same'; files: PhoneFile[]; names: string[] }

export type SheetProps = {
  id: string
  /** The folder being viewed. */
  at: string
  run: RunFiles
  act: Act
  show(sheet: Sheet | undefined): void
  /** Closes the dialog and reads the list again. */
  done(): Promise<void>
}

/** The dialogs that open one at a time on the folder screen. */
export function FileSheets({ sheet, ...p }: SheetProps & { sheet: Sheet }) {
  if (sheet.kind === 'entry') return <EntrySheet {...p} entry={sheet.entry} />
  if (sheet.kind === 'mode') return <ModeSheet {...p} entry={sheet.entry} />
  if (sheet.kind === 'remove') return <RemoveSheet {...p} entry={sheet.entry} count={sheet.count} />
  if (sheet.kind === 'upload') return <UploadSheet {...p} />
  if (sheet.kind === 'same') return <SameSheet {...p} files={sheet.files} names={sheet.names} />
  return <NameSheet {...p} entry={sheet.kind === 'rename' ? sheet.entry : undefined} />
}

export const dateText = (ms: number) =>
  new Date(ms).toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' })

/** What is known about this name. */
export const aboutEntry = (e: RemoteEntry, long = false) =>
  [
    e.kind === 'link' && t(e.target ? 'rf.link' : 'rf.brokenLink'),
    (e.kind === 'other' || e.target === 'other') && t('rf.special'),
    e.kind === 'file' && formatSize(e.size),
    dateText(e.modifiedAt),
    long && e.mode !== undefined && modeText(e.mode),
  ]
    .filter(Boolean)
    .join(' · ')

function Stack({ children }: { children: ReactNode }) {
  return <View style={{ gap: SIZES['space.2'] }}>{children}</View>
}

/** The dialog's close button and problems with its action. It does not close while working. */
function Shell({
  act,
  title,
  show,
  children,
  actions,
}: Pick<SheetProps, 'act' | 'show'> & { title: string; children: ReactNode; actions?: ReactNode }) {
  const close = () => !act.busy && show(undefined)
  return (
    <AskSheet
      title={title}
      onClose={close}
      actions={
        <>
          <Button label={t(actions ? 'settings.cancel' : 'common.close')} disabled={act.busy} onPress={close} />
          {actions}
        </>
      }
    >
      <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: SIZES['space.3'] }}>
          {children}
          <Problem>{act.problem}</Problem>
        </View>
      </ScrollView>
    </AskSheet>
  )
}

function EntrySheet({ entry, ...p }: SheetProps & { entry: RemoteEntry }) {
  const { id, act, run, show } = p
  const path = childOf(p.at, entry.name)
  const [saving, setSaving] = useState<{ percent: number; stop: AbortController }>()
  const file = isFile(entry)
  const edit = () => {
    show(undefined)
    router.push({ pathname: '/server-edit/[id]', params: { id, path } })
  }
  const share = () =>
    act.run(async () => {
      if (entry.kind === 'file' && !(await confirmBig(entry.size))) return
      // The app's file component does the download, so open a closed connection before that.
      await run((f) => f.list(id, p.at))
      const stop = new AbortController()
      setSaving({ percent: 0, stop })
      try {
        const { uri, headers } = await run(async (f) => f.content(id, path))
        const problem = await shareDownload(uri, entry.name, headers, {
          signal: stop.signal,
          onProgress: ({ bytesWritten, totalBytes }) =>
            totalBytes > 0 && setSaving({ percent: Math.floor((bytesWritten / totalBytes) * 100), stop }),
        })
        if (problem) throw new ShareFailed(problem)
      } finally {
        setSaving(undefined)
      }
    })
  const askRemove = () =>
    act.run(async () => show({ kind: 'remove', entry, count: await run((f) => f.countRemoval(id, [path])) }))
  return (
    <Shell {...p} title={entry.name}>
      <Text kind="support" color="muted">
        {aboutEntry(entry, true)}
      </Text>
      <Stack>
        {file && maybeText(entry) && (
          <Button
            kind="primary"
            label={t(editDraft(serverEditKey(id, path)).exists() ? 'edit.resume' : 'edit.open')}
            disabled={act.busy}
            onPress={edit}
          />
        )}
        {file && !saving && <Button label={t('rf.share')} disabled={act.busy} onPress={share} />}
        {saving && (
          <>
            <Text accessibilityLiveRegion="polite">{t('rf.sharing', { percent: saving.percent })}</Text>
            <Button label={t('rf.stop')} onPress={() => saving.stop.abort()} />
          </>
        )}
        <Button label={t('rf.rename')} disabled={act.busy} onPress={() => show({ kind: 'rename', entry })} />
        {entry.kind !== 'link' && entry.mode !== undefined && (
          <Button label={t('rf.mode')} disabled={act.busy} onPress={() => show({ kind: 'mode', entry })} />
        )}
        <Button label={t('rf.remove')} disabled={act.busy} onPress={askRemove} />
      </Stack>
    </Shell>
  )
}

/** Why the download failed. Shown on screen as is. */
export class ShareFailed extends Error {}

/** The name for a new folder or the new name. */
function NameSheet({ entry, ...p }: SheetProps & { entry: RemoteEntry | undefined }) {
  const [name, setName] = useState(entry?.name ?? '')
  const next = name.trim().normalize('NFC')
  const bad = next !== '' && !goodName(next)
  const ok = goodName(next) && next !== entry?.name
  const save = () =>
    p.act.run(async () => {
      const to = childOf(p.at, next)
      await p.run((f) => (entry ? f.rename(p.id, childOf(p.at, entry.name), to) : f.createFolder(p.id, to)))
      await p.done()
    })
  return (
    <Shell
      {...p}
      title={t(entry ? 'rf.rename' : 'rf.newFolder')}
      actions={
        <Button
          kind="primary"
          label={t(entry ? 'rf.renameDo' : 'rf.create')}
          busy={p.act.busy}
          disabled={!ok}
          onPress={save}
        />
      }
    >
      <Field
        label={t('rf.name')}
        autoFocus
        autoCapitalize="none"
        maxLength={255}
        value={name}
        editable={!p.act.busy}
        onChangeText={setName}
        onSubmitEditing={() => ok && save()}
      />
      {bad && <Problem>{t('rf.badName')}</Problem>}
    </Shell>
  )
}

const WHO = ['owner', 'group', 'others'] as const
const CAN = ['read', 'write', 'run'] as const

function ModeSheet({ entry, ...p }: SheetProps & { entry: RemoteEntry }) {
  const [mode, setMode] = useState(entry.mode ?? 0)
  const save = () =>
    p.act.run(async () => {
      await p.run((f) => f.chmod(p.id, childOf(p.at, entry.name), mode))
      await p.done()
    })
  return (
    <Shell
      {...p}
      title={t('rf.mode')}
      actions={
        <Button
          kind="primary"
          label={t('rf.mode.save')}
          busy={p.act.busy}
          disabled={mode === entry.mode}
          onPress={save}
        />
      }
    >
      <Text color="strong">{`${entry.name} · ${modeText(mode)}`}</Text>
      {WHO.map((who, w) => (
        <View key={who} style={{ gap: SIZES['space.2'] }}>
          <Text kind="section">{t(`rf.mode.${who}`)}</Text>
          <Card>
            {CAN.map((can, c) => {
              const bit = 1 << (8 - w * 3 - c)
              return (
                <Check
                  key={can}
                  first={c === 0}
                  label={t(`rf.mode.${can}`)}
                  on={(mode & bit) !== 0}
                  disabled={p.act.busy}
                  onPress={() => setMode(mode ^ bit)}
                />
              )
            })}
          </Card>
        </View>
      ))}
    </Shell>
  )
}

function RemoveSheet({ entry, count, ...p }: SheetProps & { entry: RemoteEntry; count: RemoveCount }) {
  const [typed, setTyped] = useState('')
  const { confirm } = count
  const ok = confirm === undefined || typed.normalize('NFC') === confirm.normalize('NFC')
  const remove = () =>
    p.act.run(async () => {
      await p.run((f) => f.remove(p.id, [childOf(p.at, entry.name)], confirm))
      await p.done()
    })
  return (
    <Shell
      {...p}
      title={t('rf.remove')}
      actions={<Button kind="danger" label={t('rf.remove')} busy={p.act.busy} disabled={!ok} onPress={remove} />}
    >
      <Text color="strong">{entry.name}</Text>
      <Text>{countText(t, count)}</Text>
      <Text kind="support" color="need">
        {t('rf.removeBody')}
      </Text>
      {confirm !== undefined && (
        <Field
          label={t('rf.removeType', { name: confirm })}
          autoCapitalize="none"
          value={typed}
          editable={!p.act.busy}
          onChangeText={setTyped}
        />
      )}
    </Shell>
  )
}

/** Queues the chosen files. Name clashes are checked again on the server right before. */
async function queue(p: SheetProps, files: PhoneFile[], how: OnSame | undefined): Promise<void> {
  const { entries } = await p.run((f) => f.list(p.id, p.at))
  const names = sameNames(files, entries)
  if (names.length && !how) return p.show({ kind: 'same', files, names })
  const there = entries.map((e) => ({ name: e.name, folder: !isFile(e) }))
  const wanted = planUpload(files, there, (name) => childOf(p.at, name), how ?? 'rename')
  await p.run(async (f) => uploads.add(p.id, wanted, sendWith(f)))
  p.show(undefined)
}

function UploadSheet(p: SheetProps) {
  const pick = (open: () => Promise<PhoneFile[] | undefined>) =>
    p.act.run(async () => {
      // If a picker is stacked on top of this dialog, iOS freezes with the screen covered when switching to the next dialog.
      p.show(undefined)
      await windowClosed()
      const files = await open().catch(() => {
        throw new ShareFailed(t('attach.pickFailed'))
      })
      if (!files?.length) return
      await windowClosed()
      await queue(p, files, undefined)
    })
  return (
    <Shell {...p} title={t('rf.upFrom')}>
      <Text kind="support" color="muted">
        {t('rf.upTo', { path: folderName(p.at) })}
      </Text>
      <Stack>
        <Button
          label={t('rf.photos')}
          disabled={p.act.busy}
          onPress={() => pick(() => pickPhotos({ many: true, original: true }))}
        />
        <Button label={t('attach.files')} disabled={p.act.busy} onPress={() => pick(() => pickFiles(true))} />
      </Stack>
    </Shell>
  )
}

const LISTED = 8

function SameSheet({ files, names, ...p }: SheetProps & { files: PhoneFile[]; names: string[] }) {
  const choose = (how: OnSame) => p.act.run(() => queue(p, files, how))
  return (
    <Shell {...p} title={t('rf.same', { n: names.length })}>
      <Text>{t('rf.sameBody')}</Text>
      {names.slice(0, LISTED).map((n, i) => (
        <Text key={i} kind="location" color="strong" numberOfLines={1} ellipsizeMode="middle">
          {n}
        </Text>
      ))}
      {names.length > LISTED && (
        <Text kind="support" color="muted">
          {t('rf.more', { n: names.length - LISTED })}
        </Text>
      )}
      <Stack>
        <Button kind="primary" label={t('rf.how.rename')} disabled={p.act.busy} onPress={() => choose('rename')} />
        <Button label={t('rf.how.skip')} disabled={p.act.busy} onPress={() => choose('skip')} />
        <Button kind="danger" label={t('rf.how.overwrite')} disabled={p.act.busy} onPress={() => choose('overwrite')} />
      </Stack>
    </Shell>
  )
}
