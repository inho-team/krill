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

/** 대화의 파일 길. 등록이 풀리면 없다. */
export function useChat(): Chat | undefined {
  const { session } = useConnection()
  const c = session.kind === 'paired' ? session.credentials : undefined
  return useMemo(() => (c ? chat(fetch, c) : undefined), [c])
}

/** 사진 고르는 창은 시스템이 띄우므로 사진첩 권한을 묻지 않는다. 그만두면 undefined다. */
export async function pickPhotos({ many, original = false }: { many: boolean; original?: boolean }) {
  const modes = ImagePicker.UIImagePickerPreferredAssetRepresentationMode
  const r = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: original ? ['images', 'videos'] : ['images'],
    allowsMultipleSelection: many,
    quality: 1,
    // 에이전트는 HEIC를 읽지 못해 JPEG로 받는다. 서버에는 원본을 올린다.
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

/** 올리지 못한 까닭. 보내기는 하지 않았다. */
export class UploadFailed extends Error {}

export type Attachments = {
  picked: Picked[]
  /** 고르다가 한도에 걸렸거나 고르는 창을 열지 못했다. */
  problem: string
  busy: boolean
  addPhotos(): void
  addFiles(): void
  remove(key: string): void
  clear(): void
  /** 고른 파일을 모두 컴퓨터에 맡기고 id를 준다. 하나라도 실패하면 UploadFailed를 던진다. */
  upload(): Promise<string[]>
}

/** 보내기 전에 고른 사진과 파일. 화면을 떠나면 사라진다(쓰던 글과 달리 폰에 남기지 않는다). one이면 새로 고른 것으로 바꾼다. */
export function useAttachments(one = false): Attachments {
  const source = useChat()
  const [picked, setPicked] = useState<Picked[]>([])
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const serial = useRef(0)

  // 고르는 창이 닫힐 때는 그 사이 뺀 것이 반영된 지금 목록에 더해야 한다.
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

/** 고른 파일의 이름과 빼기 단추. */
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
