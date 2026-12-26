import * as DocumentPicker from 'expo-document-picker'
import { File } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import { chat, type Chat } from '../connection/api'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { addPicked, heldId, type Picked } from '../state/attach'
import { nameOf } from '../state/files'
import { Button } from './parts'
import { Text } from './theme'
import { SIZES } from './tokens'

/** The file route of a chat. Absent if the registration was removed. */
export function useChat(): Chat | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? chat(fetch, c) : undefined), [c])
}

/** The system shows the photo picker, so photo library permission is not requested. undefined if cancelled. */
export async function pickPhotos({ many, original = false }: { many: boolean; original?: boolean }) {
  const modes = ImagePicker.UIImagePickerPreferredAssetRepresentationMode
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: original ? ['images', 'videos'] : ['images'],
    allowsMultipleSelection: many,
    quality: 1,
    // Agents cannot read HEIC, so take JPEG. The original is uploaded to the server.
    preferredAssetRepresentationMode: original ? modes.Current : modes.Compatible,
  })
  if (r.canceled) return undefined
  return r.assets.map((a) => ({
    uri: a.uri,
    name: a.fileName ?? nameOf(a.uri),
    ...(a.fileSize ? { size: a.fileSize } : {}),
  }))
}

export async function pickFiles(many: boolean) {
  const r = await DocumentPicker.getDocumentAsync({ multiple: many, copyToCacheDirectory: true })
  if (r.canceled) return undefined
  return r.assets.map((a) => ({ uri: a.uri, name: a.name, ...(a.size ? { size: a.size } : {}) }))
}

/** Why the upload failed. Nothing was sent. */
export class UploadFailed extends Error {}

export type Attachments = {
  picked: Picked[]
  /** A limit was reached while choosing, or the picker could not open. */
  problem: string
  busy: boolean
  addPhotos(): void
  addFiles(): void
  remove(key: string): void
  clear(): void
  /** Hands all chosen files to the computer and returns their ids. Throws UploadFailed if any of them fails. */
  upload(): Promise<string[]>
}

/** Photos and files chosen before sending. They are gone when leaving the screen (unlike unsent text, they are not kept on the phone). With one, a new choice replaces the old. */
export function useAttachments(one = false): Attachments {
  const source = useChat()
  const [picked, setPicked] = useState<Picked[]>([])
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)

  // When the picker closes, add to the current list, which reflects anything removed in the meantime.
  const list = useRef<Picked[]>([])
  const put = (next: Picked[]) => {
    list.current = next
    setPicked(next)
  }
  const add = (more: Omit<Picked, 'key'>[]) => {
    const next = addPicked(
      one ? [] : list.current,
      more.map((m) => ({ ...m, key: `a${++serial.current}` })),
    )
    put(next.picked)
    setProblem(next.refused ? t(`attach.refused.${next.refused}`) : '')
  }
  const pick = async (open: () => Promise<Omit<Picked, 'key'>[] | undefined>) => {
    if (busy) return
    setBusy(true)
    try {
      const more = await open()
      if (more?.length) add(more)
    } catch {
      setProblem(t('attach.pickFailed'))
    } finally {
      setBusy(false)
    }
  }
  return {
    picked,
    problem,
    busy,
    addPhotos: () => void pick(() => pickPhotos({ many: !one })),
    addFiles: () => void pick(() => pickFiles(!one)),
    remove: (key) => {
      put(list.current.filter((p) => p.key !== key))
      setProblem('')
    },
    clear: () => {
      put([])
      setProblem('')
    },
    upload: async () => {
      if (!source) throw new UploadFailed(t('attach.failed', { name: '', detail: '' }).trim())
      const ids: string[] = []
      for (const p of picked) {
        const { uri, headers } = source.hold(p.name)
        const r = await new File(p.uri).upload(uri, { headers }).catch(() => undefined)
        const held = r ? heldId(r.status, r.body) : { why: t('attach.unreachable') }
        if ('why' in held) throw new UploadFailed(t('attach.failed', { name: p.name, detail: held.why }).trim())
        ids.push(held.id)
      }
      return ids
    },
  }
}

/** The names of the chosen files and their remove buttons. */
export function PickedList({ files, disabled }: { files: Attachments; disabled: boolean }) {
  if (!files.picked.length && !files.problem) return null
  return (
    <View style={{ gap: SIZES['space.2'] }}>
      {files.picked.map((p) => (
        <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.2'] }}>
          <Text kind="support" color="strong" numberOfLines={1} style={{ flex: 1 }}>
            {p.name}
          </Text>
          <Button
            label={t('attach.remove')}
            accessibilityLabel={t('attach.removeNamed', { name: p.name })}
            disabled={disabled}
            onPress={() => files.remove(p.key)}
          />
        </View>
      ))}
      {!!files.problem && (
        <Text kind="support" color="need" accessibilityRole="alert">
          {files.problem}
        </Text>
      )}
    </View>
  )
}
